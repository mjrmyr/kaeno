import { ImapFlow } from "imapflow";
import { publicAddress } from "./network.ts";

const HOST = "imap.mail.me.com";
const DEADLINE_MS = 15_000;
const CAPABILITIES = [
  "IMAP4rev1",
  "IMAP4rev2",
  "UIDPLUS",
  "IDLE",
  "CONDSTORE",
  "QRESYNC",
  "MOVE",
  "SPECIAL-USE",
  "UTF8=ACCEPT",
] as const;
export interface MailProbeSummary {
  status: "ok" | "failed";
  capabilities: string[];
  readOnly: boolean;
  selectedUidPresent: boolean;
  bytesRead: number;
  /** Only the selected UID and bounded prefix, never the account. */
  coverage: "partial" | "missing";
}
/** Fixed-endpoint read-only probe. No server text, identifiers or source data escapes. */
export async function probeMail(
  credentials: { user: string; pass: string },
  selection: { mailbox: string; uid: number; maxBytes: number },
): Promise<MailProbeSummary> {
  const summary: MailProbeSummary = {
    status: "failed",
    capabilities: [],
    readOnly: false,
    selectedUidPresent: false,
    bytesRead: 0,
    coverage: "missing",
  };
  if (
    !credentials.user ||
    !credentials.pass ||
    !selection.mailbox ||
    selection.mailbox.length > 256 ||
    /[\r\n\0]/u.test(selection.mailbox) ||
    !Number.isInteger(selection.uid) ||
    selection.uid < 1 ||
    selection.uid > 0xffffffff ||
    !Number.isInteger(selection.maxBytes) ||
    selection.maxBytes < 1 ||
    selection.maxBytes > 65536
  ) {
    return summary;
  }
  let client: ImapFlow | undefined;
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      expired = true;
      client?.close();
      reject(new Error("deadline"));
    }, DEADLINE_MS);
  });
  try {
    await Promise.race([
      deadline,
      (async (): Promise<void> => {
        const address = await publicAddress(HOST);
        if (expired) {
          return;
        }
        client = new ImapFlow({
          host: HOST,
          port: 993,
          secure: true,
          servername: HOST,
          tls: {
            rejectUnauthorized: true,
            servername: HOST,
            minVersion: "TLSv1.2",
            lookup: (_hostname, options, callback) => {
              if (options.all) {
                callback(null, [
                  { address: address.address, family: address.family },
                ]);
              } else {
                callback(null, address.address, address.family);
              }
            },
          },
          auth: credentials,
          logger: false,
          logRaw: false,
          emitLogs: false,
          disableAutoIdle: true,
          disableCompression: true,
          disableAutoEnable: true,
          connectionTimeout: 5000,
          greetingTimeout: 5000,
          socketTimeout: 5000,
          maxLiteralSize: selection.maxBytes,
          maxLineLength: 8192,
          maxResponseSize: selection.maxBytes + 16384,
          maxResponseTokens: 2048,
        });
        client.on("error", () => {});
        await client.connect();
        summary.capabilities = CAPABILITIES.filter((capability) =>
          client?.capabilities.has(capability),
        );
        const mailbox = await client.mailboxOpen(selection.mailbox, {
          readOnly: true,
        });
        summary.readOnly = mailbox.readOnly === true;
        if (!summary.readOnly) {
          return;
        }
        const message = await client.fetchOne(
          String(selection.uid),
          { uid: true, source: { start: 0, maxLength: selection.maxBytes } },
          { uid: true },
        );
        if (
          message &&
          message.uid === selection.uid &&
          message.source &&
          message.source.length <= selection.maxBytes
        ) {
          summary.selectedUidPresent = true;
          summary.bytesRead = message.source.length;
          summary.coverage = "partial";
        }
        summary.status = summary.selectedUidPresent ? "ok" : "failed";
      })(),
    ]);
  } catch {
    summary.status = "failed";
  } finally {
    clearTimeout(timer);
    client?.close();
  }
  return summary;
}
