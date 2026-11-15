import { githubChannel } from "../../channels/github/index.ts";
import {
  githubExtension,
  loadGitHubConfiguration,
} from "../../extensions/github/index.ts";
import type { InstalledExtension } from "../../extensions/contributions/index.ts";
import type { KaenoChannel } from "../../core/application/index.ts";
import type { WebhookSource } from "../../channels/webhooks/index.ts";

/** The only place connecting channel semantics to authenticated extension transport. */
export async function loadGitHub(path?: string): Promise<{
  extension: InstalledExtension;
  channel?: KaenoChannel;
  webhooks?: { port: number; source: WebhookSource };
}> {
  if (!path) {
    return { extension: githubExtension() };
  }
  const extension = await loadGitHubConfiguration(path);
  if (!extension.conversation) {
    return { extension };
  }
  const channel = githubChannel(extension.conversation);
  return {
    extension,
    channel,
    webhooks: { port: extension.conversation.port, source: channel.source },
  };
}
