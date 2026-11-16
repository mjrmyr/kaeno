import { XMLParser } from "fast-xml-parser";

const ROOT = "https://caldav.icloud.com/";
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) =>
    ["response", "propstat", "href", "privilege", "comp"].includes(name),
});

type Node = Record<string, unknown>;

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null;
}

function node(value: unknown): Node {
  return isNode(value) ? value : {};
}

function list(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value;
  }
  return value === undefined ? [] : [value];
}

function text(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  const inner = node(value)["#text"];
  return typeof inner === "string" ? inner : undefined;
}

export function davUrl(value: string, base = ROOT): URL {
  const url = new URL(value, base);
  if (
    url.protocol !== "https:" ||
    !/^(caldav\.icloud\.com|p\d{2}-caldav\.icloud\.com)$/.test(url.hostname) ||
    url.port ||
    url.username ||
    url.password
  ) {
    throw new Error(`Refusing CalDAV destination ${url.host}`);
  }
  return url;
}

export interface DavResponse {
  href: URL;
  props: Node;
}

export function parseMultistatus(xml: string, base: string): DavResponse[] {
  if (/<!\s*(DOCTYPE|ENTITY)/i.test(xml)) {
    throw new Error("CalDAV response declares a DTD");
  }
  const multistatus = node(node(parser.parse(xml)).multistatus);
  return list(multistatus.response).map((entry) => {
    const response = node(entry);
    const href = text(list(response.href)[0]);
    if (!href) {
      throw new Error("CalDAV response without href");
    }
    const props: Node = {};
    for (const propstat of list(response.propstat).map(node)) {
      if (/^HTTP\/\d(\.\d)? 200/.test(text(propstat.status) ?? "")) {
        Object.assign(props, node(propstat.prop));
      }
    }
    return { href: davUrl(href, base), props };
  });
}

export interface Collection {
  id: string;
  name: string;
  components: string[];
  writable: boolean;
}

export type DavFetch = typeof globalThis.fetch;

export class CalDavClient {
  private home: URL | undefined;

  private readonly credentials: { user: string; pass: string };
  private readonly send: DavFetch;

  constructor(
    credentials: { user: string; pass: string },
    send: DavFetch = globalThis.fetch,
  ) {
    this.credentials = credentials;
    this.send = send;
  }

  private async request(
    url: URL,
    method: "PROPFIND" | "REPORT",
    depth: "0" | "1",
    body: string,
    signal?: AbortSignal,
  ): Promise<DavResponse[]> {
    const response = await this.send(davUrl(url.href), {
      method,
      redirect: "error",
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(30_000)])
        : AbortSignal.timeout(30_000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.credentials.user}:${this.credentials.pass}`).toString("base64")}`,
        Depth: depth,
        "Content-Type": "application/xml; charset=utf-8",
      },
      body,
    });
    if (response.status === 401 || response.status === 403) {
      throw new Error(
        `iCloud CalDAV refused the credentials (HTTP ${response.status}); check the app-specific password`,
      );
    }
    if (response.status !== 207) {
      throw new Error(
        `iCloud CalDAV ${method} failed: HTTP ${response.status}`,
      );
    }
    const length = Number(response.headers.get("content-length") ?? 0);
    if (length > MAX_RESPONSE_BYTES) {
      throw new Error("iCloud CalDAV response too large");
    }
    const xml = await response.text();
    if (xml.length > MAX_RESPONSE_BYTES) {
      throw new Error("iCloud CalDAV response too large");
    }
    return parseMultistatus(xml, url.href);
  }

  private async calendarHome(signal?: AbortSignal): Promise<URL> {
    if (this.home) {
      return this.home;
    }
    const root = davUrl(ROOT);
    const [principal] = await this.request(
      root,
      "PROPFIND",
      "0",
      propfind("<d:current-user-principal/>"),
      signal,
    );
    const principalHref = text(
      list(node(principal?.props["current-user-principal"]).href)[0],
    );
    if (!principalHref) {
      throw new Error("iCloud CalDAV did not return a principal");
    }
    const principalUrl = davUrl(principalHref, root.href);
    const [home] = await this.request(
      principalUrl,
      "PROPFIND",
      "0",
      propfind("<c:calendar-home-set/>"),
      signal,
    );
    const homeHref = text(list(node(home?.props["calendar-home-set"]).href)[0]);
    if (!homeHref) {
      throw new Error("iCloud CalDAV did not return a calendar home");
    }
    this.home = davUrl(homeHref, principalUrl.href);
    return this.home;
  }

  async collections(signal?: AbortSignal): Promise<Collection[]> {
    const home = await this.calendarHome(signal);
    const rows = await this.request(
      home,
      "PROPFIND",
      "1",
      propfind(
        "<d:resourcetype/><d:displayname/><d:current-user-privilege-set/><c:supported-calendar-component-set/>",
      ),
      signal,
    );
    return rows
      .filter(({ props }) => "calendar" in node(props.resourcetype))
      .map(({ href, props }) => {
        const privileges = list(
          node(props["current-user-privilege-set"]).privilege,
        ).map(node);
        return {
          id: href.href,
          name: text(props.displayname) ?? href.pathname,
          components: list(node(props["supported-calendar-component-set"]).comp)
            .map((comp) => node(comp)["@_name"])
            .filter((name): name is string => typeof name === "string"),
          writable: privileges.some(
            (privilege) => "write" in privilege || "all" in privilege,
          ),
        };
      });
  }

  async objects(
    collection: Collection,
    component: "VEVENT" | "VTODO",
    range: { start: Date; end: Date } | undefined,
    signal?: AbortSignal,
  ): Promise<string[]> {
    const timeRange = range
      ? `<c:time-range start="${icalUtc(range.start)}" end="${icalUtc(range.end)}"/>`
      : "";
    const rows = await this.request(
      davUrl(collection.id),
      "REPORT",
      "1",
      `<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="${component}">${timeRange}</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`,
      signal,
    );
    return rows
      .map(({ props }) => text(props["calendar-data"]))
      .filter((data): data is string => data !== undefined);
  }
}

function propfind(props: string): string {
  return `<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>${props}</d:prop></d:propfind>`;
}

function icalUtc(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}
