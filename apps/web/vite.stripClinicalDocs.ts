/**
 * Keeps the clinical review text out of the app.
 *
 * Every clinical tool file (`src/features/specialties/widgets/tools/<id>.tool.ts`) carries, besides what the tool does, the text the OWNER
 * reviews in `docs/clinical-norms.md`: the `norms` block (questions, notes, rows), and on each field its `source` and `docRules`. That text
 * is about 90 kB, and nothing in the running app reads it (only the review document and its tests do). So the production build leaves it
 * out of the tool chunks: the same source files, the same tests, no second copy of the text to keep in step (a tool file stays the one
 * place a rule and its review wording are written).
 *
 * What is removed, by name, in a tool file only:
 *   - a `norms` property (the review block of a tool);
 *   - a `docRules` property;
 *   - a `source` property of a field, an option, a set or a section (an object that also has a `key`, `kind`, `id` or `label` property).
 * Anything else, including the `standard` footnote that the form shows, is kept. It works on the JavaScript the build has already made
 * from the TypeScript (so it needs no TypeScript compiler), and the text-in, text-out function is tested.
 */
import { parseAst, type Plugin } from 'vite';

const TOOL_FILE = /[\\/]widgets[\\/]tools[\\/][^\\/]+\.tool\.ts$/;

interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

const nameOf = (p: Node): string | undefined => {
  if (p.type !== 'Property') return undefined;
  const key = p.key as Node & { name?: string; value?: unknown };
  return key.type === 'Identifier' ? key.name : typeof key.value === 'string' ? key.value : undefined;
};

/** JavaScript text of a tool file with its review text removed. Returns the text unchanged when there is nothing to remove. */
export function stripClinicalDocs(code: string): string {
  const cuts: [number, number][] = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== 'object') return;
    const n = node as Node;
    if (n.type === 'ObjectExpression') {
      const props = n.properties as Node[];
      const names = new Set(props.map(nameOf));
      const described = names.has('key') || names.has('kind') || names.has('id') || names.has('label');
      for (const p of props) {
        const name = nameOf(p);
        if (name === 'norms' || name === 'docRules' || (name === 'source' && described)) {
          // take the comma that follows it too
          let end = p.end;
          while (/\s/.test(code[end] ?? '')) end++;
          cuts.push([p.start, code[end] === ',' ? end + 1 : p.end]);
        }
      }
    }
    for (const value of Object.values(n)) if (value && typeof value === 'object') visit(value);
  };
  visit(parseAst(code));
  if (!cuts.length) return code;
  // a cut inside another cut goes with it: keep the outermost ones, remove from the end so the positions stay right
  const outer = cuts.filter(([a, b]) => !cuts.some(([c, d]) => (c < a && b <= d) || (c <= a && b < d)));
  let out = code;
  for (const [a, b] of [...outer].sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + out.slice(b);
  return out;
}

/** Vite plugin: applies {@link stripClinicalDocs} to the tool files, in production builds only (tests and the dev server use the files whole). */
export function stripClinicalDocsPlugin(): Plugin {
  return {
    name: 'strip-clinical-docs',
    apply: 'build',
    // runs after Vite's own TypeScript step: the code it sees is JavaScript
    transform(code, id) {
      if (!TOOL_FILE.test(id.split('?')[0])) return null;
      const out = stripClinicalDocs(code);
      return out === code ? null : { code: out, map: null };
    },
  };
}
