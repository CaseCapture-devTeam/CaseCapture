import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import type { Lang } from '@/features/specialties/widgets/schema';
import { buildAppWords, NO_APP_WORDS, type AppWords, type AppWordsSource } from './appWords';

/** What a screen needs to PRINT the names the app wrote in the language in use. Display only: nothing here is a key or a stored value. */
export interface CaseWords {
  /** The app's language. */
  lang: Lang;
  /** The text in the app's language when the app wrote it, else the text unchanged. Stable while the case's words and the language stay. */
  say: (text: string) => string;
  /** `say` for a finding the app works out right now from the charts (the rows of "Problems and their treatment"), which need not be among the case's stored texts. */
  sayDerived: (text: string) => string;
  words: AppWords;
}

const identity = (text: string): string => text;

/**
 * The dictionaries made lately, by the pieces of the case they were made from. Many components of one screen ask for the words of the same case version; they all get the
 * one that was made, so it is built once per change of the case, not once per component or per row.
 */
const made: Array<{ deps: readonly unknown[]; words: AppWords }> = [];
const MADE_MAX = 6;
function wordsOf(deps: readonly unknown[], make: () => AppWords): AppWords {
  const hit = made.find((m) => m.deps.every((d, i) => Object.is(d, deps[i])));
  if (hit) return hit.words;
  const words = make();
  made.unshift({ deps, words });
  made.length = Math.min(made.length, MADE_MAX);
  return words;
}

/**
 * The names the app wrote in a case (steps, plan lines, findings of the charts), in the language in use. The dictionary is worked out once per version of the pieces of the
 * case it reads, never per row, and a screen that shows a stored name calls `say` on it for what is PRINTED only: every key, comparison, tick, comment and write keeps
 * using the stored text. `c` can be a case or the shared body of a team case. Nothing is written by reading it.
 */
export function useCaseWords(c: (AppWordsSource & { specialty?: string }) | null | undefined): CaseWords {
  const { i18n } = useTranslation();
  const lang: Lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const tree = useToothTree(c?.specialty);
  // The case is a new object whenever anything in it changes; these are the parts the dictionary reads, so a change elsewhere (a note, a photo) does not rebuild it.
  const { findings, problem, steps, plan, widgets } = c ?? {};
  const added = c?.journey?.added;
  const words = useMemo(
    () => (c ? wordsOf([findings, problem, steps, added, plan, widgets, tree], () => buildAppWords({ findings, problem, steps, journey: { added }, plan, widgets }, tree)) : NO_APP_WORDS),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `c` is read only to know whether there is a case
    [!!c, findings, problem, steps, added, plan, widgets, tree],
  );
  const say = useMemo(() => (words.size ? (text: string) => words.say(text, lang) : identity), [words, lang]);
  const sayDerived = useMemo(() => (text: string) => words.sayDerived(text, lang), [words, lang]);
  return useMemo(() => ({ lang, say, sayDerived, words }), [lang, say, sayDerived, words]);
}
