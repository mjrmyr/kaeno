import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { MemoryStorage, type JsonObject } from "@earendil-works/pi-durable";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { afterEach, expect, it, vi } from "vitest";
import { ask } from "../mocks/router.ts";
import {
  openKaeno,
  type KaenoExtension,
} from "../../src/core/application/index.ts";
import {
  CalDavClient,
  ICLOUD_TOOLS,
  MailClient,
  icloudExtension,
} from "../../src/extensions/icloud/index.ts";

const TIMEZONE = `BEGIN:VTIMEZONE
TZID:Europe/Berlin
BEGIN:STANDARD
DTSTART:19701025T030000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:19700329T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
END:DAYLIGHT
END:VTIMEZONE`;

function calendar(body: string): string {
  return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:test\r\n${TIMEZONE}\r\n${body}\r\nEND:VCALENDAR`.replace(
    /\r?\n/g,
    "\r\n",
  );
}

const standup = calendar(`BEGIN:VEVENT
UID:standup
DTSTART;TZID=Europe/Berlin:20261102T100000
DTEND;TZID=Europe/Berlin:20261102T103000
RRULE:FREQ=WEEKLY;BYDAY=MO,WE
EXDATE;TZID=Europe/Berlin:20261118T100000
SUMMARY:Standup
END:VEVENT
BEGIN:VEVENT
UID:standup
RECURRENCE-ID;TZID=Europe/Berlin:20261116T100000
DTSTART;TZID=Europe/Berlin:20261116T140000
DTEND;TZID=Europe/Berlin:20261116T150000
SUMMARY:Standup (moved)
END:VEVENT`);

const offsite = calendar(`BEGIN:VEVENT
UID:offsite
DTSTART;VALUE=DATE:20261119
DTEND;VALUE=DATE:20261120
SUMMARY:Offsite
TRANSP:TRANSPARENT
END:VEVENT
BEGIN:VEVENT
UID:dentist
DTSTART:20261117T120000Z
DTEND:20261117T130000Z
SUMMARY:Dentist
LOCATION:Main St 1
ORGANIZER:mailto:clinic@example.com
ATTENDEE;PARTSTAT=ACCEPTED:mailto:owner@icloud.com
END:VEVENT
BEGIN:VEVENT
UID:cancelled
DTSTART:20261117T150000Z
DTEND:20261117T160000Z
SUMMARY:Cancelled sync
STATUS:CANCELLED
END:VEVENT`);

const todos = calendar(`BEGIN:VTODO
UID:taxes
SUMMARY:File taxes
DUE;VALUE=DATE:20261130
PRIORITY:1
DESCRIPTION:Use the new form
END:VTODO
BEGIN:VTODO
UID:milk
SUMMARY:Buy milk
STATUS:COMPLETED
COMPLETED:20261110T080000Z
END:VTODO
BEGIN:VTODO
UID:call
SUMMARY:Call Ann
DUE:20261117T090000Z
PRIORITY:5
END:VTODO`);

function escape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function multistatus(
  rows: { href: string; prop: string; status?: number }[],
): string {
  return `<?xml version="1.0" encoding="UTF-8"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${rows
    .map(
      ({ href, prop, status = 200 }) =>
        `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${prop}</d:prop><d:status>HTTP/1.1 ${status} OK</d:status></d:propstat></d:response>`,
    )
    .join("")}</d:multistatus>`;
}

function collection(
  href: string,
  name: string,
  component: string,
  write = true,
) {
  return {
    href,
    prop: `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>${name}</d:displayname><d:current-user-privilege-set><d:privilege><d:read/></d:privilege>${write ? "<d:privilege><d:write/></d:privilege>" : ""}</d:current-user-privilege-set><c:supported-calendar-component-set><c:comp name="${component}"/></c:supported-calendar-component-set>`,
  };
}

function caldav(
  options: { home?: string; failing?: string } = {},
): typeof globalThis.fetch {
  const home =
    options.home ?? "https://p42-caldav.icloud.com:443/123/calendars/";
  return vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input));
    const body = String(init?.body ?? "");
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("authorization")).toBe(
      `Basic ${Buffer.from("owner@icloud.com:app-pass").toString("base64")}`,
    );
    function xml(text: string): Response {
      return new Response(text, { status: 207 });
    }
    if (
      init?.method === "PROPFIND" &&
      body.includes("current-user-principal")
    ) {
      return xml(
        multistatus([
          {
            href: "/",
            prop: "<d:current-user-principal><d:href>/123/principal/</d:href></d:current-user-principal>",
          },
        ]),
      );
    }
    if (init?.method === "PROPFIND" && body.includes("calendar-home-set")) {
      return xml(
        multistatus([
          {
            href: "/123/principal/",
            prop: `<c:calendar-home-set><d:href>${home}</d:href></c:calendar-home-set>`,
          },
        ]),
      );
    }
    if (init?.method === "PROPFIND") {
      return xml(
        multistatus([
          {
            href: "/123/calendars/",
            prop: "<d:resourcetype><d:collection/></d:resourcetype>",
          },
          collection("/123/calendars/home/", "Home", "VEVENT"),
          collection("/123/calendars/shared/", "Family", "VEVENT", false),
          collection("/123/calendars/tasks/", "Errands", "VTODO"),
          {
            href: "/123/calendars/inbox/",
            prop: "<d:resourcetype><d:collection/><c:schedule-inbox/></d:resourcetype>",
          },
        ]),
      );
    }
    if (url.pathname === options.failing) {
      return new Response("boom", { status: 500 });
    }
    const data = {
      "/123/calendars/home/": [standup],
      "/123/calendars/shared/": [offsite],
      "/123/calendars/tasks/": [todos],
    }[url.pathname];
    expect(body).toContain(
      url.pathname.endsWith("tasks/") ? 'name="VTODO"' : 'name="VEVENT"',
    );
    return xml(
      multistatus(
        (data ?? []).map((ics, index) => ({
          href: `${url.pathname}${index}.ics`,
          prop: `<d:getetag>"${index}"</d:getetag><c:calendar-data>${escape(ics)}</c:calendar-data>`,
        })),
      ),
    );
  });
}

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

function icloud(
  fetch: typeof globalThis.fetch,
  mail = new MailClient({ user: "owner@icloud.com", pass: "app-pass" }),
) {
  return icloudExtension({
    mail,
    calendar: new CalDavClient(
      { user: "owner@icloud.com", pass: "app-pass" },
      fetch,
    ),
    timeZone: "Europe/Berlin",
  });
}

it("registers every tool as read-only and safe to replay", () => {
  const extension = icloud(caldav());
  expect(extension.readOnlyTools).toEqual([...ICLOUD_TOOLS]);
  for (const tool of extension.durable.tools ?? []) {
    expect(tool.replay).toBe("safe");
  }
});

it("separates calendars from reminder lists", async () => {
  const extension = icloud(caldav());
  expect(await call(extension, "icloud_calendar_list", {})).toEqual([
    {
      name: "Home",
      id: "https://p42-caldav.icloud.com/123/calendars/home/",
      writable: true,
    },
    {
      name: "Family",
      id: "https://p42-caldav.icloud.com/123/calendars/shared/",
      writable: false,
    },
  ]);
  expect(await call(extension, "icloud_reminder_lists", {})).toEqual([
    {
      name: "Errands",
      id: "https://p42-caldav.icloud.com/123/calendars/tasks/",
    },
  ]);
});

it("expands recurring events with moved and excluded occurrences in the owner's time zone", async () => {
  const result = await call(icloud(caldav()), "icloud_calendar_events", {
    start: "2026-11-16",
    end: "2026-11-20",
  });
  expect(result.coverage).toEqual({
    timeZone: "Europe/Berlin",
    calendars: ["Home", "Family"],
    failed: [],
    complete: true,
  });
  expect(result.events).toMatchObject([
    {
      title: "Standup (moved)",
      start: "2026-11-16T14:00:00+01:00",
      end: "2026-11-16T15:00:00+01:00",
      allDay: false,
      busy: true,
    },
    {
      title: "Dentist",
      start: "2026-11-17T13:00:00+01:00",
      end: "2026-11-17T14:00:00+01:00",
      allDay: false,
      busy: true,
    },
    {
      title: "Cancelled sync",
      start: "2026-11-17T16:00:00+01:00",
      end: "2026-11-17T17:00:00+01:00",
      allDay: false,
      busy: false,
    },
    {
      title: "Offsite",
      start: "2026-11-19",
      end: "2026-11-20",
      allDay: true,
      busy: false,
    },
  ]);
  expect(result.events[0]).toMatchObject({
    uid: "standup",
    recurrenceId: "2026-11-16T10:00:00",
    calendar: "Home",
  });
  expect(result.events[1]).toMatchObject({
    location: "Main St 1",
    organizer: "clinic@example.com",
    attendees: [{ email: "owner@icloud.com", status: "ACCEPTED" }],
  });
});

it("finds free working-hour slots around busy events only", async () => {
  const result = await call(icloud(caldav()), "icloud_calendar_free", {
    start: "2026-11-16",
    end: "2026-11-17",
    durationMinutes: 60,
  });
  expect(result.slots).toEqual([
    { start: "2026-11-16T09:00:00+01:00", end: "2026-11-16T14:00:00+01:00" },
    { start: "2026-11-16T15:00:00+01:00", end: "2026-11-16T18:00:00+01:00" },
    { start: "2026-11-17T09:00:00+01:00", end: "2026-11-17T13:00:00+01:00" },
    { start: "2026-11-17T14:00:00+01:00", end: "2026-11-17T18:00:00+01:00" },
  ]);
});

it("reports an unreadable calendar as missing coverage, never as free time", async () => {
  const result = await call(
    icloud(caldav({ failing: "/123/calendars/shared/" })),
    "icloud_calendar_free",
    { start: "2026-11-17", end: "2026-11-17", durationMinutes: 30 },
  );
  expect(result.coverage).toMatchObject({
    calendars: ["Home"],
    failed: ["Family"],
    complete: false,
  });
});

it("lists open reminders by due date with priority and notes", async () => {
  const result = await call(icloud(caldav()), "icloud_reminders", {});
  expect(result.reminders).toMatchObject([
    {
      title: "Call Ann",
      due: "2026-11-17T10:00:00+01:00",
      priority: "medium",
      completed: false,
      calendar: "Errands",
    },
    {
      title: "File taxes",
      due: "2026-11-30",
      priority: "high",
      completed: false,
      calendar: "Errands",
    },
  ]);
  const all = await call(icloud(caldav()), "icloud_reminders", {
    includeCompleted: true,
  });
  expect(all.total).toBe(3);
});

it("refuses CalDAV destinations outside iCloud", async () => {
  await expect(
    call(
      icloud(caldav({ home: "https://evil.example/123/calendars/" })),
      "icloud_calendar_list",
      {},
    ),
  ).rejects.toThrow("Refusing CalDAV destination evil.example");
});

const sockets = new Set<Socket>();
afterEach(() => {
  for (const socket of sockets) {
    socket.destroy();
  }
  sockets.clear();
});

const MESSAGE = [
  "From: Ann <ann@example.com>",
  "To: Owner <owner@icloud.com>",
  "Subject: Lunch?",
  "Date: Mon, 16 Nov 2026 10:00:00 +0000",
  "Message-ID: <m7@example.com>",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "Can you do Thursday? Please confirm by Wednesday.",
  "",
].join("\r\n");

function envelope(uid: number, seq: number, flags: string): string {
  return `* ${seq} FETCH (UID ${uid} FLAGS (${flags}) INTERNALDATE "16-Nov-2026 10:00:00 +0000" ENVELOPE ("Mon, 16 Nov 2026 10:00:00 +0000" "Lunch? ${uid}" (("Ann" NIL "ann" "example.com")) (("Ann" NIL "ann" "example.com")) (("Ann" NIL "ann" "example.com")) (("Owner" NIL "owner" "icloud.com")) NIL NIL NIL "<m${uid}@example.com>"))\r\n`;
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

it("reads mail only through EXAMINE and BODY.PEEK, newest first with paging", async () => {
  const server = await imap();
  const mail = new MailClient(
    { user: "owner@icloud.com", pass: "app-pass" },
    { host: "127.0.0.1", port: server.port, secure: false },
  );
  try {
    const extension = icloud(caldav(), mail);
    const search = await call(extension, "icloud_mail_search", {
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
    const message = await call(extension, "icloud_mail_read", {
      mailbox: "INBOX",
      uid: 7,
    });
    expect(message).toMatchObject({
      subject: "Lunch?",
      from: ["Ann <ann@example.com>"],
      read: false,
      text: "Can you do Thursday? Please confirm by Wednesday.",
    });
    const mailboxes = await call(extension, "icloud_mail_mailboxes", {});
    expect(mailboxes).toEqual([
      { mailbox: "INBOX", specialUse: "\\Inbox", messages: 3, unread: 1 },
      {
        mailbox: "Sent Messages",
        specialUse: "\\Sent",
        messages: 3,
        unread: 1,
      },
    ]);
    const thread = await call(extension, "icloud_mail_thread", {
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
