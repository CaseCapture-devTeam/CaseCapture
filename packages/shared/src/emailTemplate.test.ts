import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EMAIL_SETTINGS,
  EMAIL_BODY_MAX,
  emailAudienceSchema,
  emailCampaignCreateSchema,
  emailContentSchema,
  emailSettingsSchema,
  escapeHtml,
  paragraphsOf,
  renderMarketingEmail,
  sendBatchSchema,
  subjectLine,
  type EmailContent,
} from './index.js';

const CONTENT: EmailContent = {
  subjectEn: 'New features',
  subjectAr: 'مميزات جديدة',
  bodyEn: 'Hello Doctor\n\nSee what is new',
  bodyAr: 'مرحبا دكتور\n\nتعرف على الجديد',
  button: { labelEn: 'Open', labelAr: 'افتح', url: 'https://app.example.com/new?a=1&b=2' },
};
const OPTIONS = { unsubscribeUrl: 'https://app.example.com/unsubscribe?token=abc', identityLine: 'CaseCapture, 1 Nile Street, Cairo' };

describe('the restricted email body', () => {
  it('splits paragraphs on blank lines, keeps single line breaks, and drops empty ones', () => {
    expect(paragraphsOf('One\ntwo  \n\n\n\nThree\r\n\r\n   \r\nFour')).toEqual(['One\ntwo', 'Three', 'Four']);
  });

  it('escapes every markup character, in the HTML and nowhere else', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
    const mail = renderMarketingEmail({ ...CONTENT, bodyEn: '<script>alert(1)</script>\n\n<img src=x onerror=alert(2)>', bodyAr: '<b>x</b>' }, OPTIONS);
    expect(mail.html).not.toMatch(/<script|<img|<b>/);
    expect(mail.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(mail.html).toContain('&lt;img src=x onerror=alert(2)&gt;');
    expect(mail.text).toContain('<script>alert(1)</script>'); // the plain-text version is text
  });

  it('accepts only an https address for the button, with a label in both languages', () => {
    const ok = (url: string) => emailContentSchema.safeParse({ ...CONTENT, button: { ...CONTENT.button, url } }).success;
    expect(ok('https://example.com/x')).toBe(true);
    for (const bad of ['http://example.com', 'javascript:alert(1)', 'data:text/html,hi', '//example.com', 'example.com', 'https://u:p@example.com', ' https://example.com', 'https://example.com/' + 'x'.repeat(500)]) {
      expect(ok(bad)).toBe(false);
    }
    expect(emailContentSchema.safeParse({ ...CONTENT, button: { labelEn: 'Open', url: 'https://example.com' } }).success).toBe(false);
    expect(emailContentSchema.safeParse({ ...CONTENT, button: undefined }).success).toBe(true);
  });

  it('refuses raw HTML fields, unknown keys, empty text and text over the limit', () => {
    expect(emailContentSchema.safeParse({ ...CONTENT, html: '<p>x</p>' }).success).toBe(false);
    expect(emailContentSchema.safeParse({ ...CONTENT, subjectEn: '  ' }).success).toBe(false);
    expect(emailContentSchema.safeParse({ ...CONTENT, bodyEn: 'x'.repeat(EMAIL_BODY_MAX + 1) }).success).toBe(false);
    expect(emailContentSchema.safeParse({ ...CONTENT, bodyEn: 'x'.repeat(EMAIL_BODY_MAX) }).success).toBe(true);
    expect(emailCampaignCreateSchema.safeParse({ kind: 'email', name: 'n', segmentId: null, content: CONTENT }).success).toBe(true);
    expect(emailCampaignCreateSchema.safeParse({ kind: 'announcement', name: 'n', segmentId: null, content: CONTENT }).success).toBe(false);
  });
});

describe('the rendered marketing email', () => {
  const mail = renderMarketingEmail(CONTENT, OPTIONS);

  it('has both languages in the subject, English first', () => {
    expect(mail.subject).toBe('New features | مميزات جديدة');
    expect(subjectLine(CONTENT, true)).toBe('[TEST] New features | مميزات جديدة');
    expect(renderMarketingEmail(CONTENT, { ...OPTIONS, test: true }).subject.startsWith('[TEST] ')).toBe(true);
  });

  it('shows English, then an Arabic block that reads right to left, with the button in each', () => {
    expect(mail.html.indexOf('lang="en"')).toBeLessThan(mail.html.indexOf('lang="ar"'));
    expect(mail.html).toContain('<div dir="rtl" lang="ar">');
    expect(mail.html).toContain('>Open</a>');
    expect(mail.html).toContain('>افتح</a>');
    expect(mail.html).toContain('href="https://app.example.com/new?a=1&amp;b=2"');
  });

  it('carries the unsubscribe footer in both languages, and the sender line, in the HTML and the plain text', () => {
    expect(mail.html).toContain('href="https://app.example.com/unsubscribe?token=abc"');
    expect(mail.html).toContain('>Unsubscribe</a>');
    expect(mail.html).toContain('>إلغاء الاشتراك</a>');
    expect(mail.html).toContain('CaseCapture, 1 Nile Street, Cairo');
    expect(mail.text).toContain('Unsubscribe: https://app.example.com/unsubscribe?token=abc');
    expect(mail.text).toContain('إلغاء الاشتراك: https://app.example.com/unsubscribe?token=abc');
    expect(mail.text).toContain('CaseCapture, 1 Nile Street, Cairo');
    expect(renderMarketingEmail(CONTENT, { ...OPTIONS, identityLine: '' }).html).not.toContain('CaseCapture, 1 Nile');
  });

  it('is safe in dark mode and on a phone: inline styles, a dark colour scheme block, a narrow card', () => {
    expect(mail.html).toContain('name="color-scheme" content="light dark"');
    expect(mail.html).toContain('prefers-color-scheme: dark');
    expect(mail.html).toContain('max-width:560px');
    expect(mail.html).toContain('name="viewport"');
  });

  it('marks a test clearly, in the page and the plain text', () => {
    const test = renderMarketingEmail(CONTENT, { ...OPTIONS, test: true });
    expect(test.html).toContain('This is a TEST');
    expect(test.text.startsWith('This is a TEST')).toBe(true);
    expect(mail.html).not.toContain('This is a TEST');
  });

  it('has no button when the owner added none', () => {
    const plain = renderMarketingEmail({ ...CONTENT, button: undefined }, OPTIONS);
    expect(plain.html).not.toContain('class="btn" style="display:inline-block');
    expect(plain.text).not.toContain('Open:');
  });
});

describe('email settings', () => {
  it('start switched off, with a batch of 20 and a daily ceiling of 90', () => {
    expect(DEFAULT_EMAIL_SETTINGS).toEqual({ emailEnabled: false, emailBatchSize: 20, emailDailyCeiling: 90, emailPostalLine: '', emailReplyTo: '' });
    expect(emailSettingsSchema.safeParse(DEFAULT_EMAIL_SETTINGS).success).toBe(true);
  });

  it('are validated', () => {
    const bad = (patch: Record<string, unknown>) => emailSettingsSchema.safeParse({ ...DEFAULT_EMAIL_SETTINGS, ...patch }).success;
    expect(bad({ emailBatchSize: 0 })).toBe(false);
    expect(bad({ emailBatchSize: 31 })).toBe(false);
    expect(bad({ emailBatchSize: 30 })).toBe(true);
    expect(bad({ emailDailyCeiling: 0 })).toBe(false);
    expect(bad({ emailReplyTo: 'a b@c.d' })).toBe(false);
    expect(bad({ emailReplyTo: 'hello@example.com' })).toBe(true);
    expect(bad({ emailPostalLine: 'x'.repeat(301) })).toBe(false);
    expect(bad({ extra: 1 })).toBe(false);
  });

  it('the other request shapes are strict', () => {
    expect(sendBatchSchema.safeParse({}).success).toBe(true);
    expect(sendBatchSchema.safeParse({ retryFailed: true }).success).toBe(true);
    expect(sendBatchSchema.safeParse({ retryFailed: 'x' }).success).toBe(false);
    expect(emailAudienceSchema.safeParse({ segmentId: null }).success).toBe(true);
    expect(emailAudienceSchema.safeParse({ segmentId: 'nope' }).success).toBe(false);
  });
});
