import { mergeConfig } from 'vite';
import base from './vite.config';

// untracked: lets the dev server of a worktree read the fonts that live in the main checkout's node_modules
export default mergeConfig(base, { server: { fs: { strict: false } } });
