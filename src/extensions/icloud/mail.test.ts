import { createServer, type Socket } from "node:net";
import { once } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import type { ImapFlowOptions } from "imapflow";
import { probeMail } from "./index.ts";

interface TestState {
  port: number;
  oversized: boolean;
  missing: boolean;
  options: ImapFlowOptions | undefined;
}
const state = vi.hoisted((): TestState => ({
  port: 0,
  oversized: false,
  missing: false,
  options: undefined,
}));
vi.mock("./network.ts", () => ({
  publicAddress: vi.fn<() => Promise<{ address: string; family: 4 }>>(
    async () => ({ address: "17.57.22.10", family: 4 }),
  ),
}));
// Only tests substitute transport. The production API accepts no endpoint or factory.
vi.mock("imapflow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("imapflow")>();
  return {
    ImapFlow: class extends actual.ImapFlow {
      constructor(options: ImapFlowOptions) {
        state.options = options;
        super({
          ...options,
          host: "127.0.0.1",
          port: state.port,
          secure: false,
          doSTARTTLS: false,
          tls: undefined,
        });
      }
    },
  };
});
const sockets = new Set<Socket>();
afterEach(() => {
  for (const socket of sockets) {
    socket.destroy();
  }
  sockets.clear();
  state.oversized = false;
  state.missing = false;
});
async function fixture(): Promise<{
  trace: string[];
  close: () => Promise<void>;
}> {
  const trace: string[] = [];
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.write("* OK synthetic server\r\n");
    let pending = "";
    socket.on("data", (chunk) => {
      pending += chunk.toString();
      while (pending.includes("\r\n")) {
        const offset = pending.indexOf("\r\n");
        const line = pending.slice(0, offset);
        pending = pending.slice(offset + 2);
        trace.push(line);
        const tag = line.split(" ")[0];
        if (/ CAPABILITY$/u.test(line)) {
          socket.write(
            `* CAPABILITY IMAP4rev1 AUTH=PLAIN UIDPLUS X-SECRET-private\r\n${tag} OK done\r\n`,
          );
        } else if (/ AUTHENTICATE /u.test(line) || / LOGIN /u.test(line)) {
          socket.write(`${tag} OK authenticated\r\n`);
        } else if (/ LIST /u.test(line)) {
          socket.write(`* LIST () "/" "INBOX"\r\n${tag} OK done\r\n`);
        } else if (/ EXAMINE /u.test(line)) {
          socket.write(
            `* FLAGS (\\Seen)\r\n* 1 EXISTS\r\n* OK [UIDVALIDITY 1] valid\r\n${tag} OK [READ-ONLY] selected\r\n`,
          );
        } else if (/ UID FETCH /u.test(line)) {
          if (state.oversized) {
            socket.write("* 1 FETCH (UID 7 BODY[]<0> {999999999}\r\n");
          } else {
            socket.write(
              `${state.missing ? "" : "* 1 FETCH (UID 7 BODY[]<0> {4}\r\ntest)\r\n"}${tag} OK fetched\r\n`,
            );
          }
        } else {
          socket.write(`${tag} BAD unsupported\r\n`);
        }
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("fixture address");
  }
  state.port = address.port;
  return {
    trace,
    close: async (): Promise<void> => {
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
const credentials = { user: "private-user", pass: "private-password" };
const selection = { mailbox: "INBOX", uid: 7, maxBytes: 4 };
it("uses EXAMINE and bounded UID BODY.PEEK with sanitized evidence", async () => {
  const server = await fixture();
  try {
    const result = await probeMail(credentials, selection);
    expect(result).toEqual({
      status: "ok",
      capabilities: ["IMAP4rev1", "UIDPLUS"],
      readOnly: true,
      selectedUidPresent: true,
      bytesRead: 4,
      coverage: "partial",
    });
    expect(server.trace.some((line) => / EXAMINE /u.test(line))).toBe(true);
    expect(
      server.trace.some((line) =>
        / UID FETCH 7 .*BODY\.PEEK\[\]<0\.4>/u.test(line),
      ),
    ).toBe(true);
    expect(
      server.trace.filter((line) =>
        / (?:SELECT|STORE|APPEND|EXPUNGE|CLOSE|MOVE|COPY|CREATE|DELETE|RENAME|SUBSCRIBE|UNSUBSCRIBE|IDLE)\b/u.test(
          line,
        ),
      ),
    ).toEqual([]);
    expect(state.options).toMatchObject({
      host: "imap.mail.me.com",
      port: 993,
      secure: true,
      logger: false,
      disableAutoIdle: true,
      maxLiteralSize: 4,
      tls: { rejectUnauthorized: true, servername: "imap.mail.me.com" },
    });
  } finally {
    await server.close();
  }
});
it("rejects oversized literal markers without receiving body", async () => {
  const server = await fixture();
  state.oversized = true;
  try {
    expect(await probeMail(credentials, selection)).toEqual({
      status: "failed",
      capabilities: ["IMAP4rev1", "UIDPLUS"],
      readOnly: true,
      selectedUidPresent: false,
      bytesRead: 0,
      coverage: "missing",
    });
  } finally {
    await server.close();
  }
});
it("reports absent selected UID without whole-account coverage", async () => {
  const server = await fixture();
  state.missing = true;
  try {
    expect(await probeMail(credentials, selection)).toMatchObject({
      status: "failed",
      selectedUidPresent: false,
      bytesRead: 0,
      coverage: "missing",
    });
  } finally {
    await server.close();
  }
});
it("rejects invalid bounds before constructing client", async () => {
  state.options = undefined;
  expect(
    await probeMail(credentials, { ...selection, maxBytes: 0 }),
  ).toMatchObject({ status: "failed" });
  expect(state.options).toBeUndefined();
});
