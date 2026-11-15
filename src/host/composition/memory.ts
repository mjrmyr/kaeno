import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  contentText,
  type Kaeno,
  type KaenoExtension,
} from "../../core/application/index.ts";
import {
  memoryExtension,
  type MemoryStore,
} from "../../extensions/memory/index.ts";

/** Retrieve from the current owner's request only, never reports or worker/tool logs. */
export function composeMemory(store: MemoryStore): { runtime: KaenoExtension } {
  let attached: Kaeno | undefined;
  const runtime = memoryExtension(store, async () => {
    if (!attached) {
      return undefined;
    }
    const batch = [
      ...(await attached.router.currentBatch(BACKGROUND_CONTEXT)),
    ].slice(-20);
    const requests: string[] = [];
    for (const id of batch) {
      const trigger = await attached.router.trigger(id, BACKGROUND_CONTEXT);
      if (trigger.authority === "owner") {
        requests.push(contentText(trigger.content).slice(0, 1000));
      }
    }
    return requests.length ? requests.join("\n").slice(-1000) : undefined;
  });
  return {
    runtime: {
      ...runtime,
      async start(core) {
        attached = core;
        return async () => {
          attached = undefined;
        };
      },
    },
  };
}
