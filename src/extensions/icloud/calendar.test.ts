import { describe, it, expect, vi } from "vitest";
import { davUrl, isPublic, publicAddress } from "./index.ts";
import type { LookupAddress } from "node:dns";
const dnsMocks = vi.hoisted(() => ({
  lookup: vi.fn<() => Promise<LookupAddress[]>>(),
}));
vi.mock("node:dns/promises", () => ({ lookup: dnsMocks.lookup }));
import {
  type DavTransport,
  parseDav,
  probeCalendar,
  transport,
} from "./index.ts";
import { configuration } from "./index.ts";
function multi(prop: string): string {
  return `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>/home/cal/</d:href><d:propstat><d:prop>${prop}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`;
}
const selection = {
  calendar: "https://p01-caldav.icloud.com/home/cal/",
  start: "20260101T000000Z",
  end: "20260102T000000Z",
};
describe("DAV feasibility boundaries", () => {
  it.each([
    "http://caldav.icloud.com/",
    "https://evil.com/",
    "https://p1-caldav.icloud.com/",
    "https://p123-caldav.icloud.com/",
    "https://127.0.0.1/",
    "https://caldav.icloud.com.evil/",
    "https://user:secret@caldav.icloud.com/",
    "https://caldav.icloud.com:444/",
    "https://caldav.icloud.com/?secret=x",
  ])("rejects destination %s", (url) => expect(() => davUrl(url)).toThrow());
  it.each([
    "127.0.0.1",
    "10.0.0.1",
    "169.254.169.254",
    "192.168.1.1",
    "::1",
    "::ffff:127.0.0.1",
    "fc00::1",
    "fe80::1",
    "0.0.0.0",
    "224.0.0.1",
  ])("rejects nonpublic %s", (ip) => expect(isPublic(ip)).toBe(false));
  it("rejects mixed private DNS before request", async () => {
    dnsMocks.lookup.mockResolvedValue([
      { address: "1.1.1.1", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]);
    await expect(publicAddress("caldav.icloud.com")).rejects.toThrow();
    await expect(
      transport({ user: "private", pass: "secret" })(
        davUrl("/"),
        "PROPFIND",
        "",
        "0",
        AbortSignal.timeout(100),
      ),
    ).rejects.toThrow();
  });
  it.each([
    '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///secret">]><x>&e;</x>',
    '<!ENTITY x "x"><x/>',
    "<x>",
    "<x>".repeat(34) + "</x>".repeat(34),
    "x".repeat(1048577),
  ])("rejects malicious XML", (xml) => expect(() => parseDav(xml)).toThrow());
  it("discovers only allowed targets, selected calendar and bounded REPORT; sanitized output", async () => {
    const send = vi
      .fn<DavTransport>()
      .mockResolvedValueOnce(
        multi(
          "<d:current-user-principal><d:href>https://p01-caldav.icloud.com/principal/SECRET</d:href></d:current-user-principal>",
        ),
      )
      .mockResolvedValueOnce(
        multi(
          "<c:calendar-home-set><d:href>/home/</d:href></c:calendar-home-set>",
        ),
      )
      .mockResolvedValueOnce(
        multi(
          "<d:resourcetype><c:calendar/></d:resourcetype><d:current-user-privilege-set><d:privilege><d:read/></d:privilege></d:current-user-privilege-set>",
        ),
      )
      .mockResolvedValueOnce(
        multi("<c:calendar-data>SECRET BODY</c:calendar-data>"),
      );
    const result = await probeCalendar(selection, send);
    expect(send.mock.calls.map((call) => call[1])).toEqual([
      "PROPFIND",
      "PROPFIND",
      "PROPFIND",
      "REPORT",
    ]);
    expect(send.mock.calls[3][2]).toContain('start="20260101T000000Z"');
    expect(result.privileges).toEqual({
      read: true,
      write: false,
      known: true,
    });
    expect(JSON.stringify(result)).not.toMatch(/SECRET|icloud|home|BODY/);
  });
  it("rejects discovered malicious URLs and missing selected calendar", async () => {
    const send = vi
      .fn<DavTransport>()
      .mockResolvedValue(
        multi(
          "<d:current-user-principal><d:href>https://evil.com/secret</d:href></d:current-user-principal>",
        ),
      );
    await expect(probeCalendar(selection, send)).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("bounds dates before networking including XML injection", async () => {
    const send = vi.fn<DavTransport>();
    await expect(
      probeCalendar({ ...selection, start: '"/><evil/>' }, send),
    ).rejects.toThrow();
    await expect(
      probeCalendar({ ...selection, end: "20270101T000000Z" }, send),
    ).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
  it("bounds response and calendar counts", async () => {
    expect(() =>
      parseDav("<multistatus>" + "<response/>".repeat(257) + "</multistatus>"),
    ).toThrow();
    const send = vi
      .fn<DavTransport>()
      .mockResolvedValueOnce(
        multi(
          "<current-user-principal><href>/principal/</href></current-user-principal>",
        ),
      )
      .mockResolvedValueOnce(
        multi("<calendar-home-set><href>/home/</href></calendar-home-set>"),
      )
      .mockResolvedValueOnce(
        "<multistatus>" + "<response/>".repeat(34) + "</multistatus>",
      );
    await expect(probeCalendar(selection, send)).rejects.toThrow(
      "calendar limit",
    );
    expect(send).toHaveBeenCalledTimes(3);
  });
  it("requires opt-in and refuses direct credential options", () => {
    expect(() => configuration([])).toThrow("opt-in");
    expect(() => configuration(["--opt-in", "--password", "SECRET"])).toThrow();
  });
});
it("rejects non-DAV documents even if well-formed", () => {
  expect(() => parseDav("<html/>")).toThrow("invalid response");
});
it("reports missing DAV property status as partial rather than empty availability", async () => {
  const send = vi
    .fn<DavTransport>()
    .mockResolvedValueOnce(
      multi(
        "<current-user-principal><href>/principal/</href></current-user-principal>",
      ),
    )
    .mockResolvedValueOnce(
      multi("<calendar-home-set><href>/home/</href></calendar-home-set>"),
    )
    .mockResolvedValueOnce(multi("<resourcetype><calendar/></resourcetype>"))
    .mockResolvedValueOnce(
      "<multistatus><response><status>HTTP/1.1 403 Forbidden</status></response></multistatus>",
    );
  const result = await probeCalendar(
    { ...selection, calendar: "https://caldav.icloud.com/home/cal/" },
    send,
  );
  expect(result.status).toBe("partial");
  expect(result.fullSync).toBe(false);
});
