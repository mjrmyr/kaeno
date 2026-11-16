import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import type { KaenoExtension } from "../../core/application/index.ts";
import { CalDavClient } from "./dav.ts";
import { icloudExtension, type ICloudClients } from "./extension.ts";
import { MailClient } from "./mail.ts";
import { isTimeZone } from "./time.ts";

const configSchema = z
  .object({
    appleId: z.string().min(3),
    mailUser: z.string().min(1).optional(),
    passwordFile: z.string().min(1),
    timeZone: z.string().refine(isTimeZone, "Unknown IANA time zone"),
  })
  .strict();

export async function loadICloudClients(path: string): Promise<ICloudClients> {
  const absolute = resolve(path);
  const config = configSchema.parse(
    JSON.parse(await readFile(absolute, "utf8")),
  );
  const pass = (
    await readFile(resolve(dirname(absolute), config.passwordFile), "utf8")
  ).trim();
  if (!pass) {
    throw new Error("iCloud passwordFile is empty");
  }
  return {
    mail: new MailClient({ user: config.mailUser ?? config.appleId, pass }),
    calendar: new CalDavClient({ user: config.appleId, pass }),
    timeZone: config.timeZone,
  };
}

export async function loadICloudConfiguration(
  path: string,
): Promise<KaenoExtension> {
  return icloudExtension(await loadICloudClients(path));
}
