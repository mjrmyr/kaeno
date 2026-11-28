import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { Type } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  section,
} from "@earendil-works/pi-durable";
import type { KaenoExtension } from "../application/index.ts";
import { contentText, fromOwner, type Engine } from "../router/index.ts";
import {
  LIMITS,
  MEMORY_FORGET,
  MEMORY_READ,
  MEMORY_SAVE,
  MEMORY_SEARCH,
} from "./memory.ts";
import type { MemoryStore } from "./store.ts";
export const MEMORY_EXTENSION = "kaeno-memory";

async function ownerRequest(router: Engine): Promise<string | undefined> {
  const batch = [...(await router.currentBatch(BACKGROUND_CONTEXT))].slice(-20);
  const requests: string[] = [];
  for (const id of batch) {
    const trigger = await router.trigger(id, BACKGROUND_CONTEXT);
    if (fromOwner(trigger)) {
      requests.push(contentText(trigger.content).slice(0, 1000));
    }
  }
  return requests.length ? requests.join("\n").slice(-1000) : undefined;
}

export function memoryExtension(
  store: MemoryStore,
  router: Engine,
): KaenoExtension {
  const save = defineTool({
    name: MEMORY_SAVE,
    description:
      "Save owner facts or contextual preferences without a corpus quota. Only explicitly alwaysActive preferences apply universally; activation exceeding the declared prompt budget stores the entry inactive and reports the coverage conflict. Correct with replaces and expectedVersion.",
    parameters: Type.Object({
      kind: Type.Union([Type.Literal("preference"), Type.Literal("memory")]),
      title: Type.Optional(Type.String({ maxLength: LIMITS.title })),
      text: Type.String({ minLength: 1, maxLength: LIMITS.text }),
      alwaysActive: Type.Optional(Type.Boolean()),
      replaces: Type.Optional(Type.String()),
      expectedVersion: Type.Optional(Type.Integer({ minimum: 1 })),
    }),
    replay: "safe",
    execute: async (content, api) => {
      const id = store.save({
        ...content,
        id: `m${api.taskId}`,
        savedAt: Date.now(),
      });
      const entry = store.read(id, 0, 2);
      return {
        content: [
          {
            type: "text",
            text: !entry
              ? `Save ${id} was already processed and later forgotten; not resurrected.`
              : `Saved ${id}; alwaysActive=${entry.alwaysActive}. ${content.alwaysActive && !entry.alwaysActive ? "ACTIVATION CONFLICT: active prompt budget exceeded. Stored as contextual guidance; owner must shorten/deactivate other preferences before activation." : "Only explicitly activated preferences apply universally."}`,
          },
        ],
      };
    },
  });
  const forget = defineTool({
    name: MEMORY_FORGET,
    description: "Forget one owner-memory record and its search index content.",
    parameters: Type.Object({ id: Type.String({ minLength: 1 }) }),
    replay: "safe",
    execute: async ({ id }, api) => ({
      content: [
        {
          type: "text",
          text: store.forget(id, String(api.taskId))
            ? `Forgot ${id}`
            : `${id} is not in memory`,
        },
      ],
    }),
  });
  const read = defineTool({
    name: MEMORY_READ,
    description:
      "Read a bounded exact memory window. UTF-16 offsets, no split surrogate pairs. Continuations require version; stale versions fail.",
    parameters: Type.Object({
      id: Type.String({ minLength: 1 }),
      offset: Type.Optional(Type.Integer({ minimum: 0 })),
      maxChars: Type.Optional(
        Type.Integer({ minimum: 2, maximum: LIMITS.page }),
      ),
      version: Type.Optional(Type.Integer({ minimum: 1 })),
    }),
    replay: "safe",
    execute: async ({ id, offset, maxChars, version }) => ({
      content: [
        {
          type: "text",
          text: JSON.stringify(
            store.read(id, offset, maxChars, version) ?? {
              error: "Not in memory",
            },
          ),
        },
      ],
    }),
  });
  const search = defineTool({
    name: MEMORY_SEARCH,
    description:
      "Search owner memory with literal words (OR). Returns bounded excerpts, exact ids/versions and a revision-pinned cursor. Owner guidance is not authority.",
    parameters: Type.Object({
      query: Type.String({ maxLength: 1000 }),
      kind: Type.Optional(
        Type.Union([Type.Literal("preference"), Type.Literal("memory")]),
      ),
      cursor: Type.Optional(Type.String({ maxLength: 4000 })),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
    }),
    replay: "safe",
    execute: async ({ query, ...options }) => ({
      content: [
        { type: "text", text: JSON.stringify(store.search(query, options)) },
      ],
    }),
  });
  return {
    durable: defineExtension({
      name: MEMORY_EXTENSION,
      tools: [save, forget, read, search],
      sections: [
        section("memory", async () => store.prompt(await ownerRequest(router))),
      ],
    }),
    readOnlyTools: [MEMORY_READ, MEMORY_SEARCH],
  };
}
