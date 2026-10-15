import { test, expect, createAccount, login, newDevice, OWNER, ownerApi, watchErrors } from './support/app';

test('J15 owner console: Insights, Finance (a price change with notice), Settings', async ({ browser, request }) => {
  test.setTimeout(240_000);
  const o = await newDevice(browser);
  const watch = watchErrors(o.page);
  await login(o.page, OWNER);
  const notNow = o.page.getByRole('dialog').getByRole('button', { name: 'Not now' });
  await notNow.waitFor({ timeout: 8000 }).then(() => notNow.click()).catch(() => undefined);

  // Insights
  await o.page.goto('/admin/insights');
  await expect(o.page.getByRole('heading', { name: 'Insights' })).toBeVisible();
  await expect(o.page.getByText(/^Updated/)).toBeVisible({ timeout: 30_000 });
  await o.page.getByRole('radio', { name: '90 days' }).click();
  await expect(o.page.getByText(/^Updated/)).toBeVisible();

  // Settings: a switch saves and is still there after a reload
  await o.page.goto('/admin/settings');
  await o.page.getByRole('button', { name: 'Features', exact: true }).or(o.page.getByText('Features', { exact: true })).first().click();
  const google = () => o.page.getByRole('switch', { name: /Portfolios may appear on Google/ });
  await expect(google()).toHaveAttribute('aria-checked', 'false');
  await google().click();
  await expect(google()).toHaveAttribute('aria-checked', 'true');
  await o.page.getByRole('button', { name: /^Save/ }).first().click();
  await expect(o.page.getByText('Saved').first()).toBeVisible({ timeout: 15_000 });
  await o.page.reload();
  await o.page.getByRole('button', { name: 'Features', exact: true }).or(o.page.getByText('Features', { exact: true })).first().click();
  await expect(google()).toHaveAttribute('aria-checked', 'true');
  await google().click();
  await expect(google()).toHaveAttribute('aria-checked', 'false');
  await o.page.getByRole('button', { name: /^Save/ }).first().click();
  await expect(o.page.getByText('Saved').first()).toBeVisible({ timeout: 15_000 });

  // Finance: a proposed price rise waits for him; one tap schedules it (a rise starts after 7 days) and dentists see the notice
  const api = await ownerApi(request);
  // start clean: a change left over from an earlier run is cancelled or rejected first
  const open = (await api.get('/admin/finance/proposals')) as { proposals?: { id: string; kind: string; status: string }[] };
  for (const p of open.proposals ?? []) {
    if (p.kind !== 'price_per_case') continue;
    if (p.status === 'scheduled') await api.post(`/admin/finance/proposals/${p.id}/cancel`);
    if (p.status === 'proposed') await api.post(`/admin/finance/proposals/${p.id}/reject`);
  }
  await api.post('/admin/finance/proposals', { kind: 'price_per_case', after: { pricePerCase: 1200 }, reason: { en: 'Costs went up', ar: 'ارتفعت التكاليف' }, effect: null });
  await o.page.goto('/admin/finance');
  await o.page.getByText('Decisions', { exact: true }).first().click();
  await expect(o.page.getByText('EGP 10 a case to EGP 12 a case').first()).toBeVisible();
  await o.page.getByRole('button', { name: 'Approve and schedule' }).first().click();
  await expect(o.page.getByText('Scheduled').first()).toBeVisible({ timeout: 30_000 });
  await expect(o.page.getByText(/Starts .* \(in [67] days\)|Starts .* \(in 8 days\)/).first()).toBeVisible();
  await expect(o.page.getByText(/Dentists see the notice now/)).toBeVisible();

  const dentist = await newDevice(browser);
  await login(dentist.page, await createAccount(request));
  await dentist.page.getByRole('button', { name: 'Notifications' }).first().click();
  await expect(dentist.page.getByText(/price/i).first()).toBeVisible({ timeout: 30_000 });
  await dentist.context.close();

  // he can still change his mind: cancel keeps the old price
  await o.page.getByRole('button', { name: 'Cancel', exact: true }).first().click();
  const confirm = o.page.getByRole('dialog').getByRole('button', { name: /Cancel the change|Yes|Confirm|Cancel/ }).last();
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
  await expect(o.page.getByText('Scheduled')).toHaveCount(0, { timeout: 15_000 });
  const after = (await api.get('/admin/finance/proposals')) as { proposals?: { kind: string; status: string }[] };
  expect((after.proposals ?? []).filter((p) => p.kind === 'price_per_case' && p.status === 'scheduled')).toEqual([]);
  watch.expectClean();
  await o.context.close();
});
