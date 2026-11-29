import type { Context, JsonValue } from "@earendil-works/chord";
import {
  defineDoc,
  type ConversationId,
  type Harness,
  type JsonObject,
  type Task,
  type TaskId,
  type TaskRuntime,
  type Tx,
} from "@earendil-works/pi-durable";
import { z } from "zod";
import type { ConversationSetup, SetupSurface } from "../conversation/index.ts";
import { parseConversationId, type Stored } from "../durable/index.ts";
import type { AgentEnvironment } from "./plan.ts";
const agentParentSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("ticket"),
    ticket: z.string().regex(/^k[0-9]+$/),
  }),
  z.object({
    kind: z.literal("agent"),
    conversationId: z.number().int().positive(),
  }),
]);
export type AgentParent =
  | { kind: "ticket"; ticket: string }
  | { kind: "agent"; conversationId: ConversationId };
export const agentBriefSchema = z.union([
  z.string(),
  z.array(
    z.union([
      z.object({ type: z.literal("text"), text: z.string() }),
      z.object({
        type: z.literal("image"),
        data: z.string(),
        mimeType: z.string(),
      }),
    ]),
  ),
]);
export type AgentBrief = z.infer<typeof agentBriefSchema>;
export const agentConversationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("owned") }),
  z.object({
    kind: z.literal("ticket"),
    id: z.number().int().positive(),
  }),
]);
export type AgentConversation = z.infer<typeof agentConversationSchema>;
export interface AgentInput extends JsonObject {
  title: string;
  brief: AgentBrief;
  agent: string;
  depth: number;
  maxDepth: number;
  parent: JsonValue;
  plan: JsonValue;
  environment: string | null;
  environmentId: string | null;
  conversation: AgentConversation;
}
export interface AgentResult {
  status: "completed" | "failed";
  text: string;
}
export type AgentState =
  | {
      phase: "start";
    }
  | {
      phase: "supervise";
      conversation: ConversationId;
      sent: number;
      seen?: number;
      awaiting?: "children" | "reply";
    }
  | {
      phase: "message";
      conversation: ConversationId;
      sent: number;
      seen: number;
      message: string;
      state: ParentMessage["state"];
    }
  | {
      phase: "report";
      conversation: ConversationId;
      text: string;
      failed: boolean;
    };
export type AgentTaskRuntime = TaskRuntime<
  AgentInput,
  AgentState,
  Stored<AgentResult>,
  object
>;
export interface AgentRuntime extends Pick<
  Harness,
  "snapshot" | "getTask" | "commit" | "abortTask" | "inspect"
> {}
export const AgentIndex = defineDoc<{
  launches: Record<string, TaskId<AgentResult>>;
  sentMessages?: Record<string, TaskId>;
}>({
  kind: "kaeno.agent-index",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ launches: {} }),
});
export interface AgentScopeState extends JsonObject {
  agentRunId: TaskId | null;
  environmentId: string | null;
  depth: number;
  maxDepth: number | null;
  agent: string | null;
  plan: JsonValue | null;
  mailbox: ParentMessage | null;
  question: AgentQuestion | null;
  progress: string | null;
  outcome: "dropped" | "quiet" | null;
}
interface ParentMessage extends JsonObject {
  text: string;
  state: "waiting" | "blocked";
}
interface AgentQuestion extends JsonObject {
  id: number;
  text: string;
  askedAt: number;
  answered: boolean;
}
export const AgentScope = defineDoc<AgentScopeState>({
  kind: "kaeno.agent-node",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({
    agentRunId: null,
    environmentId: null,
    depth: 0,
    maxDepth: null,
    agent: null,
    plan: null,
    mailbox: null,
    question: null,
    progress: null,
    outcome: null,
  }),
});
export interface AgentView {
  id: TaskId;
  title: string;
  agent: string;
  status: string;
}
export interface AgentDetails extends AgentView {
  message?: string;
  pendingQuestion?: { id: number; text: string; askedAt: number };
  progress?: string;
  latest?: string;
  children: AgentView[];
}
export interface AgentSettings {
  setup: ConversationSetup;
  environment?: AgentEnvironment;
  namedEnvironments?: ReadonlyMap<string, AgentEnvironment>;
  onReport?: (error: unknown) => void;
  surface: () => SetupSurface;
  maxDepth: number;
  maxConcurrent: number;
  maxActive?: number;
}
export function agentEnvironment(
  settings: Pick<AgentSettings, "environment" | "namedEnvironments">,
  environmentId: string | null | undefined,
): AgentEnvironment | undefined {
  if (environmentId === undefined || environmentId === null) {
    return settings.environment;
  }
  const environment = settings.namedEnvironments?.get(environmentId);
  if (!environment) {
    throw new Error(
      `Execution environment "${environmentId}" is not configured`,
    );
  }
  return environment;
}

export interface AgentReports {
  report(
    tx: Tx,
    reported: {
      ticket: string;
      agentRunId: TaskId;
      key: string;
      state:
        | "progress"
        | "waiting"
        | "blocked"
        | "ready"
        | "failed"
        | "dropped"
        | "quiet";
      text: string;
      handedOff?: boolean;
    },
  ): Promise<void>;
  ended(tx: Tx, ticket: string, agentRunId: TaskId): Promise<void>;
  retainedConversations(context: Context): Promise<ConversationId[]>;
}
export type AgentTask = Task<
  AgentInput,
  AgentState,
  Stored<AgentResult>,
  object
>;
export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);
export function briefRequestId(agentRunId: number): string {
  return `agent:${agentRunId}`;
}
export function readParent(value: JsonValue): AgentParent {
  const parent = agentParentSchema.parse(value);
  return parent.kind === "ticket"
    ? parent
    : { ...parent, conversationId: parseConversationId(parent.conversationId) };
}
export const checkpointSchema = z.object({
  phase: z.string(),
  conversation: z.number().optional(),
  awaiting: z.string().optional(),
});
