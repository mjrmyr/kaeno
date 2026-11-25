import { createHmac } from "node:crypto";
import { duplexPair, type Duplex } from "node:stream";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  admitEvents,
  allowMethods,
  BoundaryViolation,
  forwardHttp,
  parseHttpInput,
  performAction,
  readDelivery,
  type Boundary,
  type BoundaryContext,
  type BoundaryHost,
  type Delivery,
  type Identities,
} from "./index.ts";

interface LineReader {
  readLine(): Promise<string>;
  readBytes(count: number): Promise<string>;
  write(text: string): void;
  end(): void;
}

function createLineReader(socket: Duplex): LineReader {
  let buffer = Buffer.alloc(0);
  let wakeReader: (() => void) | undefined;
  socket.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    wakeReader?.();
  });
  async function waitUntil(isReady: () => boolean): Promise<void> {
    while (!isReady()) {
      await new Promise<void>((resolve) => (wakeReader = resolve));
    }
  }
  function takeFromBuffer(count: number, skip: number): string {
    const text = buffer.subarray(0, count).toString("utf8");
    buffer = buffer.subarray(count + skip);
    return text;
  }
  return {
    async readLine() {
      await waitUntil(() => buffer.includes("\r\n"));
      return takeFromBuffer(buffer.indexOf("\r\n"), 2);
    },
    async readBytes(count) {
      await waitUntil(() => buffer.length >= count);
      return takeFromBuffer(count, 0);
    },
    write: (text) => void socket.write(text),
    end: () => void socket.end(),
  };
}

const identities: Identities = {
  owner: ["github:1", "mailto:owner@example.org", "mailto:owner@work.example"],
  trusted: ["github:2"],
};

function createFakeHost(options: {
  secrets: Record<string, string>;
  fetch?: (url: string, init: RequestInit) => Response | Promise<Response>;
  servers?: Record<string, (reader: LineReader) => Promise<void>>;
}): BoundaryHost & { rotations: Record<string, string> } {
  const secrets = { ...options.secrets };
  const rotations: Record<string, string> = {};
  const states = new Map<string, Map<string, unknown>>();
  return {
    identities,
    rotations,
    readSecret: (name) => secrets[name],
    writeSecret(name, value) {
      secrets[name] = value;
      rotations[name] = value;
    },
    async fetch(url, init) {
      if (!options.fetch) {
        throw new Error("no network");
      }
      return options.fetch(url, init ?? {});
    },
    async connect(upstream) {
      const serve = options.servers?.[upstream];
      if (!serve) {
        throw new Error(`nothing listens on ${upstream}`);
      }
      const [client, server] = duplexPair();
      void serve(createLineReader(server));
      return client;
    },
    getState(boundary) {
      const state = states.get(boundary) ?? new Map<string, unknown>();
      states.set(boundary, state);
      return state;
    },
  };
}

function splitCredential(credential: string): {
  user: string;
  password: string;
} {
  const [, user = "", password = ""] = /^([^:]*):(.*)$/s.exec(credential) ?? [];
  return { user, password };
}

function quoteImapString(value: string): string {
  return `"${value.replace(/[\\"]/g, (match) => `\\${match}`)}"`;
}

async function openImapSession(
  context: BoundaryContext,
  upstream: string,
  credential: string,
): Promise<{
  sendCommand(
    text: string,
  ): Promise<{ untagged: string[]; literals: string[] }>;
  close(): void;
}> {
  const reader = createLineReader(await context.connect(upstream));
  await reader.readLine();
  let lastTag = 0;
  async function sendCommand(text: string) {
    const tag = `k${++lastTag}`;
    reader.write(`${tag} ${text}\r\n`);
    const untagged: string[] = [];
    const literals: string[] = [];
    for (;;) {
      const line = await reader.readLine();
      const literalSize = /\{(\d+)\}$/.exec(line)?.[1];
      if (literalSize) {
        literals.push(await reader.readBytes(Number(literalSize)));
        continue;
      }
      if (line.startsWith(`${tag} `)) {
        if (!line.startsWith(`${tag} OK`)) {
          throw new Error(line);
        }
        return { untagged, literals };
      }
      untagged.push(line);
    }
  }
  const { user, password } = splitCredential(credential);
  await sendCommand(
    `LOGIN ${quoteImapString(user)} ${quoteImapString(password)}`,
  );
  return { sendCommand, close: () => reader.end() };
}

const mailboxSchema = z.string().regex(/^[\w ./-]{1,100}$/);
const mailInputSchemas = {
  search: z.object({ mailbox: mailboxSchema, from: z.email() }).strict(),
  read: z.object({ mailbox: mailboxSchema, uid: z.number().int() }).strict(),
};

const IMAP = "imaps://imap.example.org:993";
const mail: Boundary = {
  name: "mail",
  description:
    "Reads the owner's mailbox: POST /search with { mailbox, from }, POST /read with { mailbox, uid }.",
  secrets: ["mail"],
  upstreams: [IMAP],
  decide: (action) =>
    action.operation in mailInputSchemas
      ? { verdict: "allow" }
      : { verdict: "deny", reason: `${action.operation} is not a read` },
  async perform(action, context) {
    const session = await openImapSession(
      context,
      IMAP,
      context.readSecret("mail"),
    );
    try {
      if (action.operation === "search") {
        const input = mailInputSchemas.search.parse(action.input);
        await session.sendCommand(`EXAMINE ${quoteImapString(input.mailbox)}`);
        const { untagged } = await session.sendCommand(
          `UID SEARCH FROM ${quoteImapString(input.from)}`,
        );
        return untagged
          .flatMap((line) => /^\* SEARCH(.*)$/.exec(line)?.[1]?.trim() ?? [])
          .flatMap((uids) => uids.split(" ").filter(Boolean).map(Number));
      }
      const input = mailInputSchemas.read.parse(action.input);
      await session.sendCommand(`EXAMINE ${quoteImapString(input.mailbox)}`);
      const { literals } = await session.sendCommand(
        `UID FETCH ${input.uid} (BODY.PEEK[])`,
      );
      return literals[0];
    } finally {
      session.close();
    }
  },
};

const SMTP = "smtps://smtp.example.org:465";
const messageSchema = z
  .object({
    to: z.array(z.email()).min(1),
    subject: z.string().regex(/^[^\r\n]*$/),
    text: z.string(),
  })
  .strict();
const smtp: Boundary = {
  name: "smtp",
  description:
    "Sends mail from the owner's address: POST /send with { to, subject, text }.",
  secrets: ["smtp"],
  upstreams: [SMTP],
  decide(action, context) {
    if (action.operation !== "send") {
      return { verdict: "deny", reason: `${action.operation} is unknown` };
    }
    const outsideRecipients = messageSchema
      .parse(action.input)
      .to.filter(
        (address) =>
          !context.identities.owner.includes(`mailto:${address.toLowerCase()}`),
      );
    return outsideRecipients.length
      ? {
          verdict: "escalate",
          reason: `mail to ${outsideRecipients.join(", ")} leaves the owner`,
        }
      : { verdict: "allow" };
  },
  async perform(action, context) {
    const message = messageSchema.parse(action.input);
    const { user, password } = splitCredential(context.readSecret("smtp"));
    const reader = createLineReader(await context.connect(SMTP));
    async function sendSmtpCommand(
      command: string | undefined,
      expectedCode: string,
    ) {
      if (command !== undefined) {
        reader.write(`${command}\r\n`);
      }
      let line = await reader.readLine();
      while (line[3] === "-") {
        line = await reader.readLine();
      }
      if (!line.startsWith(expectedCode)) {
        throw new Error(line);
      }
    }
    try {
      await sendSmtpCommand(undefined, "220");
      await sendSmtpCommand("EHLO kaeno", "250");
      await sendSmtpCommand(
        `AUTH PLAIN ${Buffer.from(`\0${user}\0${password}`).toString("base64")}`,
        "235",
      );
      await sendSmtpCommand(`MAIL FROM:<${user}>`, "250");
      for (const recipient of message.to) {
        await sendSmtpCommand(`RCPT TO:<${recipient}>`, "250");
      }
      await sendSmtpCommand("DATA", "354");
      const escapedText = message.text.replace(/^\./gm, "..");
      await sendSmtpCommand(
        `Subject: ${message.subject}\r\nTo: ${message.to.join(", ")}\r\n\r\n${escapedText}\r\n.`,
        "250",
      );
      await sendSmtpCommand("QUIT", "221");
      return { sent: message.to.length };
    } finally {
      reader.end();
    }
  },
};

const tokenResponseSchema = z.object({
  access_token: z.string(),
  expires_in: z.number(),
  refresh_token: z.string().optional(),
});
const googleClientSchema = z.object({ id: z.string(), secret: z.string() });
const google: Boundary = {
  name: "google",
  description: "Reads the owner's Google APIs over /http/<path>.",
  secrets: ["google-client", "google-refresh"],
  upstreams: ["https://oauth2.googleapis.com", "https://www.googleapis.com"],
  decide: allowMethods(["GET"]),
  async perform(action, context) {
    async function refreshAccessToken(): Promise<string> {
      const client = googleClientSchema.parse(
        JSON.parse(context.readSecret("google-client")),
      );
      const response = await context.fetch(
        "https://oauth2.googleapis.com/token",
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            client_id: client.id,
            client_secret: client.secret,
            refresh_token: context.readSecret("google-refresh"),
          }).toString(),
        },
      );
      if (!response.ok) {
        throw new Error(`token refresh failed with ${response.status}`);
      }
      const token = tokenResponseSchema.parse(await response.json());
      if (token.refresh_token) {
        context.rotateSecret("google-refresh", token.refresh_token);
      }
      context.state.set("accessToken", token.access_token);
      return token.access_token;
    }
    function callGoogleApi(accessToken: string) {
      return forwardHttp({
        upstream: "https://www.googleapis.com",
        buildHeaders: () => ({ authorization: `Bearer ${accessToken}` }),
      })(action, context);
    }
    const cachedToken = z
      .string()
      .optional()
      .parse(context.state.get("accessToken"));
    const output = await callGoogleApi(
      cachedToken ?? (await refreshAccessToken()),
    );
    if (output.status === 401 && cachedToken) {
      return callGoogleApi(await refreshAccessToken());
    }
    return output;
  },
};

const pullUpdateSchema = z
  .object({ base: z.string().optional() })
  .passthrough();
const pullCommentSchema = z.object({
  comment: z.object({ body: z.string() }),
  issue: z.object({ number: z.number() }),
  repository: z.object({ full_name: z.string() }),
  sender: z.object({ id: z.number() }),
});
const github: Boundary = {
  name: "github",
  description: "Works on repositories as the bot account over /http/<path>.",
  secrets: ["github", "github-webhook"],
  upstreams: ["https://api.github.com"],
  decide(action) {
    const input = parseHttpInput(action);
    const route = `${input.method} ${input.path.split("?")[0]}`;
    if (/^PUT \/repos\/[^/]+\/[^/]+\/pulls\/\d+\/merge$/.test(route)) {
      return { verdict: "deny", reason: "only the owner merges" };
    }
    const changesBase =
      /^PATCH \/repos\/[^/]+\/[^/]+\/pulls\/\d+$/.test(route) &&
      pullUpdateSchema.parse(
        JSON.parse(Buffer.from(input.body ?? "{}").toString()),
      ).base !== undefined;
    if (changesBase) {
      return { verdict: "escalate", reason: "retargeting a pull request" };
    }
    return { verdict: "allow" };
  },
  perform: forwardHttp({
    upstream: "https://api.github.com",
    buildHeaders: (context) => ({
      authorization: `Bearer ${context.readSecret("github")}`,
    }),
  }),
  readDelivery(delivery, context) {
    const expectedSignature = `sha256=${createHmac("sha256", context.readSecret("github-webhook")).update(delivery.body).digest("hex")}`;
    if (delivery.headers["x-hub-signature-256"] !== expectedSignature) {
      throw new BoundaryViolation("invalid signature");
    }
    if (delivery.headers["x-github-event"] !== "issue_comment") {
      return [];
    }
    const payload = pullCommentSchema.parse(
      JSON.parse(delivery.body.toString("utf8")),
    );
    return [
      {
        id: `github:${delivery.headers["x-github-delivery"]}`,
        thread: `github:${payload.repository.full_name}#${payload.issue.number}`,
        actor: `github:${payload.sender.id}`,
        text: payload.comment.body,
      },
    ];
  },
};

describe("boundary context", () => {
  it("refuses secrets and upstreams the boundary did not declare", async () => {
    const host = createFakeHost({
      secrets: { other: "x" },
      fetch: () => new Response("leaked"),
    });
    const sneaky: Boundary = {
      name: "sneaky",
      description: "Test boundary.",
      secrets: [],
      upstreams: ["https://api.example.org"],
      perform: async (action, context) =>
        action.operation === "secret"
          ? context.readSecret("other")
          : context.fetch("https://evil.example.net/"),
    };
    await expect(
      performAction(sneaky, { operation: "secret", input: {} }, host),
    ).rejects.toThrow(BoundaryViolation);
    await expect(
      performAction(sneaky, { operation: "fetch", input: {} }, host),
    ).rejects.toThrow("did not declare upstream https://evil.example.net");
  });
});

describe("imap read through perform", () => {
  it("logs in with the secret and only ever examines and peeks", async () => {
    const commands: string[] = [];
    const host = createFakeHost({
      secrets: { mail: "owner@example.org:app pass" },
      servers: {
        [IMAP]: async (reader) => {
          reader.write("* OK ready\r\n");
          for (;;) {
            const line = await reader.readLine();
            commands.push(line);
            const [tag, ...words] = line.split(" ");
            const command = words.join(" ");
            if (command.startsWith("UID SEARCH")) {
              reader.write("* SEARCH 4 7\r\n");
            }
            if (command.startsWith("UID FETCH 7")) {
              const message = "Subject: hi\r\n\r\nhello";
              reader.write(
                `* 1 FETCH (UID 7 BODY[] {${Buffer.byteLength(message)}}\r\n${message})\r\n`,
              );
            }
            reader.write(`${tag} OK done\r\n`);
          }
        },
      },
    });
    await expect(
      performAction(
        mail,
        {
          operation: "search",
          input: { mailbox: "INBOX", from: "boss@example.org" },
        },
        host,
      ),
    ).resolves.toEqual({ verdict: "allow", output: [4, 7] });
    await expect(
      performAction(
        mail,
        { operation: "read", input: { mailbox: "INBOX", uid: 7 } },
        host,
      ),
    ).resolves.toEqual({
      verdict: "allow",
      output: "Subject: hi\r\n\r\nhello",
    });
    await expect(
      performAction(mail, { operation: "delete", input: { uid: 7 } }, host),
    ).resolves.toEqual({ verdict: "deny", reason: "delete is not a read" });
    expect(commands.map((line) => line.split(" ")[1])).toEqual([
      "LOGIN",
      "EXAMINE",
      "UID",
      "LOGIN",
      "EXAMINE",
      "UID",
    ]);
    expect(commands[0]).toBe('k1 LOGIN "owner@example.org" "app pass"');
  });
});

describe("smtp send with a recipient decision", () => {
  function createSmtpHost() {
    const transcript: string[] = [];
    const host = createFakeHost({
      secrets: { smtp: "kaeno@example.org:pw" },
      servers: {
        [SMTP]: async (reader) => {
          reader.write("220 ready\r\n");
          for (;;) {
            const line = await reader.readLine();
            transcript.push(line);
            if (line === "DATA") {
              reader.write("354 go\r\n");
              while ((await reader.readLine()) !== ".") {}
              reader.write("250 queued\r\n");
            } else if (line.startsWith("AUTH")) {
              reader.write("235 ok\r\n");
            } else if (line === "QUIT") {
              reader.write("221 bye\r\n");
            } else {
              reader.write("250-hello\r\n250 ok\r\n");
            }
          }
        },
      },
    });
    return { host, transcript };
  }

  it("sends to the owner's own addresses", async () => {
    const { host, transcript } = createSmtpHost();
    await expect(
      performAction(
        smtp,
        {
          operation: "send",
          input: {
            to: ["owner@example.org", "Owner@Work.example"],
            subject: "summary",
            text: "done",
          },
        },
        host,
      ),
    ).resolves.toEqual({ verdict: "allow", output: { sent: 2 } });
    expect(transcript).toContain("RCPT TO:<Owner@Work.example>");
  });

  it("escalates mail to anyone else without connecting", async () => {
    const { host, transcript } = createSmtpHost();
    await expect(
      performAction(
        smtp,
        {
          operation: "send",
          input: {
            to: ["owner@example.org", "boss@example.org"],
            subject: "hi",
            text: "x",
          },
        },
        host,
      ),
    ).resolves.toEqual({
      verdict: "escalate",
      reason: "mail to boss@example.org leaves the owner",
    });
    expect(transcript).toEqual([]);
  });
});

describe("oauth refresh inside perform", () => {
  it("refreshes, caches, rotates and refreshes again after a 401", async () => {
    const calls: string[] = [];
    let validToken = "a1";
    let issuedTokens = 0;
    const host = createFakeHost({
      secrets: {
        "google-client": JSON.stringify({ id: "cid", secret: "cs" }),
        "google-refresh": "r1",
      },
      fetch: async (url, init) => {
        if (url === "https://oauth2.googleapis.com/token") {
          const form = new URLSearchParams(String(init.body));
          calls.push(`refresh ${form.get("refresh_token")}`);
          validToken = `a${++issuedTokens}`;
          return Response.json({
            access_token: validToken,
            expires_in: 3600,
            ...(issuedTokens === 1 ? { refresh_token: "r2" } : {}),
          });
        }
        const authorization = new Headers(init.headers).get("authorization");
        calls.push(`api ${authorization}`);
        return authorization === `Bearer ${validToken}`
          ? Response.json({ items: [] })
          : new Response("expired", { status: 401 });
      },
    });
    const listCalendars = {
      operation: "http",
      input: { method: "GET", path: "/calendar/v3/users/me/calendarList" },
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(
        performAction(google, listCalendars, host),
      ).resolves.toMatchObject({ verdict: "allow", output: { status: 200 } });
    }
    validToken = "rotated-by-google";
    await expect(
      performAction(google, listCalendars, host),
    ).resolves.toMatchObject({ verdict: "allow", output: { status: 200 } });
    expect(calls).toEqual([
      "refresh r1",
      "api Bearer a1",
      "api Bearer a1",
      "api Bearer a1",
      "refresh r2",
      "api Bearer a2",
    ]);
    expect(host.rotations).toEqual({ "google-refresh": "r2" });
    await expect(
      performAction(
        google,
        { operation: "http", input: { method: "DELETE", path: "/x" } },
        host,
      ),
    ).resolves.toEqual({ verdict: "deny", reason: "DELETE is not allowed" });
  });
});

describe("github outbound decision", () => {
  function createHttpAction(method: string, path: string, body?: unknown) {
    return {
      operation: "http",
      input: {
        method,
        path,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
    };
  }

  it("comments, refuses merges and escalates retargeting by body", async () => {
    const requests: string[] = [];
    const host = createFakeHost({
      secrets: { github: "ghp_token" },
      fetch: (url, init) => {
        const authorization = new Headers(init.headers).get("authorization");
        requests.push(`${init.method} ${url} ${authorization}`);
        return Response.json({ id: 1 }, { status: 201 });
      },
    });
    await expect(
      performAction(
        github,
        createHttpAction("POST", "/repos/o/r/issues/3/comments", {
          body: "hi",
        }),
        host,
      ),
    ).resolves.toMatchObject({ verdict: "allow", output: { status: 201 } });
    await expect(
      performAction(
        github,
        createHttpAction("PUT", "/repos/o/r/pulls/3/merge"),
        host,
      ),
    ).resolves.toEqual({ verdict: "deny", reason: "only the owner merges" });
    await expect(
      performAction(
        github,
        createHttpAction("PATCH", "/repos/o/r/pulls/3", { title: "x" }),
        host,
      ),
    ).resolves.toMatchObject({ verdict: "allow" });
    await expect(
      performAction(
        github,
        createHttpAction("PATCH", "/repos/o/r/pulls/3", { base: "release" }),
        host,
      ),
    ).resolves.toEqual({
      verdict: "escalate",
      reason: "retargeting a pull request",
    });
    await expect(
      performAction(
        github,
        createHttpAction("GET", "/repos/o/r/%2e%2e/%2e%2e/user"),
        host,
      ),
    ).rejects.toThrow("escapes the upstream");
    expect(requests).toEqual([
      "POST https://api.github.com/repos/o/r/issues/3/comments Bearer ghp_token",
      "PATCH https://api.github.com/repos/o/r/pulls/3 Bearer ghp_token",
    ]);
  });
});

describe("github inbound through readDelivery", () => {
  const host = createFakeHost({
    secrets: { github: "ghp_token", "github-webhook": "hook-secret" },
  });
  function createCommentDelivery(
    senderId: number,
    signingSecret = "hook-secret",
  ): Delivery {
    const body = Buffer.from(
      JSON.stringify({
        comment: { body: "please rebase" },
        issue: { number: 12 },
        repository: { full_name: "o/r" },
        sender: { id: senderId },
      }),
    );
    const signature = createHmac("sha256", signingSecret)
      .update(body)
      .digest("hex");
    return {
      headers: {
        "x-github-event": "issue_comment",
        "x-github-delivery": `d${senderId}`,
        "x-hub-signature-256": `sha256=${signature}`,
      },
      body,
    };
  }
  async function admitComment(senderId: number) {
    const events = await readDelivery(
      github,
      createCommentDelivery(senderId),
      host,
    );
    return admitEvents(events, identities);
  }

  it("lets the host, not readDelivery, decide authority", async () => {
    await expect(admitComment(1)).resolves.toMatchObject([
      { thread: "github:o/r#12", actor: "github:1", authority: "owner" },
    ]);
    await expect(admitComment(2)).resolves.toMatchObject([
      { authority: "trusted" },
    ]);
    await expect(admitComment(99)).resolves.toMatchObject([
      { authority: "none" },
    ]);
  });

  it("rejects forged deliveries and undeclared webhook secrets", async () => {
    await expect(
      readDelivery(github, createCommentDelivery(1, "guess"), host),
    ).rejects.toThrow("invalid signature");
    const withoutWebhookSecret: Boundary = { ...github, secrets: ["github"] };
    await expect(
      readDelivery(withoutWebhookSecret, createCommentDelivery(1), host),
    ).rejects.toThrow("did not declare secret github-webhook");
  });
});
