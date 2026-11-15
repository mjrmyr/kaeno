import {
  FOLLOW_THREAD,
  ROUTER_TOOLS,
  WORK_TOOLS,
} from "../../core/application/index.ts";
import type { LoadedEnvironment } from "./environment.ts";

/** No ambient worker capability (notably arbitrary MCP/credentialed tools) enters an automatic task. */
export function composeProactive(
  configuration: Pick<LoadedEnvironment, "extensions" | "work">,
): { tools: string[] } {
  const guarded = new Set<string>([
    ...WORK_TOOLS.orchestration,
    ...WORK_TOOLS.parent,
    ...ROUTER_TOOLS.ticket.filter((name) => name !== FOLLOW_THREAD),
    ...configuration.extensions.flatMap(
      (extension) => extension.proactiveTools ?? [],
    ),
  ]);
  return {
    tools: (configuration.work.setup.tools ?? []).filter((name) =>
      guarded.has(name),
    ),
  };
}
