import { useEditor } from '@/app/stores';
import { useCaseWords, type CaseWords } from '../useCaseWords';

/** The names the app wrote in the open case, in the language in use (see `useCaseWords`): what the editor's screens print for a step, a plan line or a finding. Display only. */
export const useEditorWords = (): CaseWords => useCaseWords(useEditor((s) => s.c));
