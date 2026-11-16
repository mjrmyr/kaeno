import { ImapFlow, type FetchMessageObject, type SearchObject } from "imapflow";
import { simpleParser, type AddressObject } from "mailparser";

export interface MailServer {
  host: string;
  port: number;
  secure: boolean;
}

export const ICLOUD_IMAP: MailServer = {
  host: "imap.mail.me.com",
  port: 993,
  secure: true,
};

const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
const BODY_PAGE_CHARS = 20_000;

export interface MailQuery {
  mailbox: string;
  from?: string;
  to?: string;
  subject?: string;
  text?: string;
  since?: string;
  before?: string;
  unread?: boolean;
  beforeUid?: number;
  limit: number;
}

export interface MessageSummary {
  mailbox: string;
  uid: number;
  date: string | null;
  from: string[];
  to: string[];
  cc: string[];
  subject: string;
  messageId: string | null;
  inReplyTo: string | null;
  read: boolean;
  answered: boolean;
  flagged: boolean;
}

export interface MailboxInfo {
  mailbox: string;
  specialUse: string | null;
  messages: number | null;
  unread: number | null;
}

export interface SearchResult {
  mailbox: string;
  total: number;
  messages: MessageSummary[];
  nextBeforeUid?: number;
}

export interface ThreadResult {
  searched: string[];
  messages: MessageSummary[];
}

export interface MessageContent {
  mailbox: string;
  uid: number;
  date: string | null;
  from: string[];
  to: string[];
  cc: string[];
  subject: string;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  read: boolean;
  truncated: boolean;
  attachments: { filename: string | null; contentType: string; size: number }[];
  totalChars: number;
  text: string;
  nextOffset?: number;
}

function addresses(
  list: { name?: string; address?: string }[] | undefined,
): string[] {
  return (list ?? []).map(({ name, address }) =>
    name ? `${name} <${address ?? ""}>` : (address ?? ""),
  );
}

function summary(mailbox: string, message: FetchMessageObject): MessageSummary {
  const envelope = message.envelope ?? {};
  const flags = message.flags ?? new Set<string>();
  const date = envelope.date ?? message.internalDate;
  return {
    mailbox,
    uid: message.uid,
    date: date ? new Date(date).toISOString() : null,
    from: addresses(envelope.from),
    to: addresses(envelope.to),
    cc: addresses(envelope.cc),
    subject: envelope.subject ?? "",
    messageId: envelope.messageId ?? null,
    inReplyTo: envelope.inReplyTo ?? null,
    read: flags.has("\\Seen"),
    answered: flags.has("\\Answered"),
    flagged: flags.has("\\Flagged"),
  };
}

function parsedAddresses(value: AddressObject | AddressObject[] | undefined) {
  const entries = Array.isArray(value) ? value : [value];
  return entries.flatMap((entry) => (entry ? addresses(entry.value) : []));
}

export class MailClient {
  private readonly credentials: { user: string; pass: string };
  private readonly server: MailServer;

  constructor(
    credentials: { user: string; pass: string },
    server: MailServer = ICLOUD_IMAP,
  ) {
    this.credentials = credentials;
    this.server = server;
  }

  private async session<T>(
    signal: AbortSignal | undefined,
    use: (client: ImapFlow) => Promise<T>,
  ): Promise<T> {
    const client = new ImapFlow({
      host: this.server.host,
      port: this.server.port,
      secure: this.server.secure,
      ...(this.server.secure
        ? { tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" as const } }
        : { doSTARTTLS: false }),
      auth: this.credentials,
      logger: false,
      disableAutoIdle: true,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      maxLiteralSize: MAX_MESSAGE_BYTES,
    });
    client.on("error", () => {});
    function abort(): void {
      client.close();
    }
    signal?.addEventListener("abort", abort, { once: true });
    try {
      await client.connect();
      return await use(client);
    } finally {
      signal?.removeEventListener("abort", abort);
      await client.logout().catch(() => client.close());
    }
  }

  private async examine(client: ImapFlow, mailbox: string): Promise<void> {
    const opened = await client.mailboxOpen(mailbox, { readOnly: true });
    if (!opened.readOnly) {
      throw new Error(`Mailbox ${mailbox} did not open read-only`);
    }
  }

  async mailboxes(signal?: AbortSignal): Promise<MailboxInfo[]> {
    return this.session(signal, async (client) =>
      (
        await client.list({ statusQuery: { messages: true, unseen: true } })
      ).map((mailbox) => ({
        mailbox: mailbox.path,
        specialUse: mailbox.specialUse ?? null,
        messages: mailbox.status?.messages ?? null,
        unread: mailbox.status?.unseen ?? null,
      })),
    );
  }

  async search(query: MailQuery, signal?: AbortSignal): Promise<SearchResult> {
    return this.session(signal, async (client) => {
      await this.examine(client, query.mailbox);
      const criteria: SearchObject = {
        ...(query.from ? { from: query.from } : {}),
        ...(query.to ? { to: query.to } : {}),
        ...(query.subject ? { subject: query.subject } : {}),
        ...(query.text ? { text: query.text } : {}),
        ...(query.since ? { since: new Date(query.since) } : {}),
        ...(query.before ? { before: new Date(query.before) } : {}),
        ...(query.unread ? { seen: false } : {}),
      };
      const found = await client.search(
        Object.keys(criteria).length ? criteria : { all: true },
        { uid: true },
      );
      const uids = (found || [])
        .filter((uid) => query.beforeUid === undefined || uid < query.beforeUid)
        .sort((left, right) => right - left);
      const page = uids.slice(0, query.limit);
      const messages = page.length
        ? await client.fetchAll(
            page.join(","),
            { uid: true, envelope: true, flags: true, internalDate: true },
            { uid: true },
          )
        : [];
      return {
        mailbox: query.mailbox,
        total: uids.length,
        messages: messages
          .map((message) => summary(query.mailbox, message))
          .sort((left, right) => right.uid - left.uid),
        ...(uids.length > page.length
          ? { nextBeforeUid: page[page.length - 1] }
          : {}),
      };
    });
  }

  async thread(messageId: string, signal?: AbortSignal): Promise<ThreadResult> {
    return this.session(signal, async (client) => {
      const boxes = await client.list();
      const scopes = [
        "INBOX",
        ...boxes
          .filter((box) => box.specialUse === "\\Sent")
          .map((box) => box.path),
      ];
      const messages: MessageSummary[] = [];
      for (const mailbox of scopes) {
        await this.examine(client, mailbox);
        const found = await client.search(
          {
            or: [
              { header: { "message-id": messageId } },
              { header: { "in-reply-to": messageId } },
              { header: { references: messageId } },
            ],
          },
          { uid: true },
        );
        if (found && found.length) {
          for (const message of await client.fetchAll(
            found.slice(-50).join(","),
            { uid: true, envelope: true, flags: true, internalDate: true },
            { uid: true },
          )) {
            messages.push(summary(mailbox, message));
          }
        }
      }
      return {
        searched: scopes,
        messages: messages.sort((left, right) =>
          (left.date ?? "").localeCompare(right.date ?? ""),
        ),
      };
    });
  }

  async read(
    mailbox: string,
    uid: number,
    offset: number,
    signal?: AbortSignal,
  ): Promise<MessageContent> {
    return this.session(signal, async (client) => {
      await this.examine(client, mailbox);
      const message = await client.fetchOne(
        String(uid),
        {
          uid: true,
          flags: true,
          size: true,
          source: { start: 0, maxLength: MAX_MESSAGE_BYTES },
        },
        { uid: true },
      );
      if (!message || !message.source) {
        throw new Error(`No message ${uid} in ${mailbox}`);
      }
      const parsed = await simpleParser(message.source, {
        skipImageLinks: true,
      });
      const body = (parsed.text ?? "").trimEnd();
      const end = offset + BODY_PAGE_CHARS;
      return {
        mailbox,
        uid,
        date: parsed.date?.toISOString() ?? null,
        from: parsedAddresses(parsed.from),
        to: parsedAddresses(parsed.to),
        cc: parsedAddresses(parsed.cc),
        subject: parsed.subject ?? "",
        messageId: parsed.messageId ?? null,
        inReplyTo: parsed.inReplyTo ?? null,
        references: [parsed.references ?? []].flat(),
        read: message.flags?.has("\\Seen") ?? false,
        truncated: (message.size ?? 0) > MAX_MESSAGE_BYTES,
        attachments: parsed.attachments.map((attachment) => ({
          filename: attachment.filename ?? null,
          contentType: attachment.contentType,
          size: attachment.size,
        })),
        totalChars: body.length,
        text: body.slice(offset, end),
        ...(end < body.length ? { nextOffset: end } : {}),
      };
    });
  }
}
