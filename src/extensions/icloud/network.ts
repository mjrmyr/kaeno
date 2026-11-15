import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";

export function isPublic(address: string): boolean {
  try {
    return ipaddr.parse(address).range() === "unicast";
  } catch {
    return false;
  }
}
export async function publicAddress(
  host: string,
): Promise<{ address: string; family: 4 | 6 }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const results = await Promise.race([
    lookup(host, { all: true }),
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("DNS timeout")), 5000);
    }),
  ]).finally(() => clearTimeout(timer));
  if (!results.length || results.some((record) => !isPublic(record.address))) {
    throw new Error("destination rejected");
  }
  const first = results[0];
  if (first.family !== 4 && first.family !== 6) {
    throw new Error("destination rejected");
  }
  return { address: first.address, family: first.family };
}
export function davUrl(
  value: string,
  base = "https://caldav.icloud.com/",
): URL {
  const destination = new URL(value, base);
  if (
    destination.protocol !== "https:" ||
    !/^(caldav\.icloud\.com|p\d{2}-caldav\.icloud\.com)$/.test(
      destination.hostname,
    ) ||
    destination.port ||
    destination.username ||
    destination.password ||
    destination.search ||
    destination.hash
  ) {
    throw new Error("destination rejected");
  }
  return destination;
}
