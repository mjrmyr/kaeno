import { interval } from "./bounds.ts";
import { request } from "node:https";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { davUrl, publicAddress } from "./network.ts";

const MAX_RESPONSE = 1024 * 1024;
const MAX_CALENDARS = 32;
const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  processEntities: false,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) =>
    ["response", "propstat", "href", "privilege", "comp"].includes(name),
});
interface Node {
  [key: string]: unknown;
}
function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null;
}
function object(value: unknown): Node {
  return isNode(value) ? value : {};
}
function array(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value;
  }
  if (value === undefined) {
    return [];
  }
  return [value];
}
export function parseDav(xml: string): Node[] {
  if (
    Buffer.byteLength(xml) > MAX_RESPONSE ||
    /<!\s*(DOCTYPE|ENTITY)/i.test(xml) ||
    XMLValidator.validate(xml) !== true
  ) {
    throw new Error("invalid response");
  }
  // Bound nesting before object traversal; no DTDs or entity expansion.
  let depth = 0;
  for (const tag of xml.matchAll(/<[^>]*>/g)) {
    if (/^<\//.test(tag[0])) {
      depth--;
    } else if (!/^<[!?]/.test(tag[0]) && !/\/>$/.test(tag[0])) {
      depth++;
    }
    if (depth > 32 || depth < 0) {
      throw new Error("invalid response");
    }
  }
  const document = object(parser.parse(xml));
  if (!("multistatus" in document)) {
    throw new Error("invalid response");
  }
  const responses = array(object(document.multistatus).response).map(object);
  if (responses.length > 256) {
    throw new Error("response limit");
  }
  return responses;
}
function properties(row: Node): Node {
  const out: Node = {};
  for (const ps of array(row.propstat).map(object)) {
    if (
      typeof ps.status === "string" &&
      /^HTTP\/\d(?:\.\d)? 200(?: |$)/.test(ps.status)
    ) {
      Object.assign(out, object(ps.prop));
    }
  }
  return out;
}
function href(value: unknown, base: string): URL {
  const values = array(object(value).href);
  if (values.length !== 1 || typeof values[0] !== "string") {
    throw new Error("discovery missing");
  }
  return davUrl(values[0], base);
}
export type DavTransport = (
  url: URL,
  method: "PROPFIND" | "REPORT",
  body: string,
  depth: "0" | "1",
  signal: AbortSignal,
) => Promise<string>;
export function transport(credentials: {
  user: string;
  pass: string;
}): DavTransport {
  return async (url, method, body, depth, signal) => {
    davUrl(url.href);
    const pin = await publicAddress(url.hostname);
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const req = request(
        url,
        {
          method,
          signal,
          agent: false,
          family: pin.family,
          rejectUnauthorized: true,
          lookup: (_hostname, _options, cb) =>
            cb(null, pin.address, pin.family),
          headers: {
            Authorization: `Basic ${Buffer.from(`${credentials.user}:${credentials.pass}`).toString("base64")}`,
            Depth: depth,
            "Content-Type": "application/xml; charset=utf-8",
            "Content-Length": Buffer.byteLength(body),
          },
        },
        (res) => {
          if (res.statusCode !== 207) {
            res.destroy();
            reject(new Error("request rejected"));
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_RESPONSE) {
              res.destroy(new Error("response limit"));
            } else {
              chunks.push(chunk);
            }
          });
          res.on("error", reject);
          res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        },
      );
      req.on("error", reject);
      req.setTimeout(10_000, () => req.destroy(new Error("timeout")));
      req.end(body);
    });
  };
}
function propfind(props: string): string {
  return `<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>${props}</d:prop></d:propfind>`;
}
export async function probeCalendar(
  selection: { calendar: string; start: string; end: string },
  send: DavTransport,
): Promise<CalendarReport> {
  interval(selection.start, selection.end);
  davUrl(selection.calendar);
  const signal = AbortSignal.timeout(45_000);
  let count = 0;
  async function call(
    url: URL,
    method: "PROPFIND" | "REPORT",
    body: string,
    depth: "0" | "1",
  ): Promise<Node[]> {
    if (++count > 4) {
      throw new Error("request limit");
    }
    signal.throwIfAborted();
    return parseDav(await send(url, method, body, depth, signal));
  }
  const root = davUrl("https://caldav.icloud.com/");
  const principalRows = await call(
    root,
    "PROPFIND",
    propfind("<d:current-user-principal/>"),
    "0",
  );
  if (principalRows.length !== 1) {
    throw new Error("discovery missing");
  }
  const principal = href(
    properties(principalRows[0])["current-user-principal"],
    root.href,
  );
  const homeRows = await call(
    principal,
    "PROPFIND",
    propfind("<c:calendar-home-set/>"),
    "0",
  );
  if (homeRows.length !== 1) {
    throw new Error("discovery missing");
  }
  const home = href(
    properties(homeRows[0])["calendar-home-set"],
    principal.href,
  );
  const rows = await call(
    home,
    "PROPFIND",
    propfind(
      "<d:resourcetype/><d:current-user-privilege-set/><c:supported-calendar-component-set/>",
    ),
    "1",
  );
  if (rows.length > MAX_CALENDARS + 1) {
    throw new Error("calendar limit");
  }
  const calendars = rows.filter(
    (row) => "calendar" in object(properties(row).resourcetype),
  );
  const selected = davUrl(selection.calendar);
  const row = calendars.find(
    (row) => href(row, home.href).href === selected.href,
  );
  if (!row) {
    throw new Error("selected calendar missing");
  }
  const props = properties(row);
  const privileges = array(
    object(props["current-user-privilege-set"]).privilege,
  ).map(object);
  const report = `<component:calendar-query xmlns:d="DAV:" xmlns:component="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><component:calendar-data/></d:prop><component:filter><component:comp-filter name="VCALENDAR"><component:comp-filter name="VEVENT"><component:time-range start="${selection.start}" end="${selection.end}"/></component:comp-filter></component:comp-filter></component:filter></component:calendar-query>`;
  const events = await call(selected, "REPORT", report, "1");
  const partial = events.some((row) => {
    const statuses = array(row.propstat).map(
      (propertyStatus) => object(propertyStatus).status,
    );
    return (
      statuses.length === 0 ||
      statuses.some(
        (status) =>
          typeof status !== "string" ||
          !/^HTTP\/\d(?:\.\d)? 200(?: |$)/.test(status),
      )
    );
  });
  return {
    status: partial ? "partial" : "read-succeeded",
    coverage: "selected-interval-only",
    fullSync: false,
    calendarsDiscovered: calendars.length,
    resources: events.length,
    privileges: {
      read: privileges.some(
        (privilege) => "read" in privilege || "all" in privilege,
      ),
      write: privileges.some(
        (privilege) => "write" in privilege || "all" in privilege,
      ),
      known: privileges.length > 0,
    },
    components: {
      events: array(
        object(props["supported-calendar-component-set"]).comp,
      ).some((component) => object(component)["@_name"] === "VEVENT"),
    },
    recurrenceEvaluated: false,
  };
}

export interface CalendarReport {
  status: string;
  coverage: string;
  fullSync: boolean;
  calendarsDiscovered: number;
  resources: number;
  privileges: { read: boolean; write: boolean; known: boolean };
  components: { events: boolean };
  recurrenceEvaluated: boolean;
}
