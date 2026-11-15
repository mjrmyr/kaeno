import { expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  mail: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  calendar: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  transport: vi.fn<(...args: unknown[]) => unknown>(),
  open: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
}));
vi.mock("./mail.ts", () => ({ probeMail: mocks.mail }));
vi.mock("./calendar.ts", () => ({
  probeCalendar: mocks.calendar,
  transport: mocks.transport,
}));
vi.mock("node:fs/promises", () => ({ open: mocks.open }));
import { run } from "./index.ts";
it("never returns provider errors, identifiers or secrets on failures", async () => {
  const data = Buffer.from(
    JSON.stringify({ user: "sensitive-account", pass: "sensitive-password" }),
  );
  const close = vi.fn<() => void>();
  mocks.open.mockResolvedValue({
    stat: async () => ({
      isFile: () => true,
      size: data.length,
      mode: 0o600,
      uid: process.getuid?.(),
    }),
    read: async (buffer: Buffer) => {
      data.copy(buffer);
      return { bytesRead: data.length };
    },
    close,
  });
  const error = new Error(
    "sensitive-password sensitive-account https://caldav.icloud.com/private BODY",
  );
  mocks.mail.mockRejectedValue(error);
  mocks.calendar.mockRejectedValue(error);
  const report = await run([
    "--opt-in",
    "--secret-file",
    "/operator/secret",
    "--mailbox",
    "private-box",
    "--uid",
    "1",
    "--max-bytes",
    "64",
    "--calendar",
    "https://caldav.icloud.com/private",
    "--start",
    "20260101T000000Z",
    "--end",
    "20260102T000000Z",
  ]);
  expect(report.mail).toEqual({ status: "failed", coverage: "missing" });
  expect(report.calendar).toEqual({ status: "failed", coverage: "missing" });
  expect(JSON.stringify(report)).not.toMatch(/sensitive|private|BODY|https/);
  expect(close).toHaveBeenCalled();
});
it("opt-in fails before reading secrets or invoking services", async () => {
  await expect(run([])).rejects.toThrow("opt-in required");
  expect(mocks.open).not.toHaveBeenCalled();
  expect(mocks.mail).not.toHaveBeenCalled();
});
