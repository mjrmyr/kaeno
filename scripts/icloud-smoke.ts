import {
  expandEvents,
  loadICloudClients,
  parseReminders,
} from "../src/extensions/icloud/index.ts";

// Usage: node scripts/icloud-smoke.ts <icloud-config.json>
// Read-only: mailboxes open with EXAMINE and bodies are fetched with BODY.PEEK.
const path = process.argv[2] ?? process.env.KAENO_ICLOUD_CONFIG;
if (!path) {
  throw new Error("Usage: node scripts/icloud-smoke.ts <icloud-config.json>");
}
const { mail, calendar, timeZone } = await loadICloudClients(path);

async function step(name: string, run: () => Promise<unknown>): Promise<void> {
  try {
    console.log(`\n## ${name}`);
    console.log(JSON.stringify(await run(), null, 2));
  } catch (error) {
    console.log(
      `FAILED: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}

await step("Mailboxes", () => mail.mailboxes());
await step("Latest 3 in INBOX", async () => {
  const { total, messages } = await mail.search({ mailbox: "INBOX", limit: 3 });
  const newest = messages[0];
  const read = newest ? await mail.read("INBOX", newest.uid, 0) : undefined;
  return {
    total,
    subjects: messages.map(({ date, from, subject, read }) => ({
      date,
      from,
      subject,
      read,
    })),
    newestBodyChars: read?.totalChars,
    newestReadStateUnchanged: newest ? read?.read === newest.read : undefined,
  };
});
const collections = await calendar.collections().catch((error: unknown) => {
  console.log(`\n## CalDAV discovery\nFAILED: ${String(error)}`);
  process.exitCode = 1;
  return [];
});
await step("Calendars and reminder lists", async () =>
  collections.map(({ name, components, writable }) => ({
    name,
    components,
    writable,
  })),
);
await step("Events in the next 7 days", async () => {
  const window = {
    start: new Date(),
    end: new Date(Date.now() + 7 * 86_400_000),
  };
  const events = [];
  for (const collection of collections.filter((entry) =>
    entry.components.includes("VEVENT"),
  )) {
    for (const data of await calendar.objects(collection, "VEVENT", window)) {
      events.push(
        ...expandEvents(
          { calendar: collection.name, calendarId: collection.id },
          data,
          window,
          timeZone,
        ),
      );
    }
  }
  return events
    .sort((left, right) => left.startMs - right.startMs)
    .map(({ calendar: name, title, start, end, busy }) => ({
      calendar: name,
      title,
      start,
      end,
      busy,
    }));
});
await step("Open reminders", async () => {
  const lists = collections.filter((entry) =>
    entry.components.includes("VTODO"),
  );
  const reminders = [];
  for (const list of lists) {
    for (const data of await calendar.objects(list, "VTODO", undefined)) {
      reminders.push(
        ...parseReminders(
          { calendar: list.name, calendarId: list.id },
          data,
          timeZone,
        ),
      );
    }
  }
  return {
    lists: lists.map((list) => list.name),
    open: reminders
      .filter((reminder) => !reminder.completed)
      .map(({ calendar: list, title, due }) => ({ list, title, due })),
    completed: reminders.filter((reminder) => reminder.completed).length,
  };
});
