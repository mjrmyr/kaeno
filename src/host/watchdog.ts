import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { Watchdog, WatchdogStore } from "../extensions/watchdog/index.ts";

// No imports of main host, main store, WORK, owner credentials or native extensions.
const token = z.string().min(32).parse(process.env.KAENO_SUPERVISION_TOKEN);
if (token === process.env.KAENO_TOKEN) {
  throw new Error("Supervision must not use owner credential");
}
const endpoint = z.url().parse(process.env.KAENO_WATCHDOG_MAIN_URL);
const sink = process.env.KAENO_WATCHDOG_SINK_URL
  ? z.url().parse(process.env.KAENO_WATCHDOG_SINK_URL)
  : undefined;
const database = new DatabaseSync(
  z.string().min(1).parse(process.env.KAENO_WATCHDOG_DB),
);
const store = new WatchdogStore(database);
const interval = z.coerce
  .number()
  .int()
  .min(100)
  .max(300_000)
  .parse(process.env.KAENO_WATCHDOG_INTERVAL_MS ?? 30_000);
const watchdog = new Watchdog({
  store,
  read: async () => {
    const response = await fetch(new URL("/v1/snapshot", endpoint), {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      throw new Error("Main unavailable");
    }
    const text = await response.text();
    if (text.length > 128_000) {
      throw new Error("Snapshot too large");
    }
    return JSON.parse(text);
  },
  notify: async (incident, deliveryKey) => {
    const notice = {
      deliveryKey,
      symptom: incident.key,
      firstSeen: incident.firstSeen,
      lastSeen: incident.lastSeen,
      explanation:
        "Supervision endpoint failed in consecutive windows. Cause unknown; no repair authorized.",
    };
    if (!sink) {
      // Structured stderr is independent of router delivery; operators collect it.
      console.error(JSON.stringify(notice));
      return;
    }
    const response = await fetch(sink, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": deliveryKey,
      },
      body: JSON.stringify(notice),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      throw new Error("Operations sink unavailable");
    }
    await response.body?.cancel();
  },
});
let stopped = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    stopped = true;
  });
}
try {
  while (!stopped) {
    await watchdog.scan();
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
} finally {
  database.close();
}
