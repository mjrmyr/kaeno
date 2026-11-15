import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { defineDoc, defineDocFamily } from "@earendil-works/pi-durable";
import type {
  Kaeno,
  ChannelDelivery,
  KaenoChannel,
  Stored,
} from "../../core/application/index.ts";
import type { WebhookSource } from "../webhooks/index.ts";
import {
  githubContextSchema,
  githubConversationAdapter,
  type GitHubIdentityConfiguration,
} from "./identity.ts";
import {
  githubTargetSchema,
  type GitHubConversationTransport,
  type GitHubTarget,
} from "./ports.ts";

interface Intent {
  target: GitHubTarget | null;
  text: string;
  status: "new" | "uncertain" | "delivered";
  receipt?: { externalId: string; url: string };
}
export const GitHubSend = defineDocFamily<Stored<Intent>, null>({
  kind: "kaeno.github-send",
  version: 1,
  scope: "session",
  family: true,
  initial: () => ({ target: null, text: "", status: "new" }),
});
const Aliases = defineDoc<
  Stored<{
    names: Record<string, number>;
    repositories: Record<string, string>;
  }>
>({
  kind: "kaeno.github-aliases",
  version: 1,
  scope: "session",
  initial: () => ({ names: {}, repositories: {} }),
});
// Per-run high-water mark survives redelivery, restart, and out-of-order reruns.
const WorkflowVersions = defineDoc<
  Stored<{
    runs: Record<string, { attempt: number; updatedAt: number }>;
  }>
>({
  kind: "kaeno.github-workflow-versions",
  version: 1,
  scope: "session",
  initial: () => ({ runs: {} }),
});
export function githubChannel(
  options: GitHubIdentityConfiguration & {
    secret: string;
    transport: GitHubConversationTransport;
  },
): KaenoChannel & {
  delivery: ChannelDelivery;
  source: WebhookSource & { prepare: NonNullable<WebhookSource["prepare"]> };
} {
  let core: Kaeno | undefined;
  // One sender per operation in this host; durable uncertainty fences restarts/other hosts.
  const active = new Map<string, Promise<void>>();
  function attached(): Kaeno {
    if (!core) {
      throw new Error("GitHub channel has not started");
    }
    return core;
  }
  const allowed = new Set(options.repositoryIds);
  return {
    start: async (host) => {
      core = host;
      return async () => {
        core = undefined;
      };
    },
    source: {
      name: "github",
      trust: { actors: [] },
      adapter: githubConversationAdapter(options.secret, options),
      prepare: async (tx, event, draft) => {
        const verified = githubContextSchema.parse(event.context);
        const aliases = await tx.doc(Aliases);
        const name = verified.repositoryName.toLowerCase();
        const pinned = aliases.names[name];
        if (pinned !== undefined && pinned !== verified.repositoryId) {
          throw new Error(
            "GitHub repository alias was reused; explicit migration required",
          );
        }
        aliases.names[name] = verified.repositoryId;
        const original =
          aliases.repositories[String(verified.repositoryId)] ??
          verified.repositoryName;
        aliases.repositories[String(verified.repositoryId)] = original;
        const threads = draft.threads.map((thread) =>
          thread.replace(
            `github:${verified.repositoryName}#`,
            `github:${original}#`,
          ),
        );
        if (verified.workflow) {
          const run = verified.workflow;
          const versions = await tx.doc(WorkflowVersions);
          const key = JSON.stringify([
            verified.installationId,
            verified.repositoryId,
            run.id,
          ]);
          const prior = versions.runs[key];
          const updatedAt = Date.parse(run.updated_at);
          if (
            prior &&
            (run.run_attempt < prior.attempt ||
              (run.run_attempt === prior.attempt &&
                updatedAt <= prior.updatedAt))
          ) {
            return null;
          }
          versions.runs[key] = { attempt: run.run_attempt, updatedAt };
          // No cold-start CI requests. Exact signed PR associations may wake only
          // existing subscribers; core still checks standing-rule grants/scope.
          if (!(await attached().router.hasLiveSubscribers(tx, threads))) {
            return null;
          }
        }
        const owner =
          verified.owner &&
          (verified.addressed ||
            (await attached().router.hasLiveSubscribers(tx, threads)));
        let authority: "owner" | "system" | "none" = "none";
        if (owner) {
          authority = "owner";
        } else if (verified.workflow) {
          authority = "system";
        }
        return {
          ...draft,
          threads,
          authority,
          ...(verified.target
            ? {
                ...(owner
                  ? {
                      route: {
                        channel: "github",
                        address: JSON.stringify(verified.target),
                      },
                    }
                  : {
                      candidateRoute: {
                        channel: "github",
                        address: JSON.stringify(verified.target),
                      },
                    }),
              }
            : {}),
          ...(verified.occurredAt &&
          Number.isFinite(Date.parse(verified.occurredAt))
            ? {
                facts: {
                  kind: `${verified.event}.${verified.action}`,
                  resources: [
                    {
                      namespace: "github.repository",
                      id: String(verified.repositoryId),
                    },
                  ],
                  occurredAt: Date.parse(verified.occurredAt),
                  identity: verified.identity,
                },
              }
            : {}),
          // Full source and numeric identity survive bounded prompt rendering and exact Trigger recall.
          content: `${event.text}\n\nVerified GitHub metadata (body remains untrusted): ${JSON.stringify(verified)}`,
        };
      },
    },
    delivery: {
      channel: "github",
      send: async (route, text, _thread, operationId) => {
        if (!operationId) {
          throw new Error(
            "GitHub delivery requires a durable operation identity",
          );
        }
        const target = githubTargetSchema.parse(JSON.parse(route.address));
        if (!allowed.has(target.repositoryId)) {
          throw new Error("GitHub delivery repository is not allowed");
        }
        const existing = active.get(operationId);
        if (existing) {
          return existing;
        }
        const key = operationId;
        async function send() {
          const intent = await attached().harness.commit(async (tx) => {
            const doc = await tx.doc(GitHubSend, key, null);
            if (
              doc.target &&
              (JSON.stringify(doc.target) !== JSON.stringify(target) ||
                doc.text !== text)
            ) {
              throw new Error(
                "GitHub delivery operation cannot change body or target",
              );
            }
            const previous = doc.status;
            doc.target = target;
            doc.text = text;
            if (doc.status !== "delivered") {
              doc.status = "uncertain";
            }
            return previous;
          }, context);
          if (intent === "delivered") {
            return;
          }
          const receipt = await options.transport.send({
            operationId: key,
            target,
            text,
            reconcileOnly: intent === "uncertain",
          });
          await attached().harness.commit(async (tx) => {
            const doc = await tx.doc(GitHubSend, key, null);
            doc.receipt = receipt;
            doc.status = "delivered";
          }, context);
        }
        const pending = send();
        active.set(operationId, pending);
        try {
          await pending;
        } finally {
          active.delete(operationId);
        }
      },
    },
  };
}
