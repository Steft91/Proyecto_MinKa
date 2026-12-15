type Message = { to: string; subject: string; text: string };

class GmailFailure extends Error {
  constructor(readonly code: string) { super(code); }
}

export function gmailErrorCode(error: unknown): string {
  return error instanceof GmailFailure ? error.code : "GMAIL_DELIVERY_ERROR";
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
  const body = Buffer.from(text.replace(/\r?\n/g, "\r\n")).toString("base64").match(/.{1,76}/g)?.join("\r\n") ?? "";
  return Buffer.from([
    `From: ${sender}`, `To: ${to}`, `Subject: ${header}`, "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", body,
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
