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
  const conversation = await loadGitHubConfiguration(path, endpoints);
  const { githubChannel } = await import("../../channels/github/index.ts");
  const channel = githubChannel({ ...conversation, secret });
  return {
    extension: githubExtension(),
    channel,
    webhooks: { port: conversation.port, source: channel.source },
  };
}
