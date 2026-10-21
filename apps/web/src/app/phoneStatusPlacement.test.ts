// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Phones have no side rail, so the sync icon and the bell must be reachable on EVERY page of the app shell. Each page gets them
 * from exactly one place: the Home box (its first row), the page header's title row (`PageHeader`, through the shell's slot), or
 * its own top bar (the case editor). This test reads the sources, so a new page, or a page that drops its header, cannot quietly
 * lose them: it has to be added here on purpose.
 */
const src = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8').replace(/\r\n/g, '\n');

/** The paths under the app shell in main.tsx, in order. */
function shellRoutes(): string[] {
  const main = src('main.tsx');
  const start = main.indexOf('<AppShell />');
  expect(start).toBeGreaterThan(-1);
  const block = main.slice(start, main.indexOf('// The Owner Console', start));
  return [...block.matchAll(/path:\s*'([^']+)'/g)].map((m) => m[1]!);
}

describe('the phone status cluster: every page of the app shell has a home for it', () => {
  it('the pages under the shell are the ones this test knows about', () => {
    expect(shellRoutes()).toEqual(['/', '/cases', '/cases/templates', '/cases/shared', '/cases/shared/:id', '/cases/:id/:step?', '/settings/templates', '/settings/sync', '/settings/:tab?', '/export-check', '/subscription', '/portfolio', '/feedback', '/how-it-works']);
  });

  it('Home puts it in the box\'s first row (the box is the page\'s first element), not in a page header', () => {
    const dashboard = src('features/dashboard/Dashboard.tsx');
    expect(dashboard).toContain('<CasesHero variant="home"');
    expect(dashboard).not.toContain('<PageHeader');
    const hero = src('features/hero/CasesHero.tsx');
    expect(hero).toContain('<PhoneStatus tone="onDark"');
    // First row = the full logo (not the mark) at the start, the cluster at the end; the name comes under them.
    expect(hero).toContain('<BrandLogo variant="full" tone="onDark"');
    expect(hero).not.toContain('<BrandLogo variant="mark"');
    expect(hero.indexOf('<PhoneStatus')).toBeGreaterThan(hero.indexOf('<BrandLogo variant="full"'));
    // On a phone (the last of the two layouts in the file) the name comes under the first row.
    expect(hero.lastIndexOf('data-testid="hero-name"')).toBeGreaterThan(hero.indexOf('<PhoneStatus'));
  });

  it('Cases, Settings, Plans and the export check use the page header, which carries the cluster at the end of its title row', () => {
    for (const page of ['features/cases/Library.tsx', 'features/cases/TemplatesTabPage.tsx', 'features/team/SharedWithMe.tsx', 'features/team/page/Header.tsx', 'features/settings/SettingsPage.tsx', 'features/sync/SyncDetailsPage.tsx', 'features/subscription/SubscriptionPage.tsx', 'features/export/check/ExportCheckPage.tsx', 'features/feedback/FeedbackPage.tsx']) {
      expect(src(page), page).toContain('<PageHeader');
    }
    const primitives = src('ui/primitives.tsx');
    expect(primitives).toContain('PageHeaderSlotProvider');
    expect(primitives).toContain('data-testid="page-header-slot"');
  });

  it('How it works (a story, not a page with a header) shows the cluster in its own slim top row on a phone, only inside the app', () => {
    const page = src('features/howItWorks/HowItWorksPage.tsx');
    expect(page).toContain('<PhoneStatus />');
    expect(page).toMatch(/!standalone && phone/);
  });

  it('the shell offers the cluster to every page through the slot, except inside a case', () => {
    const shell = src('app/AppShell.tsx');
    expect(shell).toContain('useMemo(() => (inEditor ? null : <PhoneStatus />), [inEditor])');
    expect(shell).toContain('<PageHeaderSlotProvider value={pageSlot}>');
    expect(shell).not.toContain('WalletChip'); // the credits chip left the top of the phone
    // The old phone-only strip is gone.
    expect(shell).not.toMatch(/flex items-center justify-end gap-2 px-4 pt-1 md:hidden/);
  });

  it('"phone" is one rem query shared by the cluster and the hero, in the unit Tailwind\'s md breakpoint (the rail) goes by', () => {
    expect(src('lib/hooks.ts')).toContain("PHONE_QUERY = '(max-width: 47.999rem)'");
    for (const file of ['app/PhoneStatus.tsx', 'features/hero/CasesHero.tsx']) {
      expect(src(file), file).toContain('useMediaQuery(PHONE_QUERY)');
      expect(src(file), file).not.toContain('767px'); // a pixel count disagrees with the rail when the browser's default font is larger
    }
    // The rail is shown from Tailwind's md (48rem unless the project changes it, which it does not).
    expect(src('styles/index.css')).not.toMatch(/--breakpoint-md/);
    expect(src('app/AppShell.tsx')).toMatch(/hidden[^"']*md:flex/);
  });

  it('the case editor keeps its own sync icon in its top bar, and its header carries the safe-area padding itself', () => {
    const editor = src('features/cases/editor/Editor.tsx');
    expect(editor).toContain('<SyncIndicator');
    expect(editor).toMatch(/<header className="safe-top /);
  });

  it('the owner console is a sibling layout: nothing of the shell\'s provider reaches it', () => {
    const main = src('main.tsx');
    const admin = main.slice(main.indexOf("path: '/admin'"));
    expect(admin.slice(0, 600)).not.toContain('AppShell');
    expect(main).not.toContain('PageHeaderSlotProvider');
    expect(src('features/admin/AdminGate.tsx')).not.toContain('PageHeaderSlotProvider');
  });

  it('the Cases page\'s sticky search bar pins below the safe area (and at the very top from 768px up)', () => {
    expect(src('features/cases/Library.tsx')).toContain('sticky top-[env(safe-area-inset-top)] z-[var(--z-sticky)] md:top-0');
  });
});
