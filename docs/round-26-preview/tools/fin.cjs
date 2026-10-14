// node fin.cjs <pc|phone> [panels] : shots of the five panels on the real (mocked-API) console page -> fin/<panel>-<dev>.png
const fs = require('fs');
const { chromium, BASE } = require('./pw.cjs');
const dev = process.argv[2] || 'pc';
const phone = dev === 'phone';
const PERMS = ['overview.view', 'users.view', 'users.edit', 'requests.view', 'requests.decide', 'subscriptions.view', 'plans.edit', 'settings.view', 'team.manage', 'audit.view', 'content.edit', 'insights.view', 'messaging.send', 'support.reply'];
const ME = { user: { id: 'u-owner', name: 'Dr. Yousef Samy', email: 'owner@example.test', phone: '+201000000001', role: 'owner' }, role: 'owner', permissions: PERMS, mfa: { enabled: true } };
// October 2026 made-up numbers (pounds); every figure agrees with prototypes/finance/FinanceProto.tsx
const BASE_M = [
  ['2026-05', [6000, 400, 2800], [400, 3200, 4450, 350], 92, 22, 120],
  ['2026-06', [7100, 500, 3400], [600, 3600, 4680, 420], 110, 24, 150],
  ['2026-07', [8000, 600, 4000], [900, 4000, 4720, 480], 126, 24, 180],
  ['2026-08', [9000, 700, 4400], [1200, 4500, 4760, 540], 141, 24, 200],
  ['2026-09', [11200, 800, 4400], [1500, 5100, 4680, 620], 164, 33, 225],
  ['2026-10', [13800, 1000, 3600], [1900, 5400, 4700, 700], 184, 32, 239],
];
const summary = (months) => {
  const ms = BASE_M.slice(-months).map(([month, [plan, pack, topup], [server, marketing, tools, fees], paying, fresh, active]) => {
    const inc = plan + pack + topup;
    const exp = server + marketing + tools + fees;
    const c = (p) => p * 100;
    return {
      month, available: true, rate: null, skippedExpenses: 0,
      income: { plan: c(plan), pack: c(pack), topup: c(topup) }, incomeTotal: c(inc),
      expenses: [{ categoryId: 'server', amount: c(server) }, { categoryId: 'marketing', amount: c(marketing) }, { categoryId: 'fees', amount: c(fees) }, { categoryId: 'tools-1', amount: c(tools) }],
      expensesTotal: c(exp), profit: c(inc - exp), keepPer100: Math.round(((inc - exp) / inc) * 1000) / 10,
      payingDentists: paying, newPayingDentists: fresh, activeDentists: active, avgIncomePerPayer: Math.round(c(inc) / paying), breakEvenDentists: Math.ceil(exp / (inc / paying)),
    };
  });
  const income = ms.reduce((s, m) => s + m.incomeTotal, 0);
  const expenses = ms.reduce((s, m) => s + m.expensesTotal, 0);
  return {
    currency: 'EGP', months: ms,
    totals: { income, expenses, profit: income - expenses, keepPer100: Math.round(((income - expenses) / income) * 1000) / 10 },
    categories: [
      { id: 'server', nameEn: 'Server', nameAr: 'Server', sort: 1, builtin: true },
      { id: 'marketing', nameEn: 'Marketing', nameAr: 'Marketing', sort: 2, builtin: true },
      { id: 'people', nameEn: 'People', nameAr: 'People', sort: 3, builtin: true },
      { id: 'fees', nameEn: 'Payment fees', nameAr: 'Payment fees', sort: 4, builtin: true },
      { id: 'tools-1', nameEn: 'Tools and subscriptions', nameAr: 'Tools', sort: 5, builtin: false },
    ],
    latestRate: null,
  };
};
const stamp = '2026-10-01T08:00:00.000Z';
const ex = (id, title, category, kind, amount, startsOn, extra = {}) => ({ id, title, category, kind, amount, currency: 'EGP', startsOn, endsOn: null, note: null, source: 'owner', createdAt: stamp, updatedAt: stamp, ...extra });
const EXPENSES = [ex('e1', 'Marketing', 'marketing', 'monthly', 540000, '2026-05-01'), ex('e2', 'E-mail and WhatsApp services', 'tools-1', 'monthly', 210000, '2026-01-01'), ex('e3', 'Cloudflare and AI', 'server', 'monthly', 190000, '2026-05-01', { source: 'meter' }), ex('e4', 'Domain', 'tools-1', 'yearly', 72000, '2026-03-01')];

(async () => {
  fs.mkdirSync('fin', { recursive: true });
  const b = await chromium.launch();
  const vp = phone ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
  const c = await b.newContext({ viewport: vp, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone });
  const p = await c.newPage();
  await p.addInitScript(() => {
    try { localStorage.setItem('cc.lang', 'en'); } catch (e) { /* ignore */ }
  });
  await p.route((url) => url.pathname.startsWith('/v1/') || url.pathname === '/health', (route) => {
    const u = new URL(route.request().url());
    const path = u.pathname;
    const json = (o, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(o) });
    if (path.endsWith('/admin/me')) return json(ME);
    if (path.endsWith('/admin/finance/summary')) return json(summary(+u.searchParams.get('months') || 6));
    if (path.endsWith('/admin/finance/expenses')) return json({ expenses: EXPENSES });
    if (path.includes('/auth/refresh')) return json({ code: 'unavailable' }, 503);
    return json({});
  });
  const errs = [];
  p.on('console', (m) => m.type() === 'error' && errs.push('C:' + m.text().slice(0, 160)));
  p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  await p.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await p.waitForTimeout(800);
  await p.evaluate(async () => {
    const find = async (q) => {
      const e = performance.getEntriesByType('resource').map((r) => r.name).find((n) => new URL(n).pathname === q);
      return import(e || q);
    };
    const api = await find('/src/features/auth/api.ts');
    api.setAccessToken('prototype-token');
    const s = await find('/src/features/auth/session.ts');
    s.useSession.setState({ status: 'signedIn', user: { id: 'u-owner', name: 'Dr. Yousef Samy', email: 'owner@example.test', phone: '+201000000001', role: 'owner', emailVerified: true }, licence: null, online: true });
    history.pushState({}, '', '/admin/finance?fp=1');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await p.waitForTimeout(3500);
  if (phone) await p.addStyleTag({ content: 'header, [class*="sticky"] { position: static !important; }' });
  console.log('url', p.url(), 'errs', errs, JSON.stringify(await p.evaluate(() => document.body.innerText.slice(0, 200))));
  await p.screenshot({ path: `fin/_page-${dev}.png` });
  const panels = process.argv[3] ? process.argv[3].split(',') : ['alerts', 'decisions', 'approvals', 'economics', 'forecast'];
  for (const name of panels) {
    const sel = '#fp-' + name;
    const box = await p.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el) return null;
      return { h: el.getBoundingClientRect().height };
    }, sel);
    if (!box) { console.log('missing', name); continue; }
    if (!phone) await p.setViewportSize({ width: 1440, height: Math.min(2400, Math.max(900, Math.round(box.h + 150))) });
    await p.waitForTimeout(400);
    await p.evaluate((s) => {
      const el = document.querySelector(s);
      el.scrollIntoView({ block: 'start' });
      let n = el;
      while (n) { if (n.scrollHeight > n.clientHeight + 4 && getComputedStyle(n).overflowY !== 'visible' && n !== document.body) break; n = n.parentElement; }
      (n || document.scrollingElement).scrollBy(0, -72);
    }, sel);
    await p.waitForTimeout(500);
    if (phone) {
      const el = await p.$(sel);
      await el.screenshot({ path: `fin/${name}-phone.png` });
    } else {
      await p.screenshot({ path: `fin/${name}-pc.png` });
      const el = await p.$(sel);
      await el.screenshot({ path: `fin/el-${name}-pc.png` });
    }
    console.log('shot', name, Math.round(box.h));
  }
  await b.close();
})();
