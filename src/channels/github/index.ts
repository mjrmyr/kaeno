export { githubChannel } from "./github.ts";
export { githubAdapter } from "./events.ts";
export { githubConversationAdapter, githubContextSchema } from "./identity.ts";
export type { GitHubIdentityConfiguration } from "./identity.ts";
export { githubTargetSchema } from "./ports.ts";
export type {
  GitHubTarget,
  GitHubConversationTransport,
  GitHubPublicationAdoption,
} from "./ports.ts";
