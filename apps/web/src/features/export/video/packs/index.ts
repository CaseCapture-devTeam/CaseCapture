import type { VideoStyleId } from '../style';
import type { PackFactory } from './kit';
import { documentaryPack } from './documentary';
import { journeyPack } from './journey';
import { phonePack } from './phone';
import { wordsPack } from './words';

/** The looks that draw their scenes their own way. A look not listed here is drawn by the standard renderer. */
export const PACKS: Partial<Record<VideoStyleId, PackFactory>> = { words: wordsPack, journey: journeyPack, phone: phonePack, documentary: documentaryPack };
