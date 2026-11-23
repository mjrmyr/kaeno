import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import { mkdtemp, writeFile } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStorage, type JsonObject } from "@earendil-works/pi-durable";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { afterEach, expect, it } from "vitest";
import { ask } from "../mocks/router.ts";
import {
  openKaeno,
  type KaenoExtension,
} from "../../src/core/application/index.ts";
import {
  MAIL_TOOLS,
  MailClient,
  loadMailConfiguration,
  mailExtension,
} from "../../src/extensions/mail/index.ts";

async function call(extension: KaenoExtension, name: string, args: JsonObject) {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  let output = "";
  let error = false;
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" }),
    async (request) => {
      const result = request.messages.findLast(
        (message) => message.role === "toolResult",
      );
      if (result?.role === "toolResult") {
        const content = result.content[0];
        output = content?.type === "text" ? content.text : "";
        error = result.isError;
      }
      return fauxAssistantMessage("Done");
    },
  ]);
  const core = await openKaeno({
    history: new DatabaseSync(":memory:"),
    work: {
      setup: {
        model: { provider: "faux", modelId: "faux-1" },
        instructions: "WORKER",
        tools: [],
      },
      tools: [],
    },
    storage: new MemoryStorage(),
    models,
    extensions: [extension],
    assistant: {
      model: { provider: "faux", modelId: "faux-1" },
      instructions: "Help the owner",
      tools: [name],
    },
  });
  try {
    expect(await ask(core, "Look")).toBe("Done");
  } finally {
    await core.close();
  }
  if (error) {
    throw new Error(output);
  }
  return JSON.parse(output);
}

const sockets = new Set<Socket>();
afterEach(() => {
  for (const socket of sockets) {
    socket.destroy();
  }
  sockets.clear();
});

const MESSAGE = [
  "From: Ann <ann@example.com>",
  "To: Owner <owner@example.com>",
  "Subject: Lunch?",
  "Date: Mon, 16 Nov 2026 10:00:00 +0000",
  "Message-ID: <m7@example.com>",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "Can you do Thursday? Please confirm by Wednesday.",
  "",
].join("\r\n");

function envelope(uid: number, seq: number, flags: string): string {
  return `* ${seq} FETCH (UID ${uid} FLAGS (${flags}) INTERNALDATE "16-Nov-2026 10:00:00 +0000" ENVELOPE ("Mon, 16 Nov 2026 10:00:00 +0000" "Lunch? ${uid}" (("Ann" NIL "ann" "example.com")) (("Ann" NIL "ann" "example.com")) (("Ann" NIL "ann" "example.com")) (("Owner" NIL "owner" "example.com")) NIL NIL NIL "<m${uid}@example.com>"))\r\n`;
}

async function imap(): Promise<{
  trace: string[];
  port: number;
  close: () => Promise<void>;
}> {
  const trace: string[] = [];
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.write("* OK synthetic\r\n");
    let pending = "";
    socket.on("data", (chunk) => {
      pending += chunk.toString();
      while (pending.includes("\r\n")) {
        const end = pending.indexOf("\r\n");
        const line = pending.slice(0, end);
        pending = pending.slice(end + 2);
        trace.push(line);
        const [tag] = line.split(" ");
        const command = line.slice(tag.length + 1).toUpperCase();
        if (command.startsWith("CAPABILITY")) {
          socket.write(`* CAPABILITY IMAP4rev1 AUTH=PLAIN\r\n${tag} OK\r\n`);
        } else if (
          command.startsWith("AUTHENTICATE") ||
          command.startsWith("LOGIN")
        ) {
          socket.write(`${tag} OK authenticated\r\n`);
        } else if (command.startsWith('LIST "" ""')) {
          socket.write(`* LIST (\\Noselect) "/" ""\r\n${tag} OK\r\n`);
        } else if (command.startsWith("LIST")) {
          socket.write(
            `* LIST () "/" "INBOX"\r\n* LIST (\\Sent) "/" "Sent Messages"\r\n${tag} OK\r\n`,
          );
        } else if (command.startsWith("STATUS")) {
          const box = line.includes("Sent") ? '"Sent Messages"' : "INBOX";
          socket.write(
            `* STATUS ${box} (MESSAGES 3 UNSEEN 1)\r\n${tag} OK\r\n`,
          );
        } else if (command.startsWith("EXAMINE")) {
          socket.write(
            `* FLAGS (\\Seen)\r\n* 3 EXISTS\r\n* OK [UIDVALIDITY 1] valid\r\n${tag} OK [READ-ONLY] examined\r\n`,
          );
        } else if (command.startsWith("UID SEARCH")) {
          socket.write(`* SEARCH 3 5 7\r\n${tag} OK\r\n`);
        } else if (
          command.startsWith("UID FETCH") &&
          command.includes("BODY")
        ) {
          socket.write(
            `* 3 FETCH (UID 7 FLAGS () RFC822.SIZE ${Buffer.byteLength(MESSAGE)} BODY[]<0> {${Buffer.byteLength(MESSAGE)}}\r\n${MESSAGE})\r\n${tag} OK\r\n`,
          );
        } else if (command.startsWith("UID FETCH")) {
          socket.write(
            `${envelope(5, 2, "\\Seen")}${envelope(7, 3, "")}${tag} OK\r\n`,
          );
        } else if (command.startsWith("LOGOUT")) {
          socket.write(`* BYE\r\n${tag} OK\r\n`);
          socket.end();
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
    throw new Error("address");
  }
  return {
    trace,
    port: address.port,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

it("registers every tool as read-only and safe to replay", async () => {
  const root = await mkdtemp(join(tmpdir(), "kaeno-mail-"));
  await writeFile(join(root, "mail.password"), "app-pass\n");
  await writeFile(
    join(root, "mail.json"),
    JSON.stringify({
      host: "imap.example.com",
      user: "owner@example.com",
      passwordFile: "mail.password",
    }),
  );
  const extension = await loadMailConfiguration(join(root, "mail.json"));
  expect(extension.readOnlyTools).toEqual([...MAIL_TOOLS]);
  for (const tool of extension.durable.tools ?? []) {
    expect(tool.replay).toBe("safe");
  }
});

it("reads mail only through EXAMINE and BODY.PEEK, newest first with paging", async () => {
  const server = await imap();
  const extension = mailExtension(
    new MailClient(
      { user: "owner@example.com", pass: "app-pass" },
      { host: "127.0.0.1", port: server.port, secure: false },
    ),
  );
  try {
    const search = await call(extension, "mail_search", {
      from: "ann@example.com",
      limit: 2,
    });
    expect(search).toMatchObject({
      mailbox: "INBOX",
      total: 3,
      nextBeforeUid: 5,
      messages: [
        {
          uid: 7,
          subject: "Lunch? 7",
          from: ["Ann <ann@example.com>"],
          read: false,
          messageId: "<m7@example.com>",
        },
        { uid: 5, read: true },
      ],
    });
    const message = await call(extension, "mail_read", {
      mailbox: "INBOX",
      uid: 7,
    });
    expect(message).toMatchObject({
      subject: "Lunch?",
      from: ["Ann <ann@example.com>"],
      read: false,
      text: "Can you do Thursday? Please confirm by Wednesday.",
    });
    const mailboxes = await call(extension, "mail_mailboxes", {});
    expect(mailboxes).toEqual([
      { mailbox: "INBOX", specialUse: "\\Inbox", messages: 3, unread: 1 },
      {
        mailbox: "Sent Messages",
        specialUse: "\\Sent",
        messages: 3,
        unread: 1,
      },
    ]);
    const thread = await call(extension, "mail_thread", {
      messageId: "<m5@example.com>",
    });
    expect(thread.searched).toEqual(["INBOX", "Sent Messages"]);
    expect(thread.messages).toHaveLength(4);
    const commands = server.trace.map((line) =>
      line.split(" ").slice(1).join(" ").toUpperCase(),
    );
    expect(commands.some((line) => line.startsWith("EXAMINE"))).toBe(true);
    for (const forbidden of [
      "SELECT",
      "STORE",
      "APPEND",
      "MOVE",
      "COPY",
      "EXPUNGE",
      "UID STORE",
    ]) {
      expect(commands.filter((line) => line.startsWith(forbidden))).toEqual([]);
    }
    const bodyFetches = commands.filter(
      (line) => line.startsWith("UID FETCH") && line.includes("BODY"),
    );
    expect(bodyFetches.length).toBeGreaterThan(0);
    for (const fetch of bodyFetches) {
      expect(fetch).toContain("BODY.PEEK[]");
    }
  } finally {
    await server.close();
  }
});
