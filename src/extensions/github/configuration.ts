import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import type { AgentExtension } from "../contributions/index.ts";
import { GitHubClient, type GitHubEndpoints } from "./client.ts";
import {
  githubConversationTransport,
  type ConversationTransport,
} from "./conversation.ts";
import { githubExtension } from "./extension.ts";

const id = z.number().int().positive().safe();
const configSchema = z
  .object({
    ownerId: id,
    botId: id,
    botLogin: z.string().regex(/^[A-Za-z0-9_-]+$/),
    repositoryIds: z.array(id).min(1),
    webhookSecretFile: z.string().min(1),
    port: z.number().int().min(1).max(65535),
  })
  .strict()
  .refine(
    (value) => value.ownerId !== value.botId,
    "Owner and bot must be different accounts",
  );

export interface GitHubConversationConfiguration {
  repositoryIds: readonly number[];
  ownerId: number;
  botId: number;
  botLogin: string;
  port: number;
  secret: string;
  transport: ConversationTransport;
}
export type ConfiguredGitHub = AgentExtension & {
  conversation: GitHubConversationConfiguration;
};

export async function loadGitHubConfiguration(
  path: string,
  endpoints: GitHubEndpoints,
): Promise<ConfiguredGitHub> {
  const absolute = resolve(path);
  const { webhookSecretFile, ...conversation } = configSchema.parse(
    JSON.parse(await readFile(absolute, "utf8")),
  );
  const secret = (
    await readFile(resolve(dirname(absolute), webhookSecretFile), "utf8")
  ).trim();
  if (secret.length < 32) {
    throw new Error("GitHub webhook secret must be at least 32 characters");
  }
  return {
    ...githubExtension({ endpoints }),
    conversation: {
      ...conversation,
      secret,
      transport: githubConversationTransport({
        client: new GitHubClient({ endpoints }),
        repositoryIds: conversation.repositoryIds,
        botId: conversation.botId,
      }),
    },
  };
}
