import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import type { AgentExtension } from "../contributions/index.ts";
import { GitHubClient } from "./client.ts";
import {
  githubConversationTransport,
  type ConversationTransport,
} from "./conversation.ts";
import { githubExtension } from "./extension.ts";

const id = z.number().int().positive().safe();
const conversationSchema = z
  .object({
    ownerId: id,
    botId: id,
    botLogin: z.string().regex(/^[A-Za-z0-9_-]+(?:\[bot\])?$/),
    repositoryIds: z.array(id).min(1),
    webhookSecretFile: z.string().min(1),
    port: z.number().int().min(1).max(65535),
  })
  .strict()
  .refine(
    (value) => value.ownerId !== value.botId,
    "Owner and bot must be different accounts",
  );
const configSchema = z
  .object({
    appId: z.string().regex(/^\d+$/),
    privateKeyFile: z.string().min(1),
    installationId: id,
    conversation: conversationSchema.optional(),
  })
  .strict();

export interface GitHubConversationConfiguration {
  installationId: number;
  repositoryIds: readonly number[];
  ownerId: number;
  botId: number;
  botLogin: string;
  port: number;
  secret: string;
  transport: ConversationTransport;
}
export type ConfiguredGitHub = AgentExtension & {
  conversation?: GitHubConversationConfiguration;
};

/** Optional owner-controlled CLI composition. No core or Markdown GitHub configuration. */
export async function loadGitHubConfiguration(
  path: string,
): Promise<ConfiguredGitHub> {
  const absolute = resolve(path);
  const config = configSchema.parse(
    JSON.parse(await readFile(absolute, "utf8")),
  );
  const privateKey = await readFile(
    resolve(dirname(absolute), config.privateKeyFile),
    "utf8",
  );
  const extension = githubExtension({
    appId: config.appId,
    privateKey,
    installationId: config.installationId,
    conversation: config.conversation !== undefined,
  });
  if (!config.conversation) {
    return extension;
  }
  const { webhookSecretFile, ...conversation } = config.conversation;
  const secret = (
    await readFile(resolve(dirname(absolute), webhookSecretFile), "utf8")
  ).trim();
  if (secret.length < 32) {
    throw new Error("GitHub webhook secret must be at least 32 characters");
  }
  return {
    ...extension,
    conversation: {
      ...conversation,
      installationId: config.installationId,
      secret,
      transport: githubConversationTransport({
        client: new GitHubClient({ appId: config.appId, privateKey }),
        installationId: config.installationId,
        repositoryIds: conversation.repositoryIds,
        botId: conversation.botId,
      }),
    },
  };
}
