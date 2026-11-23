import type { Context } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  defineDoc,
  type ConversationId,
  type Cursor,
  type EnvTarget,
  type JsonObject,
} from "@earendil-works/pi-durable";
import { getOrThrow, type ExecutionEnv } from "@earendil-works/pi-durable/env";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path/posix";
import type {
  WorkEnvironment,
  WorkEnvironmentRuntime,
  WorkInstance,
} from "../../core/application/index.ts";
import type {
  SandboxIdentity,
  SandboxLimits,
  SandboxProvider,
} from "./sandbox-provider.ts";

interface SandboxIdentityData extends JsonObject {
  id: string;
  token: string;
  image: string;
}
interface SandboxState extends JsonObject {
  identity: SandboxIdentityData | null;
  holder: number | null;
}
export const SANDBOX_SKILLS_DIR = "/tmp/kaeno/skills";
export const SKILL_FILES_PROMPT =
  "Every file of your assigned skills is also in your sandbox under `$KAENO_SKILLS_DIR/<source>/<name>/`, e.g. `$KAENO_SKILLS_DIR/kaeno/calendar/scripts/` for kaeno:calendar. Run a skill's scripts from there rather than copying them out of read_skill.";

export interface SandboxFile {
  path: string;
  content: string | Uint8Array;
  executable: boolean;
}

export interface SandboxSkillFiles {
  directory: string;
  list(
    read: WorkEnvironmentRuntime,
    conversationId: ConversationId,
    context: Context,
  ): Promise<readonly SandboxFile[]>;
}

const WorkSandbox = defineDoc<SandboxState>({
  kind: "kaeno.work-sandbox",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ identity: null, holder: null }),
});

export class SandboxWorkEnvironment implements WorkEnvironment {
  readonly cwd = "/workspace";
  readonly identity: string;
  private readonly options: {
    sandbox: SandboxProvider;
    image: string;
    limits: SandboxLimits;
    skillFiles?: SandboxSkillFiles;
  };
  private readonly transitions = new Map<ConversationId, Promise<unknown>>();
  constructor(options: {
    sandbox: SandboxProvider;
    image: string;
    limits: SandboxLimits;
    skillFiles?: SandboxSkillFiles;
  }) {
    this.options = options;
    this.identity = options.sandbox.identity;
  }

  private async inOrder<T>(
    conversation: ConversationId,
    transition: () => Promise<T>,
  ): Promise<T> {
    const previous = this.transitions.get(conversation) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(transition);
    this.transitions.set(conversation, current);
    try {
      return await current;
    } finally {
      if (this.transitions.get(conversation) === current) {
        this.transitions.delete(conversation);
      }
    }
  }

  ensure(
    work: WorkInstance,
    runtime: WorkEnvironmentRuntime,
    context: Context,
  ): Promise<void> {
    return this.inOrder(work.conversationId, async () => {
      const identity = await runtime.commit(async (tx) => {
        const state = await tx.doc(WorkSandbox, work.conversationId);
        state.identity ??= {
          id: `work-${work.workId}`,
          token: randomBytes(32).toString("hex"),
          image: this.options.image,
        };
        state.holder = Number(work.workId);
        return { ...state.identity };
      }, context);
      await this.options.sandbox.ensure(
        identity,
        {
          cwd: this.cwd,
          limits: this.options.limits,
        },
        context.abortSignal,
      );
      if (this.options.skillFiles) {
        const { directory, list } = this.options.skillFiles;
        await installSkillFiles(
          await this.options.sandbox.executionEnvironment(identity, this.cwd),
          directory,
          await list(runtime, work.conversationId, context),
          context,
        );
      }
    });
  }

  suspend(work: WorkInstance, runtime: WorkEnvironmentRuntime): Promise<void> {
    return this.inOrder(work.conversationId, async () => {
      const state = await runtime.snapshot(
        WorkSandbox,
        work.conversationId,
        BACKGROUND_CONTEXT,
      );
      if (state?.identity && state.holder === Number(work.workId)) {
        await this.options.sandbox.stop(state.identity);
      }
    });
  }

  async release(
    work: WorkInstance,
    runtime: WorkEnvironmentRuntime,
  ): Promise<void> {
    const state = await runtime.snapshot(
      WorkSandbox,
      work.conversationId,
      BACKGROUND_CONTEXT,
    );
    if (state?.identity) {
      await this.options.sandbox.remove(state.identity);
    }
  }

  async reconcile(
    live: readonly WorkInstance[],
    runtime: WorkEnvironmentRuntime,
    retained: readonly ConversationId[],
  ): Promise<void> {
    const conversations = new Set([
      ...live.map((work) => work.conversationId),
      ...retained,
    ]);
    const identities: SandboxIdentity[] = [];
    for (const conversation of conversations) {
      const state = await runtime.snapshot(
        WorkSandbox,
        conversation,
        BACKGROUND_CONTEXT,
      );
      if (state?.identity) {
        identities.push(state.identity);
      }
    }
    if (identities.length === 0 && !(await everOwnedSandbox(runtime))) {
      return;
    }
    await this.options.sandbox.reconcile(identities);
  }

  async executionEnvironment(
    target: EnvTarget,
    context: Context,
  ): Promise<ExecutionEnv | undefined> {
    const state = await target.read.snapshot(
      WorkSandbox,
      target.conversationId,
      context,
    );
    if (!state?.identity) {
      return undefined;
    }
    return this.options.sandbox.executionEnvironment(
      state.identity,
      target.cwd ?? this.cwd,
    );
  }
}
async function installSkillFiles(
  env: ExecutionEnv,
  directory: string,
  files: readonly SandboxFile[],
  context: Context,
): Promise<void> {
  getOrThrow(
    await env.remove(directory, { recursive: true, force: true }, context),
  );
  getOrThrow(await env.createDir(directory, { recursive: true }, context));
  for (const file of files) {
    const path = `${directory}/${file.path}`;
    getOrThrow(
      await env.createDir(dirname(path), { recursive: true }, context),
    );
    getOrThrow(await env.writeFile(path, file.content, context));
  }
  const executables = files
    .filter((file) => file.executable)
    .map((file) => `${directory}/${file.path}`);
  if (executables.length > 0) {
    const chmod = getOrThrow(
      await env.exec(["chmod", "+x", "--", ...executables], undefined, context),
    );
    if (chmod.exitCode !== 0) {
      throw new Error(
        `Could not mark skill scripts executable (${chmod.exitCode})`,
      );
    }
  }
}

async function everOwnedSandbox(
  runtime: WorkEnvironmentRuntime,
): Promise<boolean> {
  let cursor: Cursor | undefined;
  do {
    const page = await runtime.commit(
      (tx) => tx.scanConversations({}, 100, cursor),
      BACKGROUND_CONTEXT,
    );
    for (const conversation of page.items) {
      const state = await runtime.snapshot(
        WorkSandbox,
        conversation.id,
        BACKGROUND_CONTEXT,
      );
      if (state?.identity) {
        return true;
      }
    }
    cursor = page.next;
  } while (cursor !== undefined);
  return false;
}
