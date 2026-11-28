import { eqi } from '@/lib/text';

export function stableSuggestions(presets: readonly string[], excluded: readonly string[], limit: number): string[] {
  return presets.filter((value) => !excluded.some((text) => eqi(text, value))).slice(0, limit);
}
