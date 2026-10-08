import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { KEY_TAUGHT_KV, KEY_TAUGHT_MAX, useKeyTaught } from './keyTaught';

beforeAll(async () => {
  await openUserDb('key-taught-test');
});
afterAll(() => closeUserDb());
beforeEach(() => useKeyTaught.setState({ taught: {}, loaded: false }));

describe('what the dentist taught about key findings (kept on this device)', () => {
  it('remembers a choice now and saves it under diagnosis.keyTaught', async () => {
    useKeyTaught.getState().teach('findings:caries.initial', 'on');
    useKeyTaught.getState().teach('findings:caries.deep', 'off');
    expect(useKeyTaught.getState().taught).toEqual({ 'findings:caries.initial': 'on', 'findings:caries.deep': 'off' });
    await new Promise((r) => setTimeout(r, 30));
    expect(await kvGet(KEY_TAUGHT_KV, null)).toEqual({ 'findings:caries.initial': 'on', 'findings:caries.deep': 'off' });
  });

  it('reads it back on the next visit, and a choice made while it was being read wins', async () => {
    await kvSet(KEY_TAUGHT_KV, { 'findings:missing': 'on', 'findings:wear': 'off', 'findings:bad': 'maybe', '': 'on' });
    const loading = useKeyTaught.getState().load();
    useKeyTaught.getState().teach('findings:wear', 'on');
    await loading;
    expect(useKeyTaught.getState().taught).toEqual({ 'findings:missing': 'on', 'findings:wear': 'on' });
  });

  it('a second choice about the same option replaces the first', () => {
    useKeyTaught.getState().teach('findings:wear', 'on');
    useKeyTaught.getState().teach('findings:wear', 'off');
    expect(useKeyTaught.getState().taught).toEqual({ 'findings:wear': 'off' });
  });

  it('keeps a bounded number of choices (the oldest go first)', () => {
    for (let i = 0; i < KEY_TAUGHT_MAX + 5; i++) useKeyTaught.getState().teach(`findings:o${i}`, 'on');
    const keys = Object.keys(useKeyTaught.getState().taught);
    expect(keys).toHaveLength(KEY_TAUGHT_MAX);
    expect(keys[0]).toBe('findings:o5');
  });

  it('never throws when no database is open', async () => {
    closeUserDb();
    useKeyTaught.setState({ taught: {}, loaded: false });
    await expect(useKeyTaught.getState().load()).resolves.toBeUndefined();
    expect(() => useKeyTaught.getState().teach('findings:x', 'on')).not.toThrow();
    await openUserDb('key-taught-test');
  });
});
