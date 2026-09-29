export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** Prints emails to the server console. Used in development and as a safe default. */
export class ConsoleMailer implements Mailer {
  async send(message: MailMessage): Promise<void> {
    console.log('--- Email ---');
    console.log(`To: ${message.to}`);
    console.log(`Subject: ${message.subject}`);
    console.log(message.text);
    console.log('-------------');
  }
}

/** Sends real email via the Resend API. */
export class ResendMailer implements Mailer {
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
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Resend send failed (${res.status}): ${body}`);
    }
  }
}

/** Captures sent emails in memory instead of sending them. Used in tests. */
export class CapturingMailer implements Mailer {
  readonly sent: MailMessage[] = [];

  async send(message: MailMessage): Promise<void> {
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
