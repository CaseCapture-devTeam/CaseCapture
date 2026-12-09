// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { SendBatchResponse } from '@casecapture/shared';
import { EMAIL_CONTENT, emailCampaign } from './messaging/testFixtures';
import {
  MAX_IDLE_ROUNDS,
  buildEmailBody,
  buildEmailSettings,
  emailContentOfForm,
  emailFormFromCampaign,
  emptyEmailForm,
  previewEmail,
  progressPercent,
  runSendLoop,
  settingsFormChanged,
  settingsFormOf,
  type EmailForm,
} from './emailLogic';

const filled = (over: Partial<EmailForm> = {}): EmailForm => ({
  name: 'Spring tips',
  segmentId: null,
  subjectEn: 'New features',
  subjectAr: 'مميزات جديدة',
  bodyEn: 'Hello\n\nSee what is new',
  bodyAr: 'مرحبا\n\nتعرف على الجديد',
  buttonOn: false,
  labelEn: '',
  labelAr: '',
  url: '',
  ...over,
});

describe('the email form', () => {
  it('starts empty, with no button, for everyone', () => {
    expect(emptyEmailForm()).toMatchObject({ segmentId: null, buttonOn: false, subjectEn: '', url: '' });
  });

  it('round-trips a saved campaign, with and without a button', () => {
    expect(emailFormFromCampaign(emailCampaign())).toMatchObject({ name: 'Spring tips', subjectEn: 'New features', buttonOn: true, labelEn: 'Open', labelAr: 'افتح', url: 'https://app.example.com/new' });
    const plain = emailCampaign({ content: { ...EMAIL_CONTENT, button: undefined } });
    expect(emailFormFromCampaign(plain).buttonOn).toBe(false);
    expect(emailContentOfForm(emailFormFromCampaign(plain))).not.toHaveProperty('button');
  });

  it('builds the request body in the server\'s shape, trimmed, and leaves the button out unless it is on', () => {
    const ok = buildEmailBody(filled({ subjectEn: '  Hi  ', buttonOn: true, labelEn: 'Open', labelAr: 'افتح', url: ' https://example.com/x ' }));
    expect(ok).toEqual({
      ok: true,
      body: { kind: 'email', name: 'Spring tips', segmentId: null, content: { subjectEn: 'Hi', subjectAr: 'مميزات جديدة', bodyEn: 'Hello\n\nSee what is new', bodyAr: 'مرحبا\n\nتعرف على الجديد', button: { labelEn: 'Open', labelAr: 'افتح', url: 'https://example.com/x' } } },
    });
    const noButton = buildEmailBody(filled({ labelEn: 'ignored', url: 'ignored' }));
    expect(noButton.ok && 'button' in noButton.body.content).toBe(false);
  });

  it('reports each problem under the server\'s own path and code', () => {
    const bad = buildEmailBody(filled({ name: '', subjectEn: '', bodyAr: '', buttonOn: true, labelEn: '', labelAr: 'x', url: 'http://insecure.example.com' }));
    expect(bad).toMatchObject({ ok: false });
    if (!bad.ok) {
      expect(bad.errors).toMatchObject({
        name: 'name_invalid',
        'content.subjectEn': 'subject_invalid',
        'content.bodyAr': 'body_invalid',
        'content.button.labelEn': 'label_invalid',
        'content.button.url': 'url_invalid',
      });
    }
    for (const url of ['javascript:alert(1)', '//example.com', 'example.com']) {
      const r = buildEmailBody(filled({ buttonOn: true, labelEn: 'a', labelAr: 'b', url }));
      expect(r.ok).toBe(false);
    }
  });
});

describe('the preview', () => {
  it('is the real email: both languages, the unsubscribe link and the sender line', () => {
    const p = previewEmail(filled(), 'CaseCapture, 1 Nile Street', { subject: 'S', body: 'B' });
    expect(p.subject).toBe('New features | مميزات جديدة');
    expect(p.html).toContain('dir="rtl"');
    expect(p.html).toContain('>Unsubscribe</a>');
    expect(p.html).toContain('>إلغاء الاشتراك</a>');
    expect(p.html).toContain('CaseCapture, 1 Nile Street');
  });

  it('shows what is typed as text: markup is escaped', () => {
    const p = previewEmail(filled({ bodyEn: '<script>alert(1)</script>' }), '', { subject: 'S', body: 'B' });
    expect(p.html).not.toContain('<script>');
    expect(p.html).toContain('&lt;script&gt;');
  });

  it('shows placeholders for empty text and never breaks on a half-typed button', () => {
    const p = previewEmail(filled({ subjectEn: '', bodyEn: '', buttonOn: true, labelEn: '', labelAr: '', url: 'htt' }), '', { subject: 'Your subject', body: 'Your message' });
    expect(p.subject).toContain('Your subject');
    expect(p.html).toContain('Your message');
    expect(p.html).not.toContain('class="btn" style="display:inline-block');
    const withButton = previewEmail(filled({ buttonOn: true, labelEn: '', labelAr: '', url: 'https://example.com' }), '', { subject: 'S', body: 'B' });
    expect(withButton.html).toContain('>Button</a>');
  });
});

describe('the email settings form', () => {
  const settings = { emailEnabled: false, emailBatchSize: 20, emailDailyCeiling: 90, emailPostalLine: '', emailReplyTo: '' };

  it('turns the stored settings into text fields and tells when something changed', () => {
    const form = settingsFormOf(settings);
    expect(form).toEqual({ emailEnabled: false, emailBatchSize: '20', emailDailyCeiling: '90', emailPostalLine: '', emailReplyTo: '' });
    expect(settingsFormChanged(form, settings)).toBe(false);
    expect(settingsFormChanged({ ...form, emailBatchSize: '10' }, settings)).toBe(true);
  });

  it('builds the body, or names the fields that are wrong', () => {
    expect(buildEmailSettings({ emailEnabled: true, emailBatchSize: '5', emailDailyCeiling: '90', emailPostalLine: ' My clinic ', emailReplyTo: 'hi@example.com' })).toEqual({
      ok: true,
      body: { emailEnabled: true, emailBatchSize: 5, emailDailyCeiling: 90, emailPostalLine: 'My clinic', emailReplyTo: 'hi@example.com' },
    });
    const bad = buildEmailSettings({ emailEnabled: false, emailBatchSize: '', emailDailyCeiling: '0', emailPostalLine: 'x'.repeat(301), emailReplyTo: 'nope' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors).toEqual({ emailBatchSize: 'batch_invalid', emailDailyCeiling: 'ceiling_invalid', emailPostalLine: 'postal_invalid', emailReplyTo: 'reply_invalid' });
    expect(buildEmailSettings({ emailEnabled: false, emailBatchSize: '31', emailDailyCeiling: '90', emailPostalLine: '', emailReplyTo: '' }).ok).toBe(false);
  });
});

describe('the send loop', () => {
  const answer = (over: Partial<SendBatchResponse> = {}): SendBatchResponse => ({ sent: 2, failed: 0, remaining: 0, retryable: 0, stoppedBy: null, sentLast24h: 2, ...over });
  const sequence = (...answers: SendBatchResponse[]) => {
    const send = vi.fn<() => Promise<SendBatchResponse>>();
    for (const a of answers) send.mockResolvedValueOnce(a);
    return send;
  };

  it('keeps asking until nothing is waiting, and totals what was sent', async () => {
    const send = sequence(answer({ remaining: 4 }), answer({ remaining: 2 }), answer({ sent: 1, failed: 1, remaining: 0 }));
    const progress = vi.fn();
    const result = await runSendLoop({ send, shouldStop: () => false, onProgress: progress });
    expect(send).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ reason: 'done', sent: 5, failed: 1, remaining: 0 });
    expect(progress.mock.calls.map((c) => c[0])).toEqual([
      { sent: 2, failed: 0 },
      { sent: 4, failed: 0 },
      { sent: 5, failed: 1 },
    ]);
  });

  it('stops before the next request when the person pauses, and says how many are still waiting', async () => {
    let stop = false;
    const send = vi.fn<() => Promise<SendBatchResponse>>().mockImplementation(async () => {
      stop = true; // "Pause" pressed while this request is out: it finishes, the next one is not made
      return answer({ remaining: 7 });
    });
    const result = await runSendLoop({ send, shouldStop: () => stop });
    expect(send).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ reason: 'paused', sent: 2, remaining: 7 });
  });

  it('can be paused before anything is sent', async () => {
    const send = sequence();
    expect(await runSendLoop({ send, shouldStop: () => true })).toMatchObject({ reason: 'paused', sent: 0, remaining: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it('stops when the daily limit is used up or the mail service refuses a whole group', async () => {
    expect((await runSendLoop({ send: sequence(answer({ remaining: 5, stoppedBy: 'daily_ceiling' })), shouldStop: () => false })).reason).toBe('daily_ceiling');
    expect((await runSendLoop({ send: sequence(answer({ sent: 0, failed: 2, remaining: 5, stoppedBy: 'all_failed' })), shouldStop: () => false })).reason).toBe('all_failed');
  });

  it('keeps going when a request only ran out of time, but gives up after several answers that moved nothing', async () => {
    const slow = answer({ sent: 0, failed: 0, remaining: 3, stoppedBy: 'time_budget' });
    const ok = await runSendLoop({ send: sequence(slow, slow, answer({ remaining: 0 })), shouldStop: () => false });
    expect(ok.reason).toBe('done');
    const idle = vi.fn<() => Promise<SendBatchResponse>>().mockResolvedValue(slow);
    const stuck = await runSendLoop({ send: idle, shouldStop: () => false });
    expect(stuck.reason).toBe('stalled');
    expect(idle).toHaveBeenCalledTimes(MAX_IDLE_ROUNDS);
  });

  it('passes a server error on to the caller', async () => {
    const send = vi.fn<() => Promise<SendBatchResponse>>().mockRejectedValue(new Error('boom'));
    await expect(runSendLoop({ send, shouldStop: () => false })).rejects.toThrow('boom');
  });
});

describe('progress', () => {
  it('is what is done out of what is done plus what waits', () => {
    expect(progressPercent(0, 10)).toBe(0);
    expect(progressPercent(5, 5)).toBe(50);
    expect(progressPercent(10, 0)).toBe(100);
    expect(progressPercent(0, 0)).toBe(100);
    expect(progressPercent(1, 2)).toBe(33);
  });
});
