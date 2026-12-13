import { BUILTIN_TREE } from './builtinTree';
import { withMouthItems } from './mouthItems';

/**
 * The tree the APP starts from: the built-in tree with the whole-mouth treatments of the one catalogue put in (see `mouthItems.ts`). The owner's published tree and the dentist's own
 * options go on top of it. The console's editor keeps working on `BUILTIN_TREE` alone, so what it publishes never carries the whole-mouth groups (an older app would not know them).
 */
export const APP_BASE_TREE = withMouthItems(BUILTIN_TREE);
