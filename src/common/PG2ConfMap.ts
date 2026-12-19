import {DirectorySortByTypes, SortByDirectionalTypes, SortingMethod} from './entities/SortingMethods';
import {Utils} from './Utils';

/**
 * This contains the action of the supported list of *.pg2conf files.
 * These files are passed down to the client as metaFiles (like photos and directories)
 */
export const PG2ConfMap: { sorting: Record<string, SortingMethod>, upload: Record<string, boolean> } = {
  sorting: {},
  upload: {
    '.uploader.pg2conf': true
  }
};

// a .pg2conf file sets the sorting of a directory, so no sorting by directory
Utils.enumToArray(DirectorySortByTypes).forEach(kv => {
  if (!Utils.isValidEnumInt(SortByDirectionalTypes, kv.key)) {
    PG2ConfMap.sorting['.order_random.pg2conf'] = {method: kv.key, ascending: null};
    return;
  }
  PG2ConfMap.sorting['.order_descending_' + kv.value.toLowerCase() + '.pg2conf'] = {method: kv.key, ascending: false};
  PG2ConfMap.sorting['.order_ascending_' + kv.value.toLowerCase() + '.pg2conf'] = {method: kv.key, ascending: true};
});

/**
 * These files are processed on the server side,
 * do not get passed down to the client or saved to the DB
 */

export enum ServerSidePG2ConfAction {
  // Enum always starts from 1 as !!0 === false
  SAVED_SEARCH = 1,
  // read when the cover of the directory is selected (see CoverManager), nothing to do while indexing
  COVER = 2,
}

/**
 * Its first non-empty line is the photo or video to use as the cover of its directory,
 * relative to the directory (e.g.: "IMG_0001.jpg" or "sub folder/IMG_0001.jpg").
 */
export const COVER_PG2CONF = '.cover.pg2conf';

export const ServerPG2ConfMap: Record<string, ServerSidePG2ConfAction> = {
  '.saved_searches.pg2conf': ServerSidePG2ConfAction.SAVED_SEARCH,
  [COVER_PG2CONF]: ServerSidePG2ConfAction.COVER,
};

