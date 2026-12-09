import { beforeAll, describe, expect, it, vi } from 'vitest';
import { PATIENT_ANSWER_BOX_RE, PATIENT_NOTE_MAX, TEAM_BOX_CHARS, postPatientAnswerBodySchema, type PatientAnswer } from '@casecapture/shared';
import { toBase64Url } from '@/features/share/crypto';
import { openSealedBytes } from '@/features/team/device';
import { openAnswer, sealAnswer } from './answerBox';

/**
 * The locked answer: made on the patient's phone for the dentist's ACCOUNT key, opened only by a device that holds that key. The account lock is replaced by a real RSA key pair made here; everything else
 * (the AES key, the box, the sealing) is the real code.
 */
let publicKey = '';
let privateKey: CryptoKey;
let otherPrivate: CryptoKey;
/** The private key the account lock "holds" right now. */
let held: CryptoKey;

vi.mock('@/features/team/accountBox', () => ({
  openBoxBytes: async (box: string) => (await openSealedBytes(held, box)) ?? null,
}));

beforeAll(async () => {
  const make = () => crypto.subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['encrypt', 'decrypt']);
  const pair = await make();
  privateKey = pair.privateKey;
  held = privateKey;
  publicKey = toBase64Url(new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey)));
  otherPrivate = (await make()).privateKey;
});

const answer = (over: Partial<PatientAnswer> = {}): PatientAnswer => ({ kind: 'feel', value: 'pain', ref: 'd1', at: 1_792_000_000_000, ...over });

describe('a locked answer', () => {
  it('opens on the dentist\'s device and says exactly what the patient tapped', async () => {
    const box = await sealAnswer(publicKey, answer());
    expect(await openAnswer(box)).toEqual(answer());
  });

  it('carries a long private note with a low rating (more than a plain RSA box could hold)', async () => {
    const note = 'ن'.repeat(PATIENT_NOTE_MAX);
    const box = await sealAnswer(publicKey, { kind: 'rating', value: '2', ref: '1792000000000', note, at: 5 });
    expect((await openAnswer(box))?.note).toBe(note);
  });

  it('carries the patient own tick (the doctor may show my words) INSIDE the lock with the note, and nowhere else', async () => {
    const box = await sealAnswer(publicKey, { kind: 'rating', value: '5', ref: 'v2', note: 'Gentle and kind', share: true, at: 5 });
    expect(await openAnswer(box)).toEqual({ kind: 'rating', value: '5', ref: 'v2', note: 'Gentle and kind', share: true, at: 5 });
    for (const piece of box.split('.')) {
      const decoded = Buffer.from(piece.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('latin1');
      for (const needle of ['share', 'true', 'Gentle']) expect(box.includes(needle) || decoded.includes(needle), needle).toBe(false);
    }
    // the tick is only ever `true`, only with a note on a rating: any other shape cannot be sealed
    await expect(sealAnswer(publicKey, { kind: 'rating', value: '5', ref: 'v2', share: true, at: 5 })).rejects.toThrow();
    await expect(sealAnswer(publicKey, { kind: 'feel', value: 'pain', ref: 'd1', note: 'x', share: true, at: 5 } as never)).rejects.toThrow();
    await expect(sealAnswer(publicKey, { kind: 'rating', value: '5', note: 'x', share: false as never, at: 5 })).rejects.toThrow();
  });

  it('is ciphertext only: nothing the patient said, no date and no word of the answer is readable in what is sent', async () => {
    const secret = 'The nurse was rude about my mother, Fatima Hassan';
    const box = await sealAnswer(publicKey, { kind: 'rating', value: '1', ref: '2026-11-17', note: secret, at: 1_792_000_000_000 });
    for (const piece of box.split('.')) {
      const decoded = Buffer.from(piece.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('latin1');
      for (const needle of [secret, 'Fatima', 'rating', 'note', '2026-11-17', '1792000000000', 'feel', 'pain']) {
        expect(box.includes(needle), needle).toBe(false);
        expect(decoded.includes(needle), needle).toBe(false);
      }
    }
    // the same answer locked twice looks different (a fresh key and a fresh iv every time)
    expect(await sealAnswer(publicKey, answer())).not.toBe(await sealAnswer(publicKey, answer()));
  });

  it('has the exact shape the server checks (an account box of 342 characters, a dot, the sealed text) and fits the body schema', async () => {
    const box = await sealAnswer(publicKey, answer({ kind: 'feel', value: 'call' }));
    expect(PATIENT_ANSWER_BOX_RE.test(box)).toBe(true);
    expect(box.indexOf('.')).toBe(TEAM_BOX_CHARS);
    expect(postPatientAnswerBodySchema.safeParse({ box, urgent: true }).success).toBe(true);
    const longest = await sealAnswer(publicKey, { kind: 'rating', value: '1', ref: '1792000000000', note: 'ن'.repeat(PATIENT_NOTE_MAX), at: 1_792_000_000_000 });
    expect(PATIENT_ANSWER_BOX_RE.test(longest)).toBe(true);
  });

  it('cannot be opened by a device with another lock, and a damaged or odd answer is just "no"', async () => {
    const box = await sealAnswer(publicKey, answer());
    held = otherPrivate;
    expect(await openAnswer(box)).toBeNull();
    held = privateKey;
    expect(await openAnswer(box)).not.toBeNull();
  });

  it('refuses to lock something that is not an answer, or with a key that is not a key', async () => {
    await expect(sealAnswer(publicKey, { kind: 'confirm', value: 'maybe', at: 1 } as unknown as PatientAnswer)).rejects.toThrow();
    await expect(sealAnswer(publicKey, answer({ kind: 'feel', value: 'pain', note: 'x' }))).rejects.toThrow();
    await expect(sealAnswer('not-a-key', answer())).rejects.toThrow();
  });
});

describe('opening an answer that is not ours', () => {
  it('never throws and answers null for anything but a locked answer', async () => {
    for (const bad of ['', 'abc', 'a.b', `${'A'.repeat(TEAM_BOX_CHARS)}.`, `${'A'.repeat(TEAM_BOX_CHARS)}.${'B'.repeat(40)}`, 5 as unknown as string]) expect(await openAnswer(bad)).toBeNull();
  });
});
