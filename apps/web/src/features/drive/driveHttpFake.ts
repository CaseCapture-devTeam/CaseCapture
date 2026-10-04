import { DRIVE_API, DRIVE_UPLOAD, FOLDER_MIME } from './driveCore';

/**
 * Test support: a small in-memory imitation of the parts of the Google Drive HTTP API the provider uses, at the level of the
 * requests (ids, names, parents, `appProperties`, trashed, creation order):
 *  - searches on `appProperties`, on `'<id>' in parents` and on `name = '…'`, oldest first, with pages and a "search lag" (a file
 *    made a moment ago is not found by a search yet, as with the real Drive, but is found by its id);
 *  - create (JSON), multipart and resumable upload, update of details (merging `appProperties` like Drive does) with
 *    `addParents` / `removeParents`, trash, delete, download;
 *  - a folder in the trash puts what is inside there too;
 *  - the `drive.file` view: an item flagged `hand` (added by the dentist inside an app folder) is NOT in any listing and 404s on
 *    get / update / delete, but it is trashed with its parent and stays when a parent is renamed or moved;
 *  - what Drive does when something is created inside a folder that is in the trash (`createUnderTrashed`): 'accept' (the new file is
 *    in the bin, most likely what the real API does) or 'notfound'. The default can be switched for a whole run with the environment
 *    variable CC_FAKE_TRASH=notfound, so the same suite runs against both;
 *  - requests that really overlap (`latency`), a request counter, and a hook that can cut the run at any request.
 */

export interface Item {
  id: string;
  name: string;
  mimeType?: string;
  parents: string[];
  appProperties: Record<string, string>;
  trashed: boolean;
  created: number;
  /** The request number at which a search starts to see this item (see `searchLag`). */
  visibleAt: number;
  content: Buffer;
  revisions: number;
  /** Changes on every update (a counter, shown as `modifiedTime`). */
  modified: number;
  /** Added by the dentist by hand (see the `drive.file` view above). */
  hand?: boolean;
}
export interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Buffer | null;
}
export interface Session {
  target: string | null;
  meta: { name?: string; mimeType?: string; parents?: string[]; appProperties?: Record<string, string> };
  total: number;
  data: Buffer[];
  received: number;
}
export type Failure = { when: (c: Call) => boolean; make: () => Response | 'throw' | 'throw-after'; times: number };

/** A request body as bytes (a Blob made in another realm, as in the jsdom tests, is read through its own methods). */
async function bytesOf(body: BodyInit): Promise<Uint8Array> {
  if (typeof body === 'string') return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return body;
  if (typeof (body as Blob).arrayBuffer === 'function') return new Uint8Array(await (body as Blob).arrayBuffer());
  return new Uint8Array(await new Response(body).arrayBuffer());
}

export class HttpDrive {
  items = new Map<string, Item>();
  log: Call[] = [];
  sessions = new Map<string, Session>();
  nextId = 1;
  clock = 1;
  offline = false;
  failures: Failure[] = [];
  /** Requests received so far. */
  requests = 0;
  /** A search does not see an item until this many more requests have arrived (0 = at once). */
  searchLag = 0;
  /** Milliseconds each request waits before Drive handles it, so requests from concurrent callers really overlap. */
  latency = 0;
  /** What the app can see: 'drive.file' hides what the dentist added by hand ('all' shows everything, as a full-Drive scope would). */
  visibility: 'drive.file' | 'all' = 'drive.file';
  /** What happens when something is created inside a folder in the trash. */
  createUnderTrashed: 'accept' | 'notfound' = process.env.CC_FAKE_TRASH === 'notfound' ? 'notfound' : 'accept';
  /** How many creations share one `createdTime` (1 = every item has its own; 2 or more makes ties). */
  timeResolution = 1;
  /** Smaller pages for the searches (to test paging). */
  pageSize: number | null = null;
  /** Runs before request number `n` (1-based) is handled: throw to cut the run there (the request is lost). */
  hook: ((n: number, call: Call) => void | Promise<void>) | null = null;
  /** Request numbers whose answer is lost AFTER Drive handled them. */
  loseAnswerAt = new Set<number>();

  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    if (this.offline) throw new TypeError('network down');
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    const body = init.body ? Buffer.from(await bytesOf(init.body)) : null;
    const call: Call = { method, url, headers: Object.fromEntries(Object.entries((init.headers as Record<string, string>) ?? {})), body };
    const n = ++this.requests;
    this.log.push(call);
    if (init.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    if (this.latency) await new Promise((r) => setTimeout(r, this.latency));
    await this.hook?.(n, call);
    const failure = this.failures.find((f) => f.times > 0 && f.when(call));
    let after = this.loseAnswerAt.has(n);
    if (failure) {
      failure.times--;
      const made = failure.make();
      if (made === 'throw') throw new TypeError('network down');
      if (made === 'throw-after') after = true;
      else return made;
    }
    const res = this.handle(call);
    if (after) throw new TypeError('network down (answer lost)');
    return res;
  };

  /* ---- answers ---- */

  private json(data: unknown, status = 200) {
    return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  }
  private notFound() {
    return this.json({ error: { code: 404, errors: [{ reason: 'notFound' }] } }, 404);
  }
  /** In the trash itself, or inside a folder that is. */
  trashedNow(f: Item, depth = 0): boolean {
    if (f.trashed) return true;
    if (depth > 20) return false;
    return f.parents.some((p) => {
      const parent = this.items.get(p);
      return !!parent && this.trashedNow(parent, depth + 1);
    });
  }
  private seen(f: Item | undefined): f is Item {
    return !!f && !(this.visibility === 'drive.file' && f.hand);
  }
  private view(f: Item) {
    return {
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      createdTime: new Date(Date.UTC(2026, 0, 1) + Math.floor(f.created / this.timeResolution) * 1000).toISOString(),
      modifiedTime: new Date(Date.UTC(2026, 0, 1) + f.modified * 1000).toISOString(),
      trashed: this.trashedNow(f),
      parents: f.parents,
      ...(f.mimeType === FOLDER_MIME ? {} : { size: String(f.content.length) }),
      appProperties: f.appProperties,
      webViewLink: f.mimeType === FOLDER_MIME ? `https://drive.google.com/drive/folders/${f.id}` : `https://drive.google.com/file/d/${f.id}/view`,
    };
  }
  add(meta: Session['meta'], content: Buffer): Item {
    const id = `id${this.nextId++}`;
    const created = this.clock++;
    const item: Item = { id, name: meta.name ?? 'Untitled', mimeType: meta.mimeType, parents: meta.parents ?? [], appProperties: meta.appProperties ?? {}, trashed: false, created, visibleAt: this.requests + this.searchLag, content, revisions: 1, modified: created };
    this.items.set(id, item);
    return item;
  }
  /** Can something be created inside these parents? */
  private parentsOk(meta: { parents?: string[] }): boolean {
    return (meta.parents ?? []).every((p) => {
      const parent = this.items.get(p);
      return this.seen(parent) && (this.createUnderTrashed === 'accept' || !this.trashedNow(parent));
    });
  }
  /** An item the dentist added by hand (the app cannot see it). */
  addHand(meta: Session['meta'], content: Buffer = Buffer.alloc(0)): Item {
    const item = this.add(meta, content);
    item.hand = true;
    return item;
  }

  /* ---- searches ---- */

  private search(u: URL): Response {
    const q = u.searchParams.get('q') ?? '';
    const unq = (v: string) => v.replace(/\\(.)/g, '$1');
    const props = [...q.matchAll(/appProperties has \{ key='((?:[^'\\]|\\.)*)' and value='((?:[^'\\]|\\.)*)' \}/g)].map((x) => [unq(x[1]!), unq(x[2]!)] as const);
    const inParent = /'((?:[^'\\]|\\.)*)' in parents/.exec(q);
    const named = /(?:^| and )name = '((?:[^'\\]|\\.)*)'/.exec(q);
    const desc = (u.searchParams.get('orderBy') ?? '').endsWith('desc');
    const all = [...this.items.values()]
      .filter((f) => this.seen(f) && !this.trashedNow(f) && f.visibleAt <= this.requests)
      .filter((f) => props.every(([k, v]) => f.appProperties[k] === v))
      .filter((f) => !inParent || f.parents.includes(unq(inParent[1]!)))
      .filter((f) => !named || f.name.toLowerCase() === unq(named[1]!).toLowerCase())
      .sort((a, b) => (desc ? b.created - a.created : a.created - b.created));
    const size = Math.min(Number(u.searchParams.get('pageSize') ?? 100), this.pageSize ?? 100000);
    const start = Number(u.searchParams.get('pageToken') ?? 0);
    return this.json({ files: all.slice(start, start + size).map((f) => this.view(f)), ...(start + size < all.length ? { nextPageToken: String(start + size) } : {}) });
  }

  /* ---- requests ---- */

  /** Drive merges properties on update; a null value deletes that property. */
  private mergeProps(f: Item, props: Record<string, string | null>) {
    const next = { ...f.appProperties };
    for (const [k, v] of Object.entries(props)) {
      if (v === null) delete next[k];
      else next[k] = v;
    }
    f.appProperties = next;
  }

  private changeParents(f: Item, u: URL) {
    const add = u.searchParams.get('addParents');
    const remove = (u.searchParams.get('removeParents') ?? '').split(',').filter(Boolean);
    if (remove.length) f.parents = f.parents.filter((p) => !remove.includes(p));
    if (add && !f.parents.includes(add)) f.parents = [...f.parents, add];
  }

  private handle(call: Call): Response {
    const u = new URL(call.url);
    const where = u.origin + u.pathname;
    const { method, body } = call;

    if (u.searchParams.get('upload_id')) return this.chunk(call, u.searchParams.get('upload_id')!);

    if (where === `${DRIVE_API}/files` && method === 'GET') return this.search(u);
    if (where === `${DRIVE_API}/files` && method === 'POST') {
      const meta = JSON.parse(body!.toString('utf8'));
      if (!this.parentsOk(meta)) return this.notFound();
      return this.json(this.view(this.add(meta, Buffer.alloc(0))));
    }
    if (where === `${DRIVE_UPLOAD}/files` && method === 'POST') return this.upload(call, u, null);
    const m = /\/files\/([^/]+)$/.exec(u.pathname);
    if (m) {
      const id = decodeURIComponent(m[1]!);
      const f = this.items.get(id);
      if (!this.seen(f)) return this.notFound();
      if (where.startsWith(DRIVE_UPLOAD) && method === 'PATCH') return this.upload(call, u, f);
      if (method === 'PATCH') {
        const meta = JSON.parse(body!.toString('utf8'));
        if (meta.name) f.name = meta.name;
        if (meta.appProperties) this.mergeProps(f, meta.appProperties);
        if (typeof meta.trashed === 'boolean') f.trashed = meta.trashed;
        f.modified = this.clock++;
        this.changeParents(f, u);
        return this.json(this.view(f));
      }
      if (method === 'DELETE') {
        // Deleting a folder deletes what is inside it.
        const gone = new Set<string>([id]);
        for (let grew = true; grew; ) {
          grew = false;
          for (const f of this.items.values()) {
            if (!gone.has(f.id) && f.parents.some((p) => gone.has(p))) {
              gone.add(f.id);
              grew = true;
            }
          }
        }
        for (const g of gone) this.items.delete(g);
        return new Response(null, { status: 204 });
      }
      if (method === 'GET' && u.searchParams.get('alt') === 'media') return new Response(new Uint8Array(f.content), { status: 200 });
      if (method === 'GET') return this.json(this.view(f));
    }
    return this.json({ error: 'unhandled ' + method + ' ' + call.url }, 500);
  }

  private parse(call: Call) {
    return parseMultipart(call.body!, call.headers['Content-Type']!);
  }

  private upload(call: Call, u: URL, target: Item | null): Response {
    const kind = u.searchParams.get('uploadType');
    if (kind === 'multipart') {
      const { meta, media } = this.parse(call);
      if (target) return this.json(this.finish(target, meta, media, u));
      if (!this.parentsOk(meta)) return this.notFound();
      return this.json(this.view(this.add(meta, media)), 200);
    }
    if (kind === 'resumable') {
      const meta = JSON.parse(call.body!.toString('utf8')) as Session['meta'];
      if (!target && !this.parentsOk(meta)) return this.notFound();
      const id = `s${this.sessions.size + 1}`;
      this.sessions.set(id, { target: target?.id ?? null, meta, total: Number(call.headers['X-Upload-Content-Length']), data: [], received: 0 });
      return new Response(null, { status: 200, headers: { Location: `${DRIVE_UPLOAD}/files?uploadType=resumable&upload_id=${id}` } });
    }
    return this.json({ error: 'bad uploadType' }, 400);
  }

  private finish(target: Item, meta: Session['meta'], content: Buffer, u?: URL) {
    if (meta.name) target.name = meta.name;
    if (meta.mimeType) target.mimeType = meta.mimeType;
    if (meta.appProperties) this.mergeProps(target, meta.appProperties);
    target.modified = this.clock++;
    target.content = content;
    target.revisions++;
    if (u) this.changeParents(target, u);
    return this.view(target);
  }

  private chunk(call: Call, id: string): Response {
    const s = this.sessions.get(id);
    if (!s) return this.json({ error: { code: 404 } }, 404);
    const range = call.headers['Content-Range']!;
    const query = /^bytes \*\/(\d+)$/.exec(range);
    const range308 = (n: number) => new Response(null, { status: 308, headers: n > 0 ? { Range: `bytes=0-${n - 1}` } : {} });
    if (query) return range308(s.received);
    const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range)!;
    const start = Number(m[1]);
    const end = Number(m[2]) + 1;
    if (start !== s.received) return new Response(null, { status: 416 });
    s.data.push(call.body!);
    s.received = end;
    if (end < s.total) return range308(end);
    const content = Buffer.concat(s.data);
    if (s.target) return this.json(this.finish(this.items.get(s.target)!, s.meta, content));
    return this.json(this.view(this.add({ ...s.meta, name: s.meta.name ?? 'Untitled' }, content)), 201);
  }

  /* ---- for assertions ---- */

  /** Every item (in the trash or not) with this `cc` tag. */
  byProp(cc: string): Item[] {
    return [...this.items.values()].filter((f) => f.appProperties.cc === cc);
  }
  /** Live (not trashed, not inside a trashed folder) items with this `cc` tag. */
  live(cc: string): Item[] {
    return this.byProp(cc).filter((f) => !this.trashedNow(f));
  }
  creates() {
    return this.log.filter((c) => c.method === 'POST');
  }
  chunks() {
    return this.log.filter((c) => c.method === 'PUT' && /bytes \d/.test(c.headers['Content-Range'] ?? ''));
  }
  /** The names from the top: "CaseCapture/Orthodontics/Ahmed/Photos/01 Smile.jpg". */
  pathOf(id: string): string {
    const parts: string[] = [];
    let cur = this.items.get(id);
    for (let i = 0; cur && i < 20; i++) {
      parts.unshift(cur.name);
      cur = this.items.get(cur.parents[0] ?? '');
    }
    return parts.join('/');
  }
  /** Every live item as "path [cc]" (folders end with a slash), sorted: the whole layout at a glance. */
  layout(): string[] {
    return [...this.items.values()]
      .filter((f) => !this.trashedNow(f))
      .map((f) => `${this.pathOf(f.id)}${f.mimeType === FOLDER_MIME ? '/' : ''} [${f.appProperties.cc ?? '-'}]`)
      .sort();
  }
  /** A copy of the whole state (for "no content was lost" comparisons). */
  contents(): Map<string, string> {
    return new Map([...this.items.values()].filter((f) => f.mimeType !== FOLDER_MIME).map((f) => [f.id, f.content.toString('latin1')]));
  }
}

/** Splits a multipart/related request into its JSON details and its content. */
export function parseMultipart(body: Buffer, contentType: string) {
  const boundary = /boundary=(.+)$/.exec(contentType)![1]!;
  const text = body.toString('latin1');
  const parts = text.split(`--${boundary}`).filter((p) => p.trim() !== '' && p.trim() !== '--');
  const data = (p: string) => p.slice(p.indexOf('\r\n\r\n') + 4).replace(/\r\n$/, '');
  return {
    meta: JSON.parse(Buffer.from(data(parts[0]!), 'latin1').toString('utf8')) as Session['meta'],
    media: Buffer.from(data(parts[1]!), 'latin1'),
    mediaHead: parts[1]!.slice(0, parts[1]!.indexOf('\r\n\r\n')),
  };
}

/* ------------------------------ a Drive as the first app versions left it ------------------------------ */

const FOLDER = 'application/vnd.google-apps.folder';

export interface OldCase {
  id: string;
  patient?: string;
  specialty?: string;
  photos?: number;
  /** Photo ids that also have an original (an edited photo). */
  originals?: number[];
  deleted?: boolean;
  /** Files in the old "CaseCapture exports" folder for this case. */
  exports?: ('pptx' | 'pdf' | 'html')[];
  /** The old race: a second folder of each of these kinds, with some of the pictures in it. */
  twins?: ('casedir' | 'photosdir' | 'thumbsdir')[];
  updatedAt?: number;
  /** The case file's content when it must be a REAL one (a restore reads it). */
  json?: string;
}

export interface OldDrive {
  root: Item;
  cases: Item;
  library: Item;
  exportsRoot: Item | null;
  byCase: Record<string, { dir: Item; caseFile: Item; photosDir?: Item; thumbsDir?: Item; photoFiles: Item[]; thumbFiles: Item[]; exportDir?: Item; exportFiles: Item[] }>;
}

/** The case file the old app wrote (enough of it for the tests: name, specialty and the pictures' order and category). */
export const oldCaseJson = (c: OldCase): string =>
  JSON.stringify({
    formatVersion: 1,
    kind: 'case',
    savedAt: 1,
    case: { id: c.id, specialty: c.specialty ?? 'ortho', patient: { name: c.patient ?? '' }, updatedAt: c.updatedAt ?? 100 },
    photos: Array.from({ length: c.photos ?? 0 }, (_, i) => ({ id: `${c.id}-p${i + 1}`, name: `IMG_${i}.jpg`, category: i % 2 ? 'intraoral' : 'extraoral', order: i, createdAt: i })),
  });

/** What the app made in the first versions: "CaseCapture backup" > cases > <caseId> > case.json, photos/, thumbs/, originals/; and "CaseCapture exports". */
export function seedOldDrive(d: HttpDrive, cases: OldCase[]): OldDrive {
  const folder = (name: string, parent: Item | null, props: Record<string, string>) => d.add({ name, mimeType: FOLDER, parents: parent ? [parent.id] : [], appProperties: props }, Buffer.alloc(0));
  const file = (name: string, parent: Item, props: Record<string, string>, content: string, mimeType?: string) => d.add({ name, mimeType, parents: [parent.id], appProperties: props }, Buffer.from(content));
  const root = folder('CaseCapture backup', null, { cc: 'root' });
  const library = file('library.json', root, { cc: 'library' }, '{"formatVersion":1,"kind":"library"}');
  const casesDir = folder('cases', root, { cc: 'casesdir' });
  const exportsRoot = cases.some((c) => c.exports?.length) ? folder('CaseCapture exports', null, { cc: 'exportsroot' }) : null;
  const out: OldDrive = { root, cases: casesDir, library, exportsRoot, byCase: {} };
  for (const c of cases) {
    const dir = folder(c.id, casesDir, { cc: 'casedir', caseId: c.id });
    const entry: OldDrive['byCase'][string] = { dir, caseFile: null as unknown as Item, photoFiles: [], thumbFiles: [], exportFiles: [] };
    out.byCase[c.id] = entry;
    entry.caseFile = file('case.json', dir, { cc: 'case', caseId: c.id, updatedAt: String(c.updatedAt ?? 100), deleted: c.deleted ? '1' : '0' }, c.deleted ? JSON.stringify({ formatVersion: 1, kind: 'deleted', caseId: c.id, deletedAt: c.updatedAt ?? 100 }) : (c.json ?? oldCaseJson(c)), 'application/json');
    const n = c.photos ?? 0;
    if (n > 0 && !c.deleted) {
      entry.photosDir = folder('photos', dir, { cc: 'photosdir', caseId: c.id });
      entry.thumbsDir = folder('thumbs', dir, { cc: 'thumbsdir', caseId: c.id });
      const twinPhotos = c.twins?.includes('photosdir') ? folder('photos', dir, { cc: 'photosdir', caseId: c.id }) : null;
      const twinThumbs = c.twins?.includes('thumbsdir') ? folder('thumbs', dir, { cc: 'thumbsdir', caseId: c.id }) : null;
      for (let i = 1; i <= n; i++) {
        const pid = `${c.id}-p${i}`;
        const intoTwin = i % 2 === 0;
        entry.photoFiles.push(file(`${pid}.jpg`, intoTwin && twinPhotos ? twinPhotos : entry.photosDir, { cc: 'photo', caseId: c.id, photoId: pid }, `full-${pid}`, 'image/jpeg'));
        entry.thumbFiles.push(file(`${pid}.jpg`, intoTwin && twinThumbs ? twinThumbs : entry.thumbsDir, { cc: 'thumb', caseId: c.id, photoId: pid }, `thumb-${pid}`, 'image/jpeg'));
      }
      if (c.originals?.length) {
        const od = folder('originals', dir, { cc: 'originalsdir', caseId: c.id });
        for (const i of c.originals) file(`${c.id}-p${i}.jpg`, od, { cc: 'orig', caseId: c.id, photoId: `${c.id}-p${i}` }, `orig-${c.id}-p${i}`, 'image/jpeg');
      }
    }
    if (c.twins?.includes('casedir') && !c.deleted) {
      // The other folder the race made: it holds some of the pictures too.
      const twin = folder(c.id, casesDir, { cc: 'casedir', caseId: c.id });
      const tp = folder('photos', twin, { cc: 'photosdir', caseId: c.id });
      file(`${c.id}-extra.jpg`, tp, { cc: 'photo', caseId: c.id, photoId: `${c.id}-extra` }, `full-${c.id}-extra`, 'image/jpeg');
    }
    if (c.exports?.length && exportsRoot) {
      const ed = folder(`${c.patient ?? c.id} - 12`, exportsRoot, { cc: 'exportdir', caseId: c.id, nm: 'abcdef12' });
      entry.exportDir = ed;
      for (const f of c.exports) entry.exportFiles.push(file(`${(c.patient ?? c.id).replace(/ /g, '_')}_CaseCapture.${f}`, ed, { cc: 'export', caseId: c.id, format: f }, `export-${c.id}-${f}`));
    }
  }
  return out;
}
