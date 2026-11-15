// Standalone feasibility boundaries only; no Kaeno tools or lifecycle registration.
export { run, configuration } from "./feasibility.ts";
export { davUrl, isPublic, publicAddress } from "./network.ts";
export { probeCalendar, parseDav, transport } from "./calendar.ts";
export type { DavTransport } from "./calendar.ts";
export { probeMail } from "./mail.ts";
