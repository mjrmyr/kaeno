import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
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
    port: z.number().int().min(1).max(65535),
  })
  .strict()
  .refine(
    (value) => value.ownerId !== value.botId,
    "Owner and bot must be different accounts",
  );

export interface GitHubConversationConfiguration {
  ownerId: number;
  botId: number;
  botLogin: string;
  port: number;
  transport: ConversationTransport;
}
export type ConfiguredGitHub = AgentExtension & {
  conversation: GitHubConversationConfiguration;
};

export async function loadGitHubConfiguration(
  path: string,
  endpoints: GitHubEndpoints,
): Promise<ConfiguredGitHub> {
  const conversation = configSchema.parse(
    JSON.parse(await readFile(resolve(path), "utf8")),
  );
  return {
    ...githubExtension({ endpoints }),
    conversation: {
      ...conversation,
      transport: githubConversationTransport({
        client: new GitHubClient({ endpoints }),
        botId: conversation.botId,
      }),
    },
  };
}
