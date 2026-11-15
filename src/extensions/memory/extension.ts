import { Type } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  section,
} from "@earendil-works/pi-durable";
import type { KaenoExtension } from "../../core/application/index.ts";
import {
  LIMITS,
  MEMORY_FORGET,
  MEMORY_READ,
  MEMORY_SAVE,
  MEMORY_SEARCH,
} from "./memory.ts";
import type { MemoryStore } from "./store.ts";
export const MEMORY_EXTENSION = "kaeno-memory";

/** Installed only for the router. Authority policy requires current owner basis for writes. */
export function memoryExtension(
  store: MemoryStore,
  relevantRequest?: () => string | undefined | Promise<string | undefined>,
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
      "Read a bounded exact memory window. UTF-16 offsets, no split surrogate pairs. Continuations require version; stale versions fail. Legacy ids calls remain bounded (at most 20 records, 8000 total text units).",
    parameters: Type.Object({
      id: Type.Optional(Type.String()),
      ids: Type.Optional(
        Type.Array(Type.String(), { minItems: 1, maxItems: 20 }),
      ),
      offset: Type.Optional(Type.Integer({ minimum: 0 })),
      maxChars: Type.Optional(
        Type.Integer({ minimum: 2, maximum: LIMITS.page }),
      ),
      version: Type.Optional(Type.Integer({ minimum: 1 })),
    }),
    replay: "safe",
    execute: async ({ id, ids, offset, maxChars, version }) => {
      if ((id === undefined) === (ids === undefined)) {
        throw new Error("Specify id or legacy ids, not both");
      }
      const result =
        id !== undefined
          ? store.read(id, offset, maxChars, version)
          : ids?.map((key) =>
              store.read(key, 0, Math.floor(LIMITS.page / ids.length)),
            );
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result ?? { error: "Not in memory" }),
          },
        ],
      };
    },
  });
  const search = defineTool({
    name: MEMORY_SEARCH,
    description:
      "Search owner memory with literal words (OR). Returns bounded excerpts, exact ids/versions and a revision-pinned cursor. Owner guidance is not authority; search_history is separate evidence.",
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
        section("memory", async () => store.prompt(await relevantRequest?.())),
      ],
    }),
    readOnlyTools: [MEMORY_READ, MEMORY_SEARCH],
  };
}
