import type { Context, JsonValue } from "@earendil-works/chord";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import {
  configure,
  defineDoc,
  type ConversationId,
  type DocumentReader,
  type Extension,
  type ModelRef,
  type JsonObject,
  type ToolRegistration,
  type Tx,
} from "@earendil-works/pi-durable";
import { z } from "zod";

export interface Binding {
  readonly owner: string;
  readonly version: number;
  readonly value: JsonValue;
}

export interface ConversationSetup {
  readonly model: ModelRef;
  readonly thinkingLevel?: ModelThinkingLevel;
  readonly instructions: string;
  readonly tools?: readonly string[];
  readonly bindings?: readonly Binding[];
}

const thinking = z.enum(["off", "minimal", "low", "medium", "high", "xhigh"]);
const jsonValue: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValue),
    z.record(z.string(), jsonValue),
  ]),
);
export const bindingSchema = z.object({
  owner: z.string().min(1),
  version: z.number().int().min(1),
  value: jsonValue,
});
export const setupSchema = z.object({
  model: z.object({ provider: z.string().min(1), modelId: z.string().min(1) }),
  thinkingLevel: thinking.optional(),
  instructions: z.string(),
  tools: z.array(z.string()).optional(),
  bindings: z.array(bindingSchema).optional(),
});

export interface StoredBinding {
  owner: string;
  version: number;
  value: JsonValue;
}
export const ConversationBindings = defineDoc<JsonObject>({
  kind: "kaeno.conversation-bindings",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ bindings: [] }),
});

export interface SetupSurface {
  readonly tools: ReadonlyMap<
    string,
    { readonly tool: ToolRegistration; readonly extension: Extension }
  >;
  readonly extensions: ReadonlyMap<string, Extension>;
}

export function assertSetupFits(
  label: string,
  setup: ConversationSetup,
  surface: SetupSurface,
): void {
  for (const name of setup.tools ?? []) {
    if (!surface.tools.has(name)) {
      throw new Error(`${label}: tool "${name}" is not available here`);
    }
  }
  const owners = new Set<string>();
  for (const binding of setup.bindings ?? []) {
    if (owners.has(binding.owner)) {
      throw new Error(`${label}: duplicate binding owner "${binding.owner}"`);
    }
    owners.add(binding.owner);
    if (!surface.extensions.has(binding.owner)) {
      throw new Error(
        `${label}: binding owner "${binding.owner}" is not installed`,
      );
    }
  }
}

export function fitSetup(
  setup: ConversationSetup,
  surface: SetupSurface,
): ConversationSetup {
  return {
    ...setup,
    tools: setup.tools?.filter((name) => surface.tools.has(name)),
    bindings: setup.bindings?.filter((binding) =>
      surface.extensions.has(binding.owner),
    ),
  };
}

export async function applySetup(
  tx: Tx,
  id: ConversationId,
  change: {
    setup: ConversationSetup;
    surface: SetupSurface;
    extraExtensions?: readonly Extension[];
    instructions?: string;
    cwd: string | null;
  },
): Promise<void> {
  const extensions = new Map<string, Extension>();
  const tools: ToolRegistration[] = [];
  for (const name of change.setup.tools ?? []) {
    const entry = change.surface.tools.get(name);
    if (!entry) {
      throw new Error(`Tool "${name}" is not available here`);
    }
    tools.push(entry.tool);
    extensions.set(entry.extension.name, entry.extension);
  }
  for (const binding of change.setup.bindings ?? []) {
    const owner = change.surface.extensions.get(binding.owner);
    if (!owner) {
      throw new Error(`Binding owner "${binding.owner}" is not installed`);
    }
    extensions.set(owner.name, owner);
  }
  for (const extension of change.extraExtensions ?? []) {
    extensions.set(extension.name, extension);
  }
  await configure(tx, id, {
    model: { ...change.setup.model },
    thinkingLevel: change.setup.thinkingLevel ?? null,
    extensions: [...extensions.values()],
    tools,
    instructions: change.instructions ?? change.setup.instructions,
    cwd: change.cwd,
  });
  const saved = await tx.doc(ConversationBindings, id);
  saved.bindings = (change.setup.bindings ?? []).map((binding) =>
    bindingSchema.parse(binding),
  );
}

export async function readBinding(
  read: Pick<DocumentReader, "snapshot">,
  id: ConversationId,
  owner: string,
  context: Context,
): Promise<Binding | undefined> {
  const saved = await read.snapshot(ConversationBindings, id, context);
  const bindings = z.array(bindingSchema).parse(saved?.bindings ?? []);
  return bindings.find((binding) => binding.owner === owner);
}
