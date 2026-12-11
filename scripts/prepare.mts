import { prepareHooks } from './prepare-hooks.mts';
import { prepareDb, prepareMain } from './prepare-workspace.mts';

prepareHooks();
prepareDb();
prepareMain();
