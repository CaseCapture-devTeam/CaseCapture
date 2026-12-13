// Imported by main.tsx right after the first import, so the question "which build is live?" is on its way before the rest of the app is read (see openUpdate.ts).
import { beginOpenFetch } from './openUpdate';

void beginOpenFetch();
