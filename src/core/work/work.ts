import type { Context } from "@earendil-works/chord";
import {
  defineExtension,
  type ConversationId,
  type Extension,
  type TaskId,
  type ToolRegistration,
  type UserInput,
  type Tx,
} from "@earendil-works/pi-durable";
import type { Binding } from "../conversation/index.ts";
import { createWorkCommands, NoWorkSlot } from "./commands.ts";
import {
  WorkScope,
  type WorkReports,
  type WorkRuntime,
  type WorkSettings,
} from "./model.ts";
import {
  assertSavedWorkFits,
  reconcileEnvironment,
  validateSavedBindings,
} from "./recovery.ts";
import { confirmDescendants } from "./interruption.ts";
import { scanWorkRecords, workConversation } from "./directory.ts";
import { createWorkTask } from "./task.ts";
import { WORK_EXTENSION } from "./tools.ts";
/** Public WORK API and composition; mutable lifecycle state remains in durable records. */
export class Work {
  readonly extension: Extension;
  readonly orchestrationTools: ToolRegistration[];
  /** Tools every WORK has for talking to its parent. */
  readonly parentTools: ToolRegistration[];
  private readonly harness: () => WorkRuntime;
  private readonly settings: WorkSettings;
  private readonly confirmations = new Map<TaskId, Promise<void>>();
  private readonly reports: WorkReports;
  private readonly launchAssignment: ReturnType<
    typeof createWorkCommands
  >["launchAssignment"];
  constructor(
    harness: () => WorkRuntime,
    reports: WorkReports,
    settings: WorkSettings,
  ) {
    this.harness = harness;
    this.settings = settings;
    this.reports = reports;
    const task = createWorkTask(harness, reports, settings);
    const commands = createWorkCommands(harness, reports, settings, task);
    this.orchestrationTools = commands.orchestrationTools;
    this.parentTools = commands.parentTools;
    this.launchAssignment = commands.launchAssignment;
    this.extension = defineExtension({
      name: WORK_EXTENSION,
      tools: [...this.orchestrationTools, ...this.parentTools],
      tasks: [task],
    });
  }
  async admitInterruption(
    tx: Tx,
    conversation: ConversationId,
    workId: TaskId,
  ): Promise<boolean> {
    if (!this.settings.environment?.suspend) {
      return false;
    }
    const scope = await tx.doc(WorkScope, conversation);
    if (scope.workId !== workId || scope.interruption) {
      return false;
    }
    scope.interruption = { workId, quiesced: false };
    return true;
  }
  /** Cleanup ownership outlives open-ticket membership and SDK terminality. */
  async pendingInterruptions(context: Context): Promise<
    {
      conversation: ConversationId;
      workId: TaskId;
    }[]
  > {
    const runtime = this.harness();
    const pending = [];
    for (const record of await runtime.commit(scanWorkRecords, context)) {
      const conversation = await runtime.commit(
        (tx) => workConversation(tx, record),
        context,
      );
      if (conversation === undefined) {
        continue;
      }
      const latch = (await runtime.snapshot(WorkScope, conversation, context))
        ?.interruption;
      if (latch?.workId === record.id && !latch.quiesced) {
        pending.push({ conversation, workId: record.id });
      }
    }
    return pending;
  }
  /** Retriable even when the SDK has retired an abort whose backend cleanup failed. */
  confirmInterruption(
    conversation: ConversationId,
    workId: TaskId,
    context: Context,
  ): Promise<void> {
    const live = this.confirmations.get(workId);
    if (live) {
      return live;
    }
    const confirmation = this.confirmStopped(
      conversation,
      workId,
      context,
    ).finally(() => this.confirmations.delete(workId));
    this.confirmations.set(workId, confirmation);
    return confirmation;
  }
  private async confirmStopped(
    conversation: ConversationId,
    workId: TaskId,
    context: Context,
  ): Promise<void> {
    const runtime = this.harness();
    const latch = (await runtime.snapshot(WorkScope, conversation, context))
      ?.interruption;
    if (latch?.workId !== workId || latch.quiesced) {
      return;
    }
    // Do not race the SDK abort handler's strict cleanup while it is live.
    if ((await runtime.getTask(workId, context))?.state.status !== "terminal") {
      return;
    }
    if (
      !(await confirmDescendants(
        runtime,
        this.settings,
        conversation,
        workId,
        context,
      ))
    ) {
      return;
    }
    if (
      await runtime.commit(async (tx) => {
        await this.settings.activity?.cancel(
          tx,
          workId,
          "Assignment interrupted",
        );
        return (await this.settings.activity?.pending(tx, workId)) ?? false;
      }, context)
    ) {
      return;
    }
    if (!this.settings.environment?.suspend) {
      throw new Error("Interruption requires strict suspend");
    }
    context.abortSignal?.throwIfAborted();
    await this.settings.environment.suspend(
      { workId, conversationId: conversation },
      runtime,
    );
    // suspend has no cancellation API. An expired/closed attempt may finish,
    // but cannot acknowledge quiescence; a later safe retry must confirm it.
    context.abortSignal?.throwIfAborted();
    await runtime.commit(async (tx) => {
      const scope = await tx.doc(WorkScope, conversation);
      if (scope.workId === workId && scope.interruption?.workId === workId) {
        scope.interruption.quiesced = true;
      }
    }, context);
  }
  async interruptionQuiesced(
    tx: Tx,
    conversation: ConversationId,
    workId: TaskId,
  ): Promise<boolean> {
    const latch = (await tx.doc(WorkScope, conversation)).interruption;
    return latch?.workId === workId && latch.quiesced;
  }
  async resumeInterruption(
    tx: Tx,
    conversation: ConversationId,
    workId: TaskId,
  ): Promise<boolean> {
    if (!(await this.interruptionQuiesced(tx, conversation, workId))) {
      return false;
    }
    (await tx.doc(WorkScope, conversation)).interruption = null;
    return true;
  }
  async assertSavedWorkFits(context: Context): Promise<void> {
    await assertSavedWorkFits(this.harness, this.settings, context);
  }
  async validateSavedBindings(
    validate: (binding: Binding) => void,
    context: Context,
  ): Promise<void> {
    await validateSavedBindings(this.harness, validate, context);
  }
  async reconcileEnvironment(context: Context): Promise<void> {
    await reconcileEnvironment(
      this.harness,
      this.reports,
      this.settings,
      context,
    );
  }
  /**
   * Start one Assignment of a ticket on its conversation. The same `key` always finds the same work, so a
   * retried launch never starts twice. Throws `NoWorkSlot` when every slot is taken.
   */
  launch(
    request: {
      owner: ConversationId;
      key: string;
      ticket: string;
      title: string;
      content: UserInput;
      conversation: ConversationId;
      reserve: number;
    },
    context: Context,
  ): Promise<TaskId> {
    return this.launchAssignment(request, context);
  }
  isNoSlot(error: unknown): boolean {
    return error instanceof NoWorkSlot;
  }
}
