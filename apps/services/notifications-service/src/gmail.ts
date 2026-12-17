import { randomUUID } from "node:crypto";

type Message = { to: string; subject: string; text: string };

class GmailFailure extends Error {
  constructor(readonly code: string) { super(code); }
}

export function gmailErrorCode(error: unknown): string {
  return error instanceof GmailFailure ? error.code : "GMAIL_DELIVERY_ERROR";
}

function wrapBase64(value: string): string {
  return value.match(/.{1,76}/g)?.join("\r\n") ?? "";
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] ?? character);
}

function brandedHtml({ subject, text }: Pick<Message, "subject" | "text">): string {
  const paragraphs = text.split(/\r?\n\s*\r?\n/).map((paragraph) =>
    `<p style="margin:0 0 16px;color:#43564f;font-size:16px;line-height:1.65;">${escapeHtml(paragraph).replace(/\r?\n/g, "<br>")}</p>`,
  ).join("");
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f1f5f1;font-family:Arial,Helvetica,sans-serif;color:#193b32;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">Notificación de MinKa: ${escapeHtml(subject)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f1f5f1;padding:32px 12px;">
    <tr><td align="center">
      <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #dce6de;border-radius:16px;overflow:hidden;">
        <tr><td style="padding:24px 32px;background:#1f604d;color:#ffffff;">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>
            <td style="width:42px;height:42px;border-radius:10px;background:#ffffff;color:#1f604d;font-size:28px;font-weight:bold;text-align:center;vertical-align:middle;">m</td>
            <td style="padding-left:12px;color:#ffffff;font-size:24px;font-weight:bold;letter-spacing:-.5px;">MinKa</td>
          </tr></table>
          <p style="margin:10px 0 0;color:#e1f1e7;font-size:13px;letter-spacing:.3px;">COMUNIDAD EN ACCIÓN</p>
        </td></tr>
        <tr><td style="padding:32px;">
          <p style="margin:0 0 8px;color:#39745f;font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;">Aviso de MinKa</p>
          <h1 style="margin:0 0 22px;color:#193b32;font-size:25px;line-height:1.3;">${escapeHtml(subject)}</h1>
          ${paragraphs}
        </td></tr>
        <tr><td style="padding:20px 32px;background:#f7faf7;border-top:1px solid #e4ebe5;">
          <p style="margin:0 0 6px;color:#39594d;font-size:13px;font-weight:bold;">MinKa · La Mena 2</p>
          <p style="margin:0;color:#65776f;font-size:12px;line-height:1.55;">Este correo automático te informa sobre una cuenta o actividad de MinKa. Puedes consultar tus avisos al iniciar sesión en la plataforma. Por favor, no respondas a este mensaje.</p>
        </td></tr>
      </table>
      <p style="margin:16px 0 0;color:#718078;font-size:11px;">MinKa · Comunidad en acción</p>
    </td></tr>
  </table>
</body></html>`;
}

export function encodeMessage(sender: string, { to, subject, text }: Message): string {
  const mailbox = /^[^\s<>@,;]+@[^\s<>@,;]+$/;
  if (!mailbox.test(sender) || !mailbox.test(to)) throw new GmailFailure("GMAIL_INVALID_ADDRESS");
  const words: string[] = [];
  let chunk = "";
  for (const char of subject.replace(/[\r\n]+/g, " ")) {
    if (Buffer.byteLength(chunk + char) > 42) {
      words.push(chunk);
      chunk = "";
    }
    chunk += char;
  }
  if (chunk) words.push(chunk);
  const header = words.map((word) => `=?UTF-8?B?${Buffer.from(word).toString("base64")}?=`).join("\r\n ");
  const boundary = `=_minka_${randomUUID().replaceAll("-", "")}`;
  const plainBody = wrapBase64(Buffer.from(text.replace(/\r?\n/g, "\r\n")).toString("base64"));
  const htmlBody = wrapBase64(Buffer.from(brandedHtml({ subject, text }), "utf8").toString("base64"));
  return Buffer.from([
    `From: MinKa <${sender}>`,
    `To: ${to}`, `Subject: ${header}`, "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`, "",
    `--${boundary}`, 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", plainBody,
    `--${boundary}`, 'Content-Type: text/html; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", htmlBody,
    `--${boundary}--`, "",
  ].join("\r\n")).toString("base64url");
}

export class GmailSender {
  private cached?: { token: string; expiresAt: number };
  private refreshing?: Promise<string>;

  private credentials() {
    const client_id = process.env.GMAIL_CLIENT_ID?.trim();
    const client_secret = process.env.GMAIL_CLIENT_SECRET?.trim();
    const refresh_token = process.env.GMAIL_REFRESH_TOKEN?.trim();
    return client_id && client_secret && refresh_token ? { client_id, client_secret, refresh_token } : undefined;
  }

  configured(): boolean {
    return Boolean(process.env.GMAIL_SENDER_EMAIL?.trim() && (this.credentials() || process.env.GMAIL_ACCESS_TOKEN?.trim()));
  }

  private token(): Promise<string> {
    const credentials = this.credentials();
    if (!credentials) {
      const token = process.env.GMAIL_ACCESS_TOKEN?.trim();
      if (!token) throw new GmailFailure("GMAIL_OAUTH_NOT_CONFIGURED");
      return Promise.resolve(token);
    }
    if (this.cached && this.cached.expiresAt > Date.now()) return Promise.resolve(this.cached.token);
    this.refreshing ??= this.refresh(credentials).finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }

  private async refresh(credentials: { client_id: string; client_secret: string; refresh_token: string }) {
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
      body: new URLSearchParams({ ...credentials, grant_type: "refresh_token" }),
    }).catch(() => { throw new GmailFailure("GMAIL_OAUTH_UNAVAILABLE"); });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new GmailFailure(`GMAIL_OAUTH_HTTP_${response.status}`);
    }
    const data = await response.json().catch(() => null) as { access_token?: string; expires_in?: number } | null;
    if (typeof data?.access_token !== "string" || !data.access_token || typeof data.expires_in !== "number" ||
        !Number.isFinite(data.expires_in) || data.expires_in <= 0) throw new GmailFailure("GMAIL_OAUTH_INVALID_RESPONSE");
    this.cached = { token: data.access_token, expiresAt: Date.now() + Math.max(0, data.expires_in - 60) * 1000 };
    return this.cached.token;
  }

  async send(message: Message): Promise<void> {
    const raw = encodeMessage(process.env.GMAIL_SENDER_EMAIL?.trim() ?? "", message);
    const token = await this.token();
    let status = await this.sendRaw(raw, token);
    if (status === 401 && this.credentials()) {
      if (this.cached?.token === token) this.cached = undefined;
      status = await this.sendRaw(raw, await this.token());
    }
    if (status < 200 || status >= 300) throw new GmailFailure(`GMAIL_SEND_HTTP_${status}`);
  }

  private async sendRaw(raw: string, token: string) {
    const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(7000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
    }).catch(() => { throw new GmailFailure("GMAIL_SEND_UNAVAILABLE"); });
    await response.body?.cancel().catch(() => undefined);
    return response.status;
  }
}
