import {Config} from '../../../common/config/private/Config';
import {Brackets, SelectQueryBuilder} from 'typeorm';
import {MediaEntity} from './enitites/MediaEntity';
import {sqlBelowDirectory} from './enitites/EntityUtils';
import {DiskManager} from '../fileaccess/DiskManager';
import {ObjectManagers} from '../ObjectManagers';
import {SQLConnection} from './SQLConnection';
import {SearchQueryDTO, SearchQueryTypes} from '../../../common/entities/SearchQueryDTO';
import {DirectoryEntity} from './enitites/DirectoryEntity';
import {Utils} from '../../../common/Utils';
import {CoverPhotoDTO} from '../../../common/entities/PhotoDTO';
import {Logger} from '../../Logger';
import {SearchManager} from './SearchManager';
import {ExtensionDecorator} from '../extension/events/ExtensionDecorator';
import {SessionContext} from '../SessionContext';
import {ProjectedDirectoryCacheEntity} from './enitites/ProjectedDirectoryCacheEntity';
import {SortByTypes} from '../../../common/entities/SortingMethods';
import {COVER_PG2CONF} from '../../../common/PG2ConfMap';
import {ProjectPath} from '../../ProjectPath';
import * as fs from 'node:fs';
import * as path from 'node:path';

const LOG_TAG = '[CoverManager]';

// ID is need within the backend so it can be saved to DB (ID is the external key)
export interface CoverPhotoDTOWithID extends CoverPhotoDTO {
  id: number;
}

export class CoverManager {
  private static DIRECTORY_SELECT = ['directory.name', 'directory.path'];

  /**
   * Applies the configured cover sorting and adds media.id as a tie-breaker,
   * so equally ranked media (e.g.: no rating) resolve to the same cover on every DB.
   * Without it, MySQL may return tied rows in any order.
   */
  private static setCoverSorting(query: SelectQueryBuilder<MediaEntity>): void {
    SearchManager.setSorting(query, Config.AlbumCover.Sorting);
    if (Config.AlbumCover.Sorting?.some(s => s.method === SortByTypes.Random)) {
      return;
    }
    query.addOrderBy('media.id', 'ASC');
  }


  public async resetCovers(): Promise<void> {
    const connection = await SQLConnection.getConnection();
    await connection
      .createQueryBuilder()
      .update(ProjectedDirectoryCacheEntity)
      .set({valid: false})
      .execute();
  }


  @ExtensionDecorator(e => e.gallery.CoverManager.getCoverForAlbum)
  public async getCoverForAlbum(
    session: SessionContext,
    album: {
      searchQuery: SearchQueryDTO;
    }): Promise<CoverPhotoDTOWithID | null> {
    const albumQuery: Brackets = await
      ObjectManagers.getInstance().SearchManager.prepareAndBuildWhereQuery(album.searchQuery);
    const connection = await SQLConnection.getConnection();

    const coverQuery = (): SelectQueryBuilder<MediaEntity> => {
      const query = connection
        .getRepository(MediaEntity)
        .createQueryBuilder('media')
        .innerJoin('media.directory', 'directory')
        .select(['media.name', 'media.id', ...CoverManager.DIRECTORY_SELECT])
        .where(albumQuery);

      if (session.projectionQuery) {
        query.andWhere(session.projectionQuery);
      }

      CoverManager.setCoverSorting(query);
      return query;
    };
    let coverMedia = null;
    if (
      Config.AlbumCover.SearchQuery &&
      !Utils.equalsFilter(Config.AlbumCover.SearchQuery, {
        type: SearchQueryTypes.any_text,
        value: '',
      })
    ) {
      try {
        const coverFilterQuery = await
          ObjectManagers.getInstance().SearchManager.prepareAndBuildWhereQuery(Config.AlbumCover.SearchQuery);
        coverMedia = await coverQuery()
          .andWhere(coverFilterQuery)
          .limit(1)
          .getOne();
      } catch (e) {
        Logger.error(LOG_TAG, 'Cant get album cover using:', JSON.stringify(album.searchQuery), JSON.stringify(Config.AlbumCover.SearchQuery));
        throw e;
      }
    }

    if (!coverMedia) {
      try {
        coverMedia = await coverQuery().limit(1).getOne();
      } catch (e) {
        Logger.error(LOG_TAG, 'Cant get album cover using:', JSON.stringify(album.searchQuery));
        throw e;
      }
    }
    return coverMedia || null;
  }

  /**
   * Directories without a valid cache (so without a cover) for any of the projections.
   * A directory has no cache row at all until it is listed for the first time.
   */
  public async getPartialDirsWithoutCovers(projectionKeys?: string[]): Promise<
    { id: number; name: string; path: string }[]
  > {
    const keys = projectionKeys && Array.from(new Set(projectionKeys));
    if (keys?.length === 0) {
      return [];
    }
    const connection = await SQLConnection.getConnection();
    const q = connection
      .getRepository(DirectoryEntity)
      .createQueryBuilder('directory');
    const validCaches = q.subQuery()
      .select('COUNT(*)')
      .from(ProjectedDirectoryCacheEntity, 'cache')
      .where('cache.directory = directory.id AND cache.valid = 1');
    if (keys) {
      validCaches.andWhere('cache.projectionKey IN (:...keys)', {keys});
    }
    return await q
      .where(validCaches.getQuery() + ' < :expected', {...validCaches.getParameters(), expected: keys?.length ?? 1})
      .select(['directory.name as name', 'directory.id as id', 'directory.path as path'])
      .getRawMany();
  }

  /**
   * The cover chosen with the .cover.pg2conf file of the directory (see COVER_PG2CONF).
   * Null if there is no such file, or its media is not indexed or not visible in the session:
   * then the cover is selected as usual.
   */
  private async getChosenCoverForDirectory(
    session: SessionContext,
    dir: { name: string; path: string; }
  ): Promise<CoverPhotoDTOWithID | null> {
    if (Config.MetaFile.pg2conf !== true) {
      return null;
    }
    const confPath = path.join(ProjectPath.ImageFolder, dir.path, dir.name, COVER_PG2CONF);
    let content: string;
    try {
      content = await fs.promises.readFile(confPath, 'utf8');
    } catch {
      return null; // no cover chosen for this directory
    }
    const line = content.replace(/^\uFEFF/, '') // Windows editors may add a BOM
      .split(/\r?\n/).map(l => l.trim()).find(l => l.length > 0);
    if (!line) {
      return null;
    }
    // accept both separators, the file can be written on another OS than the one running the app
    const relative = path.normalize(line.replace(/[\\/]/g, path.sep));
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) {
      Logger.warn(LOG_TAG, 'The cover has to be in the directory or below it, ignoring ' + confPath + ': ' + line);
      return null;
    }
    const mediaDir = DiskManager.normalizeDirPath(path.join(dir.path, dir.name, path.dirname(relative)));
    const connection = await SQLConnection.getConnection();
    const query = connection
      .getRepository(MediaEntity)
      .createQueryBuilder('media')
      .innerJoin('media.directory', 'directory')
      .select(['media.name', 'media.id', ...CoverManager.DIRECTORY_SELECT])
      .where('media.name = :name', {name: path.basename(relative)})
      .andWhere('directory.name = :dirName', {dirName: DiskManager.dirName(mediaDir)})
      .andWhere('directory.path = :dirPath', {dirPath: DiskManager.pathFromRelativeDirName(mediaDir)});
    if (session.projectionQuery) {
      query.andWhere(session.projectionQuery);
    }
    const cover = await query.limit(1).getOne();
    if (!cover && !session.projectionQuery) {
      Logger.warn(LOG_TAG, 'Cover of ' + confPath + ' not found (is it indexed?): ' + line);
    }
    return cover;
  }

  @ExtensionDecorator(e => e.gallery.CoverManager.getCoverForDirectory)
  public async getCoverForDirectory(
    session: SessionContext,
    dir: {
      id: number;
      name: string;
      path: string;
    }) {
    const chosenCover = await this.getChosenCoverForDirectory(session, dir);
    if (chosenCover) {
      return chosenCover;
    }
    const connection = await SQLConnection.getConnection();
    const coverQuery = (fromSubDirectories: boolean, filter?: Brackets): Promise<CoverPhotoDTOWithID | null> => {
      const query = connection
        .getRepository(MediaEntity)
        .createQueryBuilder('media')
        .innerJoin('media.directory', 'directory')
        .select(['media.name', 'media.id', ...CoverManager.DIRECTORY_SELECT]);
      if (!fromSubDirectories) {
        query.where('media.directory = :dir', {dir: dir.id});
      } else {
        const below = sqlBelowDirectory(DiskManager.pathFromParent(dir));
        query.where(below.sql, below.params);
      }
      if (filter) {
        query.andWhere(filter);
      }
      if (session.projectionQuery) {
        query.andWhere(session.projectionQuery);
      }

      CoverManager.setCoverSorting(query);
      return query.limit(1).getOne();
    };
    // Select from the directory if any otherwise from any subdirectories.
    // (There is no priority between subdirectories)
    // Two queries, as the DB scans all the media of the gallery if one query asks for both.
    const findCover = async (filter?: Brackets): Promise<CoverPhotoDTOWithID | null> =>
      await coverQuery(false, filter) ?? await coverQuery(true, filter);

    let coverMedia: CoverPhotoDTOWithID | null = null;
    if (
      Config.AlbumCover.SearchQuery &&
      !Utils.equalsFilter(Config.AlbumCover.SearchQuery, {
        type: SearchQueryTypes.any_text,
        value: '',
      })
    ) {
      coverMedia = await findCover(
        await ObjectManagers.getInstance().SearchManager.prepareAndBuildWhereQuery(Config.AlbumCover.SearchQuery)
      );
    }

    if (!coverMedia) {
      coverMedia = await findCover();
    }
    return coverMedia;
  }

}
