/**
 * LOCAL evaluation of the AI payment-screenshot readers. Not part of CI, not imported by the Worker.
 *
 *   npx tsx apps/api/scripts/receipt-eval.ts --dir <folder OUTSIDE the repo> --providers workers_ai[,anthropic]
 *        [--models id1,id2] [--expected <expected.json>] [--account <cloudflare account id>] [--timeout-ms 6000]
 *
 *  - Workers AI: REST, by default the OpenAI-compatible `POST https://api.cloudflare.com/client/v4/accounts/<account>/ai/v1/chat/completions` (the shape the
 *    adapter was measured with); `--endpoint run` uses `.../ai/run/<model>` instead (the shape `env.AI.run` has in the Worker). Account id from --account or
 *    CLOUDFLARE_ACCOUNT_ID, bearer token from CLOUDFLARE_API_TOKEN. `--models` are Workers AI model ids (default: the default model only, kimi-k2.6;
 *    `--models all` = every model in WORKERS_AI_MODELS).
 *  - Anthropic: the key from ANTHROPIC_API_KEY (model claude-haiku-5-5; `--models` is ignored for it).
 *  - --expected: a JSON map  { "<file name>": { "amount": 650, "ref": "482019375561", "receiver": "01055501234", "paidAt": "2026-10-12T22:42",
 *    "app": "instapay", "status": "success" } }.  amount is in POUNDS, paidAt is Cairo time (or an epoch in ms). Any key may be left out.
 *
 * Secrets are read from the environment only: never printed, never written. The folder of pictures must be outside the repository: real payment
 * screenshots must never be near git. Nothing is written to disk.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cairoToUtc } from '@casecapture/shared';
import { createAnthropicReader } from '../src/services/receiptReader/anthropic.js';
import {
  createWorkersAiReader,
  DEFAULT_WORKERS_AI_MODEL,
  estimateCostUsd,
  normalizeParty,
  readReceipt,
  WORKERS_AI_MODELS,
  type ReadReceiptOutcome,
  type ReceiptReader,
  type WorkersAiRun,
} from '../src/services/receiptReader/index.js';

/* ------------------------------ arguments ------------------------------ */

interface Args {
  dir: string;
  providers: ('workers_ai' | 'anthropic')[];
  models?: string[];
  expected?: string;
  account?: string;
  timeoutMs?: number;
  endpoint: 'chat' | 'run';
}

function parseArgs(argv: string[]): Args {
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith('--')) throw new Error(`Unexpected argument: ${a}`);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) throw new Error(`${a} needs a value`);
    flags.set(a.slice(2), next);
    i++;
  }
  const dir = flags.get('dir');
  if (!dir) throw new Error('--dir <folder of screenshots, outside the repository> is required');
  const providers = (flags.get('providers') ?? 'workers_ai').split(',').map((p) => p.trim()).filter(Boolean);
  for (const p of providers) if (p !== 'workers_ai' && p !== 'anthropic') throw new Error(`Unknown provider "${p}" (workers_ai, anthropic)`);
  const timeout = flags.get('timeout-ms');
  const endpoint = flags.get('endpoint') ?? 'chat';
  if (endpoint !== 'chat' && endpoint !== 'run') throw new Error('--endpoint is chat or run');
  return {
    endpoint,
    dir,
    providers: providers as Args['providers'],
    models: flags.get('models')?.split(',').map((m) => m.trim()).filter(Boolean),
    expected: flags.get('expected'),
    account: flags.get('account'),
    timeoutMs: timeout ? Number(timeout) : undefined,
  };
}

/* ------------------------------ keep real screenshots away from git ------------------------------ */

function git(args: string[], cwd: string): string | undefined {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
}

const inside = (child: string, parent: string): boolean => {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

/** Throws when the folder is in (or is) a repository. Checks: the script's own repository and the main checkout, and whether git itself calls the folder part of a work tree. */
function assertOutsideRepository(dir: string): string {
  const real = realpathSync(resolve(dir));
  if (!statSync(real).isDirectory()) throw new Error(`--dir is not a folder: ${dir}`);
  const here = dirname(fileURLToPath(import.meta.url));
  const roots = new Set<string>();
  const top = git(['rev-parse', '--show-toplevel'], here);
  if (top) roots.add(realpathSync(top));
  const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], here);
  if (common) roots.add(realpathSync(dirname(common))); // the main checkout when this is a linked work tree
  roots.add(realpathSync(resolve(here, '..', '..', '..')));
  for (const root of roots) {
    if (inside(real, root)) throw new Error(`Refusing to run: ${real} is inside the repository (${root}). Keep real payment screenshots outside it.`);
  }
  if (git(['rev-parse', '--is-inside-work-tree'], real) === 'true') throw new Error(`Refusing to run: ${real} is inside a git work tree. Keep real payment screenshots in a plain folder.`);
  return real;
}

/* ------------------------------ readers ------------------------------ */

function workersAiRun(account: string, token: string, endpoint: 'chat' | 'run'): WorkersAiRun {
  const base = `https://api.cloudflare.com/client/v4/accounts/${account}/ai`;
  return async (model, input) => {
    const res = await fetch(endpoint === 'chat' ? `${base}/v1/chat/completions` : `${base}/run/${model}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(endpoint === 'chat' ? { model, ...(input as object) } : input),
    });
    const body = (await res.json().catch(() => undefined)) as
      | { success?: boolean; result?: unknown; errors?: { code?: number; message?: string }[]; error?: { message?: string; code?: number | string } }
      | undefined;
    if (!res.ok || body?.success === false) {
      const e = body?.errors?.[0] ?? body?.error;
      throw new Error(`${res.status} ${e?.code ?? ''}: ${e?.message ?? res.statusText}`.trim());
    }
    return endpoint === 'run' ? body?.result : body; // the chat endpoint answers OpenAI-style, without the {result} wrapper
  };
}

/* ------------------------------ expected values ------------------------------ */

interface Expected {
  amount?: number;
  ref?: string;
  receiver?: string;
  paidAt?: string | number;
  app?: string;
  status?: string;
}

type Verdict = 'right' | 'wrong' | 'missing' | '-';
const FIELDS = ['amount', 'ref', 'receiver', 'paidAt', 'app', 'status'] as const;
type Field = (typeof FIELDS)[number];

function expectedPaidAt(v: string | number): number | undefined {
  if (typeof v === 'number') return v;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  return m ? cairoToUtc(+m[1]!, +m[2]!, +m[3]!, +m[4]!, +m[5]!) : undefined;
}

function judge(out: ReadReceiptOutcome, expected: Expected | undefined): Record<Field, Verdict> {
  const v = Object.fromEntries(FIELDS.map((f) => [f, '-' as Verdict])) as Record<Field, Verdict>;
  if (!expected) return v;
  const cmp = (f: Field, want: unknown, got: unknown) => {
    if (want === undefined) return;
    v[f] = got === undefined ? 'missing' : got === want ? 'right' : 'wrong';
  };
  cmp('amount', expected.amount === undefined ? undefined : Math.round(expected.amount * 100), out.read.amount);
  cmp('ref', expected.ref, out.read.ref);
  cmp('receiver', expected.receiver === undefined ? undefined : (normalizeParty(expected.receiver) ?? expected.receiver), out.read.receiver);
  cmp('paidAt', expected.paidAt === undefined ? undefined : expectedPaidAt(expected.paidAt), out.read.paidAt);
  cmp('app', expected.app === undefined ? undefined : expected.app === 'other' ? 'unknown' : expected.app, out.read.app);
  cmp('status', expected.status, out.extra.status);
  return v;
}

/* ------------------------------ printing ------------------------------ */

const cairo = (ms: number | undefined): string =>
  ms === undefined
    ? '-'
    : new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(ms)).replace(' ', 'T');
const pounds = (p: number | undefined): string => (p === undefined ? '-' : (p / 100).toFixed(2));
const mark = (v: Verdict): string => (v === '-' ? '' : ` [${v}]`);

function printRow(file: string, model: string, out: ReadReceiptOutcome, verdicts: Record<Field, Verdict>): void {
  const r = out.result;
  console.log(`\n${file}  |  ${model}  |  ${r.ms} ms  |  ${r.ok ? 'ok' : `FAILED: ${r.reason}${r.detail ? ` (${r.detail})` : ''}`}`);
  if (!r.ok) return;
  const line = (label: string, value: string, f?: Field) => console.log(`    ${label.padEnd(10)} ${value}${f ? mark(verdicts[f]) : ''}`);
  line('app', out.read.app ?? '-', 'app');
  line('status', out.extra.status ?? '-', 'status');
  line('amount', pounds(out.read.amount), 'amount');
  line('fee/total', `${pounds(out.extra.fee)} / ${pounds(out.extra.total)}`);
  line('ref', out.read.ref ?? '-', 'ref');
  line('receiver', out.read.receiver ?? '-', 'receiver');
  line('paidAt', cairo(out.read.paidAt), 'paidAt');
  line('sender', out.extra.sender ?? '-');
  line('digits', out.extra.digits ?? '-');
  line('edited', out.extra.edited ? `${out.extra.edited.value}${out.extra.edited.reason ? ` (${out.extra.edited.reason})` : ''}` : '-');
  line('confidence', out.read.confidence === undefined ? '-' : out.read.confidence.toFixed(2));
  line('issues', out.issues.length ? out.issues.join(', ') : '-');
  if (r.usage) {
    const cost = estimateCostUsd(r.model, r.usage);
    line('tokens', `in ${r.usage.inputTokens ?? '?'} / out ${r.usage.outputTokens ?? '?'}${cost === undefined ? '' : `  (about ${cost.toFixed(5)} USD)`}`);
  }
}

interface Totals {
  runs: number;
  failed: number;
  ms: number;
  verdicts: Record<Field, Record<Verdict, number>>;
}

function printTotals(byModel: Map<string, Totals>, withExpected: boolean): void {
  console.log('\n==================== totals per model ====================');
  for (const [model, t] of byModel) {
    const ok = t.runs - t.failed;
    console.log(`\n${model}\n    pictures ${t.runs}, failed ${t.failed}, average ${t.runs ? Math.round(t.ms / t.runs) : 0} ms`);
    if (!withExpected) continue;
    let right = 0;
    let judged = 0;
    for (const f of FIELDS) {
      const c = t.verdicts[f];
      const n = c.right + c.wrong + c.missing;
      if (n === 0) continue;
      right += c.right;
      judged += n;
      console.log(`    ${f.padEnd(9)} right ${c.right}  wrong ${c.wrong}  missing ${c.missing}`);
    }
    // a failed read counts every expected field as missing (see the loop below), so "wrong" is the number that must be 0 for money
    console.log(`    overall   ${right}/${judged} fields right (${ok} of ${t.runs} reads succeeded)`);
  }
}

/* ------------------------------ main ------------------------------ */

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const dir = assertOutsideRepository(args.dir);

  const files = readdirSync(dir)
    .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
    .sort();
  if (files.length === 0) throw new Error(`No .jpg, .png or .webp pictures in ${dir}`);

  if (args.expected && !existsSync(resolve(args.expected))) throw new Error(`--expected file not found: ${args.expected}`);
  const expected: Record<string, Expected> = args.expected ? (JSON.parse(readFileSync(resolve(args.expected), 'utf8')) as Record<string, Expected>) : {};

  const readers: { label: string; reader: ReceiptReader }[] = [];
  if (args.providers.includes('workers_ai')) {
    const account = args.account ?? process.env.CLOUDFLARE_ACCOUNT_ID;
    const token = process.env.CLOUDFLARE_API_TOKEN;
    if (!account) throw new Error('Workers AI needs --account or CLOUDFLARE_ACCOUNT_ID');
    if (!token) throw new Error('Workers AI needs CLOUDFLARE_API_TOKEN in the environment');
    const run = workersAiRun(account, token, args.endpoint);
    const chosen = args.models?.length === 1 && args.models[0] === 'all' ? WORKERS_AI_MODELS.map((m) => m.id) : (args.models ?? [DEFAULT_WORKERS_AI_MODEL]);
    for (const model of chosen) readers.push({ label: model, reader: createWorkersAiReader({ run, model }) });
  }
  if (args.providers.includes('anthropic')) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error('Anthropic needs ANTHROPIC_API_KEY in the environment');
    readers.push({ label: 'anthropic:claude-haiku-5-5', reader: createAnthropicReader({ apiKey }) });
  }

  console.log(`Evaluating ${files.length} picture(s) with ${readers.length} reader(s). Nothing is written to disk.`);
  const byModel = new Map<string, Totals>();

  for (const file of files) {
    const bytes = new Uint8Array(readFileSync(join(dir, file)));
    const mime = /\.png$/i.test(file) ? 'image/png' : /\.webp$/i.test(file) ? 'image/webp' : 'image/jpeg';
    const want = expected[file] ?? expected[basename(file)];
    for (const { label, reader } of readers) {
      const timing = args.timeoutMs ? { attemptMs: args.timeoutMs, totalMs: args.timeoutMs * 1.5 } : undefined;
      const out = await readReceipt({ reader, now: Date.now, ...(timing ? { timing } : {}) }, { bytes, mime });
      const verdicts = judge(out, want);
      // when the read failed, every field that was expected is missing
      if (!out.result.ok && want) for (const f of FIELDS) if (want[f] !== undefined) verdicts[f] = 'missing';
      printRow(file, label, out, verdicts);

      const t = byModel.get(label) ?? { runs: 0, failed: 0, ms: 0, verdicts: Object.fromEntries(FIELDS.map((f) => [f, { right: 0, wrong: 0, missing: 0, '-': 0 }])) as Totals['verdicts'] };
      t.runs++;
      if (!out.result.ok) t.failed++;
      t.ms += out.result.ms;
      for (const f of FIELDS) t.verdicts[f][verdicts[f]]++;
      byModel.set(label, t);
    }
  }
  printTotals(byModel, Object.keys(expected).length > 0);
}

main().catch((e: unknown) => {
  // our own messages only: nothing here can hold a key (the keys are never put into a message)
  console.error(`receipt-eval: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
