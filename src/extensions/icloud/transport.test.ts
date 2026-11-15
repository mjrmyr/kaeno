import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
interface MockOptions {
  rejectUnauthorized: boolean;
  agent: boolean;
  lookup: (
    host: string,
    options: object,
    callback: (error: Error | null, address: string, family: number) => void,
  ) => void;
}
const mocks = vi.hoisted(() => ({
  request:
    vi.fn<
      (
        url: URL,
        options: MockOptions,
        callback: (response: EventEmitter) => void,
      ) => EventEmitter
    >(),
  address: vi.fn<() => Promise<{ address: string; family: 4 | 6 }>>(),
}));
vi.mock("node:https", () => ({ request: mocks.request }));
vi.mock("./network.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./network.ts")>()),
  publicAddress: mocks.address,
}));
import { transport } from "./index.ts";
import { davUrl } from "./index.ts";
it("pins public DNS into TLS lookup, retains hostname verification and does not follow redirects", async () => {
  mocks.address.mockResolvedValue({ address: "1.1.1.1", family: 4 });
  const res = Object.assign(new EventEmitter(), {
    statusCode: 302,
    destroy: vi.fn<() => void>(),
  });
  const req = Object.assign(new EventEmitter(), {
    setTimeout: vi.fn<() => void>(),
    end: vi.fn<() => void>(),
    destroy: vi.fn<() => void>(),
  });
  mocks.request.mockImplementation((_url, options, callback) => {
    queueMicrotask(() => callback(res));
    expect(options.rejectUnauthorized).toBe(true);
    expect(options.agent).toBe(false);
    const cb =
      vi.fn<(error: Error | null, address: string, family: number) => void>();
    options.lookup("caldav.icloud.com", {}, cb);
    expect(cb).toHaveBeenCalledWith(null, "1.1.1.1", 4);
    return req;
  });
  await expect(
    transport({ user: "private", pass: "private" })(
      davUrl("/"),
      "PROPFIND",
      "",
      "0",
      AbortSignal.timeout(1000),
    ),
  ).rejects.toThrow("request rejected");
  expect(mocks.request).toHaveBeenCalledTimes(1);
  expect(res.destroy).toHaveBeenCalled();
});
it("destroys oversized streaming responses", async () => {
  mocks.address.mockResolvedValue({ address: "1.1.1.1", family: 4 });
  const res = Object.assign(new EventEmitter(), {
    statusCode: 207,
    destroy: vi.fn<(error: Error) => boolean>((error): boolean =>
      res.emit("error", error),
    ),
  });
  const req = Object.assign(new EventEmitter(), {
    setTimeout: vi.fn<() => void>(),
    end: vi.fn<() => void>(),
    destroy: vi.fn<() => void>(),
  });
  mocks.request.mockImplementation((_url, _options, callback) => {
    queueMicrotask(() => {
      callback(res);
      res.emit("data", Buffer.alloc(1048577));
    });
    return req;
  });
  await expect(
    transport({ user: "private", pass: "private" })(
      davUrl("/"),
      "REPORT",
      "",
      "1",
      AbortSignal.timeout(1000),
    ),
  ).rejects.toThrow("response limit");
  expect(res.destroy).toHaveBeenCalled();
});
