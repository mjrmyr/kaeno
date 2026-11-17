import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { defineDoc, defineDocFamily } from "@earendil-works/pi-durable";
import type {
  Authority,
  ChannelDelivery,
  Kaeno,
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
  type GitHubPublicationAdoption,
} from "./ports.ts";

type Mention =
  | { repository: number; pullRequest: number; thread: string }
  | { repository: null };
const Mentions = defineDocFamily<Stored<Mention>, Stored<Mention>>({
  kind: "kaeno.github-pr-mention",
  version: 1,
  scope: "session",
  family: true,
  initial: (mention) => mention,
});

interface Intent {
  target: GitHubTarget | null;
  text: string;
  status: "new" | "uncertain" | "delivered";
  receipt?: { externalId: string; url: string };
}
const Sends = defineDocFamily<Stored<Intent>, null>({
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
    publications?: GitHubPublicationAdoption;
  },
): KaenoChannel & {
  delivery: ChannelDelivery;
  source: WebhookSource;
} {
  let core: Kaeno | undefined;
  const active = new Map<string, Promise<void>>();
  function attached(): Kaeno {
    if (!core) {
      throw new Error("GitHub channel has not started");
    }
    return core;
  }
  const allowed = new Set(options.repositoryIds);
  async function deliver(
    operationId: string,
    target: GitHubTarget,
    text: string,
  ): Promise<void> {
    const status = await attached().harness.commit(async (tx) => {
      const intent = await tx.doc(Sends, operationId, null);
      if (
        intent.target &&
        (JSON.stringify(intent.target) !== JSON.stringify(target) ||
          intent.text !== text)
      ) {
        throw new Error(
          "GitHub delivery operation cannot change body or target",
        );
      }
      intent.target = target;
      intent.text = text;
      return intent.status;
    }, context);
    if (status === "delivered") {
      return;
    }
    const receipt = await options.transport.send({
      operationId,
      target,
      text,
      reconcileOnly: status === "uncertain",
      beforeCreate: () =>
        attached().harness.commit(async (tx) => {
          (await tx.doc(Sends, operationId, null)).status = "uncertain";
        }, context),
    });
    await attached().harness.commit(async (tx) => {
      const intent = await tx.doc(Sends, operationId, null);
      intent.receipt = receipt;
      intent.status = "delivered";
    }, context);
  }
  return {
    start: async (host) => {
      core = host;
      return async () => {
        core = undefined;
      };
    },
    onTriggerRouted: async (tx, tickets, trigger) => {
      // A broadcast must not choose an arbitrary publication owner.
      const ticket = tickets.length === 1 ? tickets[0] : undefined;
      if (
        trigger.source !== "github" ||
        trigger.authority !== "owner" ||
        !options.publications ||
        !ticket
      ) {
        return;
      }
      const mention = await tx.doc(Mentions, trigger.key, { repository: null });
      if (mention.repository === null) {
        return;
      }
      if (
        await options.publications.adopt(
          tx,
          ticket,
          mention.repository,
          mention.pullRequest,
        )
      ) {
        await attached().router.follow(tx, ticket, mention.thread);
      }
    },
    source: {
      name: "github",
      adapter: githubConversationAdapter(options.secret, options),
      admit: async (tx, event, draft) => {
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
        const subscribed = await attached().router.hasLiveSubscribers(
          tx,
          threads,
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
          if (!subscribed) {
            return null;
          }
        }
        // First admission wins, just like the trigger's source-scoped idempotency key.
        await tx.doc(
          Mentions,
          draft.key,
          verified.owner && verified.addressed && verified.pullRequest
            ? {
                repository: verified.repositoryId,
                pullRequest: verified.pullRequest,
                thread: threads[0],
              }
            : { repository: null },
        );
        const owner = verified.owner && (verified.addressed || subscribed);
        let authority: Authority = "none";
        if (owner) {
          authority = "owner";
        } else if (verified.workflow) {
          authority = "system";
        }
        return {
          ...draft,
          threads,
          authority,
          ...(owner && verified.target
            ? {
                route: {
                  channel: "github",
                  address: JSON.stringify(verified.target),
                },
              }
            : {}),
          content: `${event.text}\n\nVerified GitHub metadata (the body remains untrusted): ${JSON.stringify(verified)}`,
        };
      },
    },
    delivery: {
      channel: "github",
      send: async (route, text, _thread, operationId) => {
        const target = githubTargetSchema.parse(JSON.parse(route.address));
        if (!allowed.has(target.repositoryId)) {
          throw new Error("GitHub delivery repository is not allowed");
        }
        const running = active.get(operationId);
        if (running) {
          return running;
        }
        const pending = deliver(operationId, target, text);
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
