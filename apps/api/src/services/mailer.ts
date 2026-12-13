export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Extra email headers (marketing email carries List-Unsubscribe and List-Unsubscribe-Post). Account emails carry none. */
  headers?: Record<string, string>;
  /** Where a reply goes. */
  replyTo?: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
  /**
   * True when messages really leave the server (a mail service key is set up). False for the console mailer, which only writes the email
   * to the server log: the owner's "send me a test" says so instead of pretending.
   */
  readonly real?: boolean;
}

/** Prints emails to the server console. Used in development and as a safe default. */
export class ConsoleMailer implements Mailer {
  readonly real = false;

  async send(message: MailMessage): Promise<void> {
    console.log('--- Email ---');
    console.log(`To: ${message.to}`);
    console.log(`Subject: ${message.subject}`);
    for (const [name, value] of Object.entries(message.headers ?? {})) console.log(`${name}: ${value}`);
    console.log(message.text);
    console.log('-------------');
  }
}

/** Sends real email via the Resend API. */
export class ResendMailer implements Mailer {
  readonly real = true;

  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}

  async send(message: MailMessage): Promise<void> {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        ...(message.headers && Object.keys(message.headers).length > 0 ? { headers: message.headers } : {}),
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Resend send failed (${res.status}): ${body}`);
    }
  }
}

/** Captures sent emails in memory instead of sending them. Used in tests (stands in for a real mail service unless `real` is false). */
export class CapturingMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  /** Tests set this to make some sends fail (for example "to this address"). */
  failWhen: ((message: MailMessage) => boolean) | null = null;
  real = true;

  async send(message: MailMessage): Promise<void> {
    await Promise.resolve();
    if (this.failWhen?.(message)) throw new Error(`Resend send failed (422): ${message.to} refused`);
    this.sent.push(message);
  }

  lastTo(to: string): MailMessage | undefined {
    return [...this.sent].reverse().find((m) => m.to === to);
  }
}

/** Simple English + Arabic side-by-side template for links (reset, verify, etc). */
export function linkEmail(opts: { subject: string; introEn: string; introAr: string; url: string; ctaEn: string; ctaAr: string }): {
  subject: string;
  text: string;
  html: string;
} {
  const text = `${opts.introEn}\n${opts.url}\n\n${opts.introAr}\n${opts.url}`;
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto;">
      <p style="direction: ltr; text-align: left;">${opts.introEn}</p>
      <p style="text-align: center;">
        <a href="${opts.url}" style="display:inline-block;padding:10px 20px;background:#0B3C7D;color:#fff;text-decoration:none;border-radius:6px;">${opts.ctaEn}</a>
      </p>
      <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;" />
      <p style="direction: rtl; text-align: right;">${opts.introAr}</p>
      <p style="text-align: center;">
        <a href="${opts.url}" style="display:inline-block;padding:10px 20px;background:#0B3C7D;color:#fff;text-decoration:none;border-radius:6px;">${opts.ctaAr}</a>
      </p>
      <p style="color:#6b7280;font-size:12px;text-align:center;">${opts.url}</p>
    </div>
  `;
  return { subject: opts.subject, text, html };
}
