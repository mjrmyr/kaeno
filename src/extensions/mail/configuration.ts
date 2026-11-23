import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import type { KaenoExtension } from "../../core/application/index.ts";
import { MailClient } from "./client.ts";
import { mailExtension } from "./extension.ts";

const configSchema = z
  .object({
    host: z.string().min(1),
    port: z.number().int().min(1).max(65_535).default(993),
    user: z.string().min(1),
    passwordFile: z.string().min(1),
  })
  .strict();

export async function loadMailClient(path: string): Promise<MailClient> {
  const absolute = resolve(path);
  const config = configSchema.parse(
    JSON.parse(await readFile(absolute, "utf8")),
  );
  const pass = (
    await readFile(resolve(dirname(absolute), config.passwordFile), "utf8")
  ).trim();
  if (!pass) {
    throw new Error("Mail passwordFile is empty");
  }
  return new MailClient(
    { user: config.user, pass },
    { host: config.host, port: config.port, secure: true },
  );
}

export async function loadMailConfiguration(
  path: string,
): Promise<KaenoExtension> {
  return mailExtension(await loadMailClient(path));
}
