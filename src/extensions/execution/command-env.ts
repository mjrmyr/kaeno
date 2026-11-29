import type { ConversationId } from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import type { AgentEnvironment } from "../../core/application/index.ts";

export function withCommandEnv(
  environment: AgentEnvironment,
  envFor: (conversation: ConversationId) => Record<string, string>,
): AgentEnvironment {
  return new Proxy(environment, {
    get(target, key) {
      if (key === "executionEnvironment") {
        return async (
          ...[envTarget, context]: Parameters<
            AgentEnvironment["executionEnvironment"]
          >
        ) => {
          const env = await target.executionEnvironment(envTarget, context);
          return env && addEnv(env, envFor(envTarget.conversationId));
        };
      }
      return bound(target, key);
    },
  });
}

function addEnv(
  env: ExecutionEnv,
  added: Readonly<Record<string, string>>,
): ExecutionEnv {
  return new Proxy(env, {
    get(target, key) {
      if (key === "exec") {
        return (
          ...[command, options, context]: Parameters<ExecutionEnv["exec"]>
        ) =>
          target.exec(
            command,
            { ...options, env: { ...added, ...options?.env } },
            context,
          );
      }
      return bound(target, key);
    },
  });
}

function bound(target: object, key: string | symbol): unknown {
  const value: unknown = Reflect.get(target, key);
  return typeof value === "function" ? value.bind(target) : value;
}
