// jsdom has no crypto.subtle; this file talks to Node's own Web Crypto.
// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { SHARE_ASK_BOX_RE } from '@casecapture/shared';

// the share files use the page's own `crypto`: give them Node's
vi.stubGlobal('crypto', webcrypto);

import { cleanQuestion, lockQuestion, normalPhone, openQuestion, whatsappChatUrl, type LeadPayload } from './leads';

/** A stand-in for the account's RSA box: it keeps what it was asked to lock under a 342-character name (the real one is tested with the team's boxes). */
function fakeBoxes() {
  const kept = new Map<string, Uint8Array>();
  let n = 0;
  return {
    box: async (_publicKey: string, bytes: Uint8Array) => {
      const name = String(++n).padStart(342, 'A');
      kept.set(name, new Uint8Array(bytes));
      return name;
    },
    open: async (box: string) => kept.get(box) ?? null,
    kept,
  };
}
const payload: LeadPayload = { v: 1, q: 'Is the treatment painful, and how long does it take?', phone: '+201012345678', consent: true, at: 1_700_000_000_000 };

describe("a viewer's question is locked before it leaves the browser", () => {
  it('goes out as `<account box>.<locked words>`: the server-side shape, with no plaintext in it', async () => {
    const boxes = fakeBoxes();
    const locked = await lockQuestion(payload, 'K'.repeat(400), boxes.box);
    expect(SHARE_ASK_BOX_RE.test(locked)).toBe(true);
    for (const secret of ['painful', '+2010', '1012345678', 'treatment']) expect(locked).not.toContain(secret);
    expect(locked.length).toBeLessThan(5000);
  });

  it('is opened on the dentist\'s device with the account box, back to exactly what was typed (also in Arabic)', async () => {
    const boxes = fakeBoxes();
    const arabic: LeadPayload = { ...payload, q: 'هل العلاج مؤلم؟ وكم يستغرق؟' };
    const locked = await lockQuestion(arabic, 'K'.repeat(400), boxes.box);
    expect(await openQuestion(locked, boxes.open)).toEqual(arabic);
  });

  it('every question gets its own key, so one opened box opens only its own question', async () => {
    const boxes = fakeBoxes();
    const a = await lockQuestion(payload, 'K'.repeat(400), boxes.box);
    const b = await lockQuestion(payload, 'K'.repeat(400), boxes.box);
    expect(a.slice(342)).not.toBe(b.slice(342));
    const [first, second] = [...boxes.kept.values()];
    expect(first).not.toEqual(second);
    // question b with the key of question a does not open
    expect(await openQuestion(b, async () => first!)).toBeNull();
  });

  it('never throws: a text that is not ours, a box this device cannot open and a damaged text are all null', async () => {
    const boxes = fakeBoxes();
    const locked = await lockQuestion(payload, 'K'.repeat(400), boxes.box);
    expect(await openQuestion('plain text', boxes.open)).toBeNull();
    expect(await openQuestion(locked, async () => null)).toBeNull();
    expect(await openQuestion(locked.slice(0, -6) + 'AAAAAA', boxes.open)).toBeNull();
    expect(await openQuestion(`${'A'.repeat(342)}.${'B'.repeat(60)}`, boxes.open)).toBeNull();
  });

  it('refuses a question without the consent tick', async () => {
    const boxes = fakeBoxes();
    const locked = await lockQuestion({ ...payload, consent: false } as unknown as LeadPayload, 'K'.repeat(400), boxes.box);
    expect(await openQuestion(locked, boxes.open)).toBeNull();
  });
});

describe('what a viewer types', () => {
  it('a question is trimmed and must be 1 to 500 characters', () => {
    expect(cleanQuestion('  hello   world ')).toBe('hello world');
    expect(cleanQuestion('   ')).toBeNull();
    expect(cleanQuestion('x'.repeat(500))).toHaveLength(500);
    expect(cleanQuestion('x'.repeat(501))).toBeNull();
  });
  it('a WhatsApp number keeps its digits and its plus, and refuses what cannot be a number', () => {
    expect(normalPhone('+20 10 1234 5678')).toBe('+201012345678');
    expect(normalPhone('010-1234-5678')).toBe('01012345678');
    for (const bad of ['', 'abc', '12', '+', '12345']) expect(normalPhone(bad), bad).toBeNull();
  });
  it('the reply button opens the chat of that number', () => {
    expect(whatsappChatUrl('+201012345678')).toBe('https://wa.me/201012345678');
    expect(whatsappChatUrl('bad')).toBeNull();
  });
});
