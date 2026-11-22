import type { WebhookSource } from "../../channels/webhooks/index.ts";
import type { KaenoChannel } from "../../core/application/index.ts";
import type { InstalledExtension } from "../../extensions/contributions/index.ts";
import type { GitHubEndpoints } from "../../extensions/github/index.ts";

export async function loadGitHub(
  path: string | undefined,
  endpoints: GitHubEndpoints,
  secret: () => string | undefined,
): Promise<{
  extension: InstalledExtension;
  channel?: KaenoChannel;
  webhooks?: { port: number; source: WebhookSource };
}> {
  const { githubExtension, loadGitHubConfiguration } =
    await import("../../extensions/github/index.ts");
  if (!path) {
    return { extension: githubExtension() };
  }
  const extension = await loadGitHubConfiguration(path, endpoints);
  const { githubChannel } = await import("../../channels/github/index.ts");
  const channel = githubChannel({ ...extension.conversation, secret });
  return {
    extension,
    channel,
    webhooks: { port: extension.conversation.port, source: channel.source },
  };
}
