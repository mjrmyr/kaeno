import { createHmac } from "node:crypto";
import { duplexPair, type Duplex } from "node:stream";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  BoundaryViolation,
  cross,
  receive,
  type Boundary,
  type BoundaryContext,
  type Host,
  type Identities,
} from "./index.ts";
import { httpBroker, httpInput, methods } from "./index.ts";

interface Lines {
  line(): Promise<string>;
  bytes(count: number): Promise<string>;
  send(text: string): void;
  end(): void;
}

function linesOf(socket: Duplex): Lines {
  let buffer = Buffer.alloc(0);
  let waiting: (() => void) | undefined;
  socket.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    waiting?.();
  });
  async function until(ready: () => boolean): Promise<void> {
    while (!ready()) {
      await new Promise<void>((resolve) => (waiting = resolve));
    }
  }
  function take(count: number, skip: number): string {
    const text = buffer.subarray(0, count).toString("utf8");
    buffer = buffer.subarray(count + skip);
    return text;
  }
  return {
    async line() {
      await until(() => buffer.includes("\r\n"));
      return take(buffer.indexOf("\r\n"), 2);
    },
    async bytes(count) {
      await until(() => buffer.length >= count);
      return take(count, 0);
    },
    send: (text) => void socket.write(text),
    end: () => void socket.end(),
  };
}

const identities: Identities = {
  owner: ["github:1", "mailto:owner@example.org", "mailto:owner@work.example"],
  trusted: ["github:2"],
};

function fakeHost(options: {
  secrets: Record<string, string>;
  fetch?: (url: string, init: RequestInit) => Response | Promise<Response>;
  servers?: Record<string, (lines: Lines) => Promise<void>>;
}): Host & { rotations: Record<string, string> } {
  const secrets = { ...options.secrets };
  const rotations: Record<string, string> = {};
  const states = new Map<string, Map<string, unknown>>();
  return {
    identities,
    rotations,
    secret: (name) => secrets[name],
    rotate(name, value) {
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
      const server = options.servers?.[upstream];
      if (!server) {
        throw new Error(`nothing listens on ${upstream}`);
      }
      const [client, remote] = duplexPair();
      void server(linesOf(remote));
      return client;
    },
    state(boundary) {
      const state = states.get(boundary) ?? new Map<string, unknown>();
      states.set(boundary, state);
      return state;
    },
  };
}

function login(credential: string): { user: string; password: string } {
  const [, user = "", password = ""] = /^([^:]*):(.*)$/s.exec(credential) ?? [];
  return { user, password };
}

function quoted(value: string): string {
  return `"${value.replace(/[\\"]/g, (match) => `\\${match}`)}"`;
}

async function imapSession(
  context: BoundaryContext,
  upstream: string,
  credential: string,
): Promise<{
  command(text: string): Promise<{ untagged: string[]; literals: string[] }>;
  close(): void;
}> {
  const lines = linesOf(await context.connect(upstream));
  await lines.line();
  let counter = 0;
  async function command(text: string) {
    const tag = `k${++counter}`;
    lines.send(`${tag} ${text}\r\n`);
    const untagged: string[] = [];
    const literals: string[] = [];
    for (;;) {
      const line = await lines.line();
      const literal = /\{(\d+)\}$/.exec(line);
      if (literal) {
        literals.push(await lines.bytes(Number(literal[1])));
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
  const { user, password } = login(credential);
  await command(`LOGIN ${quoted(user)} ${quoted(password)}`);
  return { command, close: () => lines.end() };
}

const mailboxSchema = z.string().regex(/^[\w ./-]{1,100}$/);
const mailInputs = {
  search: z.object({ mailbox: mailboxSchema, from: z.email() }).strict(),
  read: z.object({ mailbox: mailboxSchema, uid: z.number().int() }).strict(),
};

const IMAP = "imaps://imap.example.org:993";
const mail: Boundary = {
  name: "mail",
  secrets: ["mail"],
  upstreams: [IMAP],
  policy: (action) =>
    action.operation in mailInputs
      ? { verdict: "allow" }
      : { verdict: "deny", reason: `${action.operation} is not a read` },
  async broker(action, context) {
    const session = await imapSession(context, IMAP, context.secret("mail"));
    try {
      if (action.operation === "search") {
        const input = mailInputs.search.parse(action.input);
        await session.command(`EXAMINE ${quoted(input.mailbox)}`);
        const { untagged } = await session.command(
          `UID SEARCH FROM ${quoted(input.from)}`,
        );
        return untagged
          .flatMap((line) => /^\* SEARCH(.*)$/.exec(line)?.[1]?.trim() ?? [])
          .flatMap((uids) => uids.split(" ").filter(Boolean).map(Number));
      }
      const input = mailInputs.read.parse(action.input);
      await session.command(`EXAMINE ${quoted(input.mailbox)}`);
      const { literals } = await session.command(
        `UID FETCH ${input.uid} (BODY.PEEK[])`,
      );
      return literals[0];
    } finally {
      session.close();
    }
  },
};

const SMTP = "smtps://smtp.example.org:465";
const sendSchema = z
  .object({
    to: z.array(z.email()).min(1),
    subject: z.string().regex(/^[^\r\n]*$/),
    text: z.string(),
  })
  .strict();
const smtp: Boundary = {
  name: "smtp",
  secrets: ["smtp"],
  upstreams: [SMTP],
  policy(action, context) {
    if (action.operation !== "send") {
      return { verdict: "deny", reason: `${action.operation} is unknown` };
    }
    const strangers = sendSchema
      .parse(action.input)
      .to.filter(
        (address) =>
          !context.identities.owner.includes(`mailto:${address.toLowerCase()}`),
      );
    return strangers.length
      ? {
          verdict: "escalate",
          reason: `mail to ${strangers.join(", ")} leaves the owner`,
        }
      : { verdict: "allow" };
  },
  async broker(action, context) {
    const message = sendSchema.parse(action.input);
    const { user, password } = login(context.secret("smtp"));
    const lines = linesOf(await context.connect(SMTP));
    async function step(command: string | undefined, expected: string) {
      if (command !== undefined) {
        lines.send(`${command}\r\n`);
      }
      let line = await lines.line();
      while (line[3] === "-") {
        line = await lines.line();
      }
      if (!line.startsWith(expected)) {
        throw new Error(line);
      }
    }
    try {
      await step(undefined, "220");
      await step("EHLO kaeno", "250");
      await step(
        `AUTH PLAIN ${Buffer.from(`\0${user}\0${password}`).toString("base64")}`,
        "235",
      );
      await step(`MAIL FROM:<${user}>`, "250");
      for (const recipient of message.to) {
        await step(`RCPT TO:<${recipient}>`, "250");
      }
      await step("DATA", "354");
      const body = message.text.replace(/^\./gm, "..");
      await step(
        `Subject: ${message.subject}\r\nTo: ${message.to.join(", ")}\r\n\r\n${body}\r\n.`,
        "250",
      );
      await step("QUIT", "221");
      return { sent: message.to.length };
    } finally {
      lines.end();
    }
  },
};

const tokenSchema = z.object({
  access_token: z.string(),
  expires_in: z.number(),
  refresh_token: z.string().optional(),
});
const googleClientSchema = z.object({
  id: z.string(),
  secret: z.string(),
});
const google: Boundary = {
  name: "google",
  secrets: ["google-client", "google-refresh"],
  upstreams: ["https://oauth2.googleapis.com", "https://www.googleapis.com"],
  policy: methods(["GET"]),
  async broker(action, context) {
    async function refresh(): Promise<string> {
      const client = googleClientSchema.parse(
        JSON.parse(context.secret("google-client")),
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
            refresh_token: context.secret("google-refresh"),
          }).toString(),
        },
      );
      if (!response.ok) {
        throw new Error(`token refresh failed with ${response.status}`);
      }
      const token = tokenSchema.parse(await response.json());
      if (token.refresh_token) {
        context.rotate("google-refresh", token.refresh_token);
      }
      context.state.set("access", token.access_token);
      return token.access_token;
    }
    function api(token: string) {
      return httpBroker({
        upstream: "https://www.googleapis.com",
        headers: () => ({ authorization: `Bearer ${token}` }),
      })(action, context);
    }
    const cached = z.string().optional().parse(context.state.get("access"));
    const first = await api(cached ?? (await refresh()));
    return first.status === 401 && cached ? api(await refresh()) : first;
  },
};

const pullSchema = z.object({ base: z.string().optional() }).passthrough();
const github: Boundary = {
  name: "github",
  secrets: ["github"],
  upstreams: ["https://api.github.com"],
  policy(action) {
    const input = httpInput(action);
    const route = `${input.method} ${input.path.split("?")[0]}`;
    if (/^PUT \/repos\/[^/]+\/[^/]+\/pulls\/\d+\/merge$/.test(route)) {
      return { verdict: "deny", reason: "only the owner merges" };
    }
    if (
      /^PATCH \/repos\/[^/]+\/[^/]+\/pulls\/\d+$/.test(route) &&
      pullSchema.parse(JSON.parse(Buffer.from(input.body ?? "{}").toString()))
        .base !== undefined
    ) {
      return { verdict: "escalate", reason: "retargeting a pull request" };
    }
    return { verdict: "allow" };
  },
  broker: httpBroker({
    upstream: "https://api.github.com",
    headers: (context) => ({
      authorization: `Bearer ${context.secret("github")}`,
    }),
  }),
  mapper(delivery, context) {
    const expected = `sha256=${createHmac("sha256", context.secret("github-webhook")).update(delivery.body).digest("hex")}`;
    if (delivery.headers["x-hub-signature-256"] !== expected) {
      throw new BoundaryViolation("invalid signature");
    }
    if (delivery.headers["x-github-event"] !== "issue_comment") {
      return [];
    }
    const payload = z
      .object({
        comment: z.object({ body: z.string() }),
        issue: z.object({ number: z.number() }),
        repository: z.object({ full_name: z.string() }),
        sender: z.object({ id: z.number() }),
      })
      .parse(JSON.parse(delivery.body.toString("utf8")));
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
const githubInbound: Boundary = {
  ...github,
  secrets: ["github", "github-webhook"],
};

describe("boundary context", () => {
  it("refuses secrets and upstreams the boundary did not declare", async () => {
    const host = fakeHost({
      secrets: { other: "x" },
      fetch: () => new Response("leaked"),
    });
    const sneaky: Boundary = {
      name: "sneaky",
      secrets: [],
      upstreams: ["https://api.example.org"],
      broker: async (action, context) =>
        action.operation === "secret"
          ? context.secret("other")
          : context.fetch("https://evil.example.net/"),
    };
    await expect(
      cross(sneaky, { operation: "secret", input: {} }, host),
    ).rejects.toThrow(BoundaryViolation);
    await expect(
      cross(sneaky, { operation: "fetch", input: {} }, host),
    ).rejects.toThrow("did not declare upstream https://evil.example.net");
  });
});

describe("imap read through a broker", () => {
  it("logs in with the secret and only ever examines and peeks", async () => {
    const commands: string[] = [];
    const host = fakeHost({
      secrets: { mail: "owner@example.org:app pass" },
      servers: {
        [IMAP]: async (lines) => {
          lines.send("* OK ready\r\n");
          for (;;) {
            const line = await lines.line();
            commands.push(line);
            const [tag, ...rest] = line.split(" ");
            const command = rest.join(" ");
            if (command.startsWith("UID SEARCH")) {
              lines.send("* SEARCH 4 7\r\n");
            }
            if (command.startsWith("UID FETCH 7")) {
              const message = "Subject: hi\r\n\r\nhello";
              lines.send(
                `* 1 FETCH (UID 7 BODY[] {${Buffer.byteLength(message)}}\r\n${message})\r\n`,
              );
            }
            lines.send(`${tag} OK done\r\n`);
          }
        },
      },
    });
    await expect(
      cross(
        mail,
        {
          operation: "search",
          input: { mailbox: "INBOX", from: "boss@example.org" },
        },
        host,
      ),
    ).resolves.toEqual({ status: "done", output: [4, 7] });
    await expect(
      cross(
        mail,
        { operation: "read", input: { mailbox: "INBOX", uid: 7 } },
        host,
      ),
    ).resolves.toEqual({ status: "done", output: "Subject: hi\r\n\r\nhello" });
    await expect(
      cross(mail, { operation: "delete", input: { uid: 7 } }, host),
    ).resolves.toEqual({ status: "denied", reason: "delete is not a read" });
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

describe("smtp send with a recipient policy", () => {
  function smtpHost() {
    const transcript: string[] = [];
    const host = fakeHost({
      secrets: { smtp: "kaeno@example.org:pw" },
      servers: {
        [SMTP]: async (lines) => {
          lines.send("220 ready\r\n");
          for (;;) {
            const line = await lines.line();
            transcript.push(line);
            if (line === "DATA") {
              lines.send("354 go\r\n");
              while ((await lines.line()) !== ".") {}
              lines.send("250 queued\r\n");
            } else if (line.startsWith("AUTH")) {
              lines.send("235 ok\r\n");
            } else if (line === "QUIT") {
              lines.send("221 bye\r\n");
            } else {
              lines.send("250-hello\r\n250 ok\r\n");
            }
          }
        },
      },
    });
    return { host, transcript };
  }

  it("sends to the owner's own addresses", async () => {
    const { host, transcript } = smtpHost();
    await expect(
      cross(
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
    ).resolves.toEqual({ status: "done", output: { sent: 2 } });
    expect(transcript).toContain("RCPT TO:<Owner@Work.example>");
  });

  it("escalates mail to anyone else without connecting", async () => {
    const { host, transcript } = smtpHost();
    await expect(
      cross(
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
      status: "escalated",
      reason: "mail to boss@example.org leaves the owner",
    });
    expect(transcript).toEqual([]);
  });
});

describe("oauth refresh through a broker", () => {
  it("refreshes, caches, rotates and refreshes again after a 401", async () => {
    const calls: string[] = [];
    let valid = "a1";
    let issued = 0;
    const host = fakeHost({
      secrets: {
        "google-client": JSON.stringify({ id: "cid", secret: "cs" }),
        "google-refresh": "r1",
      },
      fetch: async (url, init) => {
        if (url === "https://oauth2.googleapis.com/token") {
          const form = new URLSearchParams(String(init.body));
          calls.push(`refresh ${form.get("refresh_token")}`);
          valid = `a${++issued}`;
          return Response.json({
            access_token: valid,
            expires_in: 3600,
            ...(issued === 1 ? { refresh_token: "r2" } : {}),
          });
        }
        const token = new Headers(init.headers).get("authorization");
        calls.push(`api ${token}`);
        return token === `Bearer ${valid}`
          ? Response.json({ items: [] })
          : new Response("expired", { status: 401 });
      },
    });
    const list = {
      operation: "http",
      input: { method: "GET", path: "/calendar/v3/users/me/calendarList" },
    };
    for (let index = 0; index < 2; index++) {
      await expect(cross(google, list, host)).resolves.toMatchObject({
        status: "done",
        output: { status: 200 },
      });
    }
    valid = "rotated-by-google";
    await expect(cross(google, list, host)).resolves.toMatchObject({
      status: "done",
      output: { status: 200 },
    });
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
      cross(
        google,
        { operation: "http", input: { method: "DELETE", path: "/x" } },
        host,
      ),
    ).resolves.toEqual({ status: "denied", reason: "DELETE is not allowed" });
  });
});

describe("github outbound policy", () => {
  function githubHost() {
    const requests: string[] = [];
    const host = fakeHost({
      secrets: { github: "ghp_token" },
      fetch: (url, init) => {
        requests.push(
          `${init.method} ${url} ${new Headers(init.headers).get("authorization")}`,
        );
        return Response.json({ id: 1 }, { status: 201 });
      },
    });
    return { host, requests };
  }

  it("comments, refuses merges and escalates retargeting by body", async () => {
    const { host, requests } = githubHost();
    function http(method: string, path: string, body?: unknown) {
      return {
        operation: "http",
        input: {
          method,
          path,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
      };
    }
    await expect(
      cross(
        github,
        http("POST", "/repos/o/r/issues/3/comments", { body: "hi" }),
        host,
      ),
    ).resolves.toMatchObject({ status: "done", output: { status: 201 } });
    await expect(
      cross(github, http("PUT", "/repos/o/r/pulls/3/merge"), host),
    ).resolves.toEqual({ status: "denied", reason: "only the owner merges" });
    await expect(
      cross(github, http("PATCH", "/repos/o/r/pulls/3", { title: "x" }), host),
    ).resolves.toMatchObject({ status: "done" });
    await expect(
      cross(
        github,
        http("PATCH", "/repos/o/r/pulls/3", { base: "release" }),
        host,
      ),
    ).resolves.toEqual({
      status: "escalated",
      reason: "retargeting a pull request",
    });
    await expect(
      cross(github, http("GET", "/repos/o/r/%2e%2e/%2e%2e/user"), host),
    ).rejects.toThrow("escapes the upstream");
    expect(requests).toEqual([
      "POST https://api.github.com/repos/o/r/issues/3/comments Bearer ghp_token",
      "PATCH https://api.github.com/repos/o/r/pulls/3 Bearer ghp_token",
    ]);
  });
});

describe("github inbound through a mapper", () => {
  const host = fakeHost({
    secrets: { github: "ghp_token", "github-webhook": "hook-secret" },
  });
  function delivery(sender: number, secret = "hook-secret") {
    const body = Buffer.from(
      JSON.stringify({
        comment: { body: "please rebase" },
        issue: { number: 12 },
        repository: { full_name: "o/r" },
        sender: { id: sender },
      }),
    );
    return {
      headers: {
        "x-github-event": "issue_comment",
        "x-github-delivery": `d${sender}`,
        "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
      },
      body,
    };
  }

  it("lets the host, not the mapper, decide authority", async () => {
    await expect(
      receive(githubInbound, delivery(1), host),
    ).resolves.toMatchObject([
      { thread: "github:o/r#12", actor: "github:1", authority: "owner" },
    ]);
    await expect(
      receive(githubInbound, delivery(2), host),
    ).resolves.toMatchObject([{ authority: "trusted" }]);
    await expect(
      receive(githubInbound, delivery(99), host),
    ).resolves.toMatchObject([{ authority: "none" }]);
  });

  it("rejects forged deliveries and undeclared webhook secrets", async () => {
    await expect(
      receive(githubInbound, delivery(1, "guess"), host),
    ).rejects.toThrow("invalid signature");
    await expect(receive(github, delivery(1), host)).rejects.toThrow(
      "did not declare secret github-webhook",
    );
  });
});
