import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { diagnosticServer, WatchdogStore } from "./index.ts";
it("serves independent authenticated read-only receipts and explicit unavailable repair capabilities", async () => {
  const db = new DatabaseSync(":memory:");
  const store = new WatchdogStore(db);
  store.observe("main-unreachable", 1);
  const token = "d".repeat(40);
  const server = diagnosticServer(store, token);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("No address");
  }
  const origin = `http://127.0.0.1:${address.port}`;
  const headers = { authorization: `Bearer ${token}` };
  try {
    expect((await fetch(`${origin}/v1/incidents`)).status).toBe(401);
    expect(
      await (await fetch(`${origin}/v1/incidents`, { headers })).json(),
    ).toMatchObject({ items: [{ key: "main-unreachable" }] });
    expect(
      await (await fetch(`${origin}/v1/capabilities`, { headers })).json(),
    ).toMatchObject({
      interruptAssignment: { kind: "unavailable" },
      restartHost: { kind: "unavailable" },
    });
    expect(
      (await fetch(`${origin}/v1/actions`, { method: "POST", headers })).status,
    ).toBe(405);
    expect(
      (await fetch(`${origin}/v1/incidents?limit=1000`, { headers })).status,
    ).toBe(400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});
