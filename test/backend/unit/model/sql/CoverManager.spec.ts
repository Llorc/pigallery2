import {DBTestHelper} from '../../../DBTestHelper';
import {SearchQueryTypes, TextSearch} from '../../../../../src/common/entities/SearchQueryDTO';
import {DirectoryBaseDTO, ParentDirectoryDTO, SubDirectoryDTO} from '../../../../../src/common/entities/DirectoryDTO';
import {TestHelper} from '../../../../TestHelper';
import {PhotoDTO} from '../../../../../src/common/entities/PhotoDTO';
import {VideoDTO} from '../../../../../src/common/entities/VideoDTO';
import {FileDTO} from '../../../../../src/common/entities/FileDTO';
import {CoverManager} from '../../../../../src/backend/model/database/CoverManager';
import {Config} from '../../../../../src/common/config/private/Config';
import {SortByTypes} from '../../../../../src/common/entities/SortingMethods';
import {Utils} from '../../../../../src/common/Utils';
import {SQLConnection} from '../../../../../src/backend/model/database/SQLConnection';
import {ClientSortingConfig} from '../../../../../src/common/config/public/ClientConfig';
import {ProjectedDirectoryCacheEntity} from '../../../../../src/backend/model/database/enitites/ProjectedDirectoryCacheEntity';
import {ProjectPath} from '../../../../../src/backend/ProjectPath';
import {COVER_PG2CONF} from '../../../../../src/common/PG2ConfMap';
import {SessionContext} from '../../../../../src/backend/model/SessionContext';
import {ObjectManagers} from '../../../../../src/backend/model/ObjectManagers';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const deepEqualInAnyOrder = require('deep-equal-in-any-order');
const chai = require('chai');

chai.use(deepEqualInAnyOrder);
const {expect} = chai;

// to help WebStorm to handle the test cases
declare let describe: any;
declare const after: any;
declare const before: any;
const tmpDescribe = describe;
describe = DBTestHelper.describe(); // fake it os IDE plays nicely (recognize the test)


describe('CoverManager', (sqlHelper: DBTestHelper) => {
  before(TestHelper.resetConfig);
  describe = tmpDescribe;
  /**
   * dir
   * |-> subDir
   *     |- pFaceLess
   *     |- v
   *     |- p
   *     |- p2
   * |-> subDir2
   *     |- p4
   */

  let dir: ParentDirectoryDTO;
  let subDir: SubDirectoryDTO;
  let subDir2: SubDirectoryDTO;
  let v: VideoDTO;
  let p: PhotoDTO;
  let p2: PhotoDTO;
  let pFaceLess: PhotoDTO;
  let p4: PhotoDTO;


  const setUpTestGallery = async (): Promise<void> => {
    const directory: ParentDirectoryDTO = TestHelper.getDirectoryEntry(null, 'éűáúőóüöÉŰÚŐÓÜÖ[]^[[]]][asd]');
    subDir = TestHelper.getDirectoryEntry(directory, 'The Phantom Menace');
    subDir2 = TestHelper.getDirectoryEntry(directory, 'Return of the Jedi');
    p = TestHelper.getPhotoEntry1(subDir);
    p.metadata.rating = 4;
    p.metadata.creationDate = 10000;
    p2 = TestHelper.getPhotoEntry2(subDir);
    p2.metadata.rating = 4;
    p2.metadata.creationDate = 20000;
    v = TestHelper.getVideoEntry1(subDir);
    v.metadata.creationDate = 500;
    const pFaceLessTmp = TestHelper.getPhotoEntry3(subDir);
    pFaceLessTmp.metadata.rating = 0;
    pFaceLessTmp.metadata.creationDate = 400000;
    delete (pFaceLessTmp.metadata as {faces?: unknown}).faces;
    p4 = TestHelper.getPhotoEntry4(subDir2);
    p4.metadata.rating = 5;
    p4.metadata.creationDate = 100;

    dir = await DBTestHelper.persistTestDir(directory);

    subDir = dir.directories[0];
    subDir2 = dir.directories[1];
    p = (subDir.media!.filter(m => m.name === p.name)[0] as any);
    p.directory = subDir;
    p2 = (subDir.media!.filter(m => m.name === p2.name)[0] as any);
    p2.directory = subDir;
    v = (subDir.media!.filter(m => m.name === v.name)[0] as any);
    v.directory = subDir;
    pFaceLess = (subDir.media!.filter(m => m.name === pFaceLessTmp.name)[0] as any);
    pFaceLess.directory = subDir;
    p4 = (subDir2.media![0] as any);
    p4.directory = subDir2;
  };

  const setUpSqlDB = async () => {
    await sqlHelper.initDB();
    await setUpTestGallery();
  };


  before(async () => {
    await setUpSqlDB();
    Config.Gallery.ignoreTimestampOffset = false;
  });


  const previewifyMedia = <T extends FileDTO | PhotoDTO>(m: T): T => {
    const tmpDir: DirectoryBaseDTO = m.directory as DirectoryBaseDTO;
    const tmpM = tmpDir.media;
    const tmpD = tmpDir.directories;
    const tmpMT = tmpDir.metaFile;
    delete tmpDir.directories;
    delete tmpDir.media;
    delete tmpDir.cache!.cover;
    delete tmpDir.cache!.valid;
    delete tmpDir.metaFile;
    const ret = Utils.clone(m);
    delete (ret.directory as {id?: unknown}).id;
    delete (ret.directory as DirectoryBaseDTO).lastScanned;
    delete (ret.directory as {lastModified?: unknown}).lastModified;
    delete (ret.directory as DirectoryBaseDTO).cache;
    delete (ret as {metadata?: unknown}).metadata;
    tmpDir.directories = tmpD;
    tmpDir.media = tmpM;
    tmpDir.metaFile = tmpMT;
    return ret;
  };


  after(async () => {
    await sqlHelper.clearDB();
  });

  afterEach(() => {
    Config.AlbumCover.SearchQuery = null!;
    Config.AlbumCover.Sorting = [new ClientSortingConfig(SortByTypes.Rating, false),
      new ClientSortingConfig(SortByTypes.Date, false)];
  });


  it('should list directories without cover', async () => {
    const pm = new CoverManager();
    const partialDir = (d: DirectoryBaseDTO) => {
      return {id: d.id, name: d.name, path: d.path};
    };
    expect(await pm.getPartialDirsWithoutCovers()).to.deep.equalInAnyOrder([]);
    const conn = await SQLConnection.getConnection();

    await conn.createQueryBuilder()
      .update(ProjectedDirectoryCacheEntity).set({valid: false}).execute();

    expect(await pm.getPartialDirsWithoutCovers()).to.deep.equalInAnyOrder([dir, subDir, subDir2].map(d => partialDir(d)));
  });

  it('should list directories that miss the cover of any of the projections', async () => {
    const pm = new CoverManager();
    const repo = (await SQLConnection.getConnection()).getRepository(ProjectedDirectoryCacheEntity);
    const names = async (keys: string[]) => (await pm.getPartialDirsWithoutCovers(keys)).map(d => d.name).sort();
    const all = [dir, subDir, subDir2].map(d => d.name).sort();

    await repo.createQueryBuilder().delete().execute();
    // freshly indexed, nobody opened the directories yet
    expect(await names(['key1'])).to.deep.equal(all);

    await repo.insert([dir, subDir, subDir2].map(d => ({directory: {id: d.id}, projectionKey: 'key1', valid: true})));
    expect(await names(['key1'])).to.deep.equal([]);
    expect(await names(['key1', 'key1'])).to.deep.equal([]);
    expect(await names(['key1', 'key2'])).to.deep.equal(all);
    expect(await names([])).to.deep.equal([]);

    await repo.update({directory: {id: subDir.id}}, {valid: false});
    expect(await names(['key1'])).to.deep.equal([subDir.name]);
  });


  it('should get cover for saved search', async () => {
    const pm = new CoverManager();
    Config.AlbumCover.SearchQuery = null!;
    expect(Utils.clone(await pm.getCoverForAlbum(
      DBTestHelper.defaultSession, {
        searchQuery: {
          type: SearchQueryTypes.any_text,
          value: 'sw'
        } as TextSearch
      }))).to.deep.equalInAnyOrder(previewifyMedia(p4));
    Config.AlbumCover.SearchQuery = {type: SearchQueryTypes.any_text, value: 'Boba'} as TextSearch;
    expect(Utils.clone(await pm.getCoverForAlbum(
      DBTestHelper.defaultSession, {
        searchQuery: {
          type: SearchQueryTypes.any_text,
          value: 'sw'
        } as TextSearch
      }))).to.deep.equalInAnyOrder(previewifyMedia(p));
    Config.AlbumCover.SearchQuery = {type: SearchQueryTypes.any_text, value: 'Derem'} as TextSearch;
    expect(Utils.clone(await pm.getCoverForAlbum(
      DBTestHelper.defaultSession, {
        searchQuery: {
          type: SearchQueryTypes.any_text,
          value: 'sw'
        } as TextSearch
      }))).to.deep.equalInAnyOrder(previewifyMedia(p2));
    // Having a preview search query that does not return valid result
    Config.AlbumCover.SearchQuery = {type: SearchQueryTypes.any_text, value: 'wont find it'} as TextSearch;
    expect(Utils.clone(await pm.getCoverForAlbum(
      DBTestHelper.defaultSession, {
        searchQuery: {
          type: SearchQueryTypes.any_text,
          value: 'Derem'
        } as TextSearch
      }))).to.deep.equalInAnyOrder(previewifyMedia(p2));
    // having a saved search that does not have any image
    Config.AlbumCover.SearchQuery = {type: SearchQueryTypes.any_text, value: 'Derem'} as TextSearch;
    expect(Utils.clone(await pm.getCoverForAlbum(
      DBTestHelper.defaultSession, {
        searchQuery: {
          type: SearchQueryTypes.any_text,
          value: 'wont find it'
        } as TextSearch
      }))).to.deep.equal(null);
  });

  describe('cover chosen with ' + COVER_PG2CONF, () => {
    let imageFolder: string;
    let tmpFolder: string;
    const confPath = (d: DirectoryBaseDTO) => path.join(ProjectPath.ImageFolder, d.path, d.name, COVER_PG2CONF);
    const choose = (d: DirectoryBaseDTO, content: string) => {
      fs.mkdirSync(path.dirname(confPath(d)), {recursive: true});
      fs.writeFileSync(confPath(d), content, 'utf8');
    };
    const coverName = async (d: DirectoryBaseDTO, session = DBTestHelper.defaultSession) =>
      (await new CoverManager().getCoverForDirectory(session, d))?.name;

    before(() => {
      imageFolder = ProjectPath.ImageFolder;
      tmpFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'pigallery2-cover-'));
      ProjectPath.ImageFolder = tmpFolder;
    });

    after(() => {
      ProjectPath.ImageFolder = imageFolder;
      fs.rmSync(tmpFolder, {recursive: true, force: true});
    });

    afterEach(() => {
      Config.MetaFile.pg2conf = true;
      for (const d of [dir, subDir, subDir2]) {
        fs.rmSync(confPath(d), {force: true});
      }
    });

    it('should use the chosen photo of the directory', async () => {
      // without the file: the best rated photo below the directory
      expect(await coverName(dir)).to.equal(p4.name);
      choose(subDir, pFaceLess.name);
      expect(await coverName(subDir)).to.equal(pFaceLess.name);
    });

    it('should use a chosen photo of a subdirectory, with either separator', async () => {
      choose(dir, subDir.name + '/' + p.name);
      expect(await coverName(dir)).to.equal(p.name);
      choose(dir, subDir.name + '\\' + p2.name);
      expect(await coverName(dir)).to.equal(p2.name);
    });

    it('should read the first non-empty line, also with a BOM and Windows line endings', async () => {
      choose(subDir, '\uFEFF\r\n  ' + v.name + '  \r\n' + p.name + '\r\n');
      expect(await coverName(subDir)).to.equal(v.name);
    });

    it('should select the cover as usual if the chosen one is missing or invalid', async () => {
      choose(subDir, 'not existing.jpg');
      expect(await coverName(subDir)).to.equal(p2.name);
      choose(subDir, '');
      expect(await coverName(subDir)).to.equal(p2.name);
      // outside of the directory
      choose(subDir, '../' + subDir2.name + '/' + p4.name);
      expect(await coverName(subDir)).to.equal(p2.name);
      choose(subDir, path.join(tmpFolder, subDir2.path, subDir2.name, p4.name));
      expect(await coverName(subDir)).to.equal(p2.name);
    });

    it('should not use a chosen photo the user may not see', async () => {
      const session = new SessionContext();
      session.user = {projectionKey: 'restricted'} as SessionContext['user'];
      session.projectionQuery = await ObjectManagers.getInstance().SearchManager
        .prepareAndBuildWhereQuery({type: SearchQueryTypes.file_name, value: p.name} as TextSearch);
      choose(subDir, p2.name);
      expect(await coverName(subDir, session)).to.equal(p.name);
    });

    it('should ignore the file if pg2conf files are disabled', async () => {
      Config.MetaFile.pg2conf = false;
      choose(subDir, pFaceLess.name);
      expect(await coverName(subDir)).to.equal(p2.name);
    });
  });

});
