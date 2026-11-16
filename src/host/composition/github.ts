import type { WebhookSource } from "../../channels/webhooks/index.ts";
import type { KaenoChannel } from "../../core/application/index.ts";
import type { InstalledExtension } from "../../extensions/contributions/index.ts";

/** Connects the GitHub conversation channel to the App transport when the configuration opts in. */
export async function loadGitHub(path?: string): Promise<{
  extension: InstalledExtension;
  channel?: KaenoChannel;
  webhooks?: { port: number; source: WebhookSource };
}> {
  const { githubExtension, loadGitHubConfiguration } =
    await import("../../extensions/github/index.ts");
  if (!path) {
    return { extension: githubExtension() };
  }
  const extension = await loadGitHubConfiguration(path);
  if (!extension.conversation) {
    return { extension };
  }
  const { githubChannel } = await import("../../channels/github/index.ts");
  const channel = githubChannel(extension.conversation);
  return {
    extension,
    channel,
    webhooks: { port: extension.conversation.port, source: channel.source },
  };
}
