import type { Context } from "@earendil-works/chord";
import {
  defineExtension,
  type ConversationId,
  type Extension,
  type TaskId,
  type ToolRegistration,
  type UserInput,
} from "@earendil-works/pi-durable";
import type { Binding } from "../conversation/index.ts";
import { createAgentCommands, NoAgentSlot } from "./commands.ts";
import type { AgentReports, AgentRuntime, AgentSettings } from "./model.ts";
import {
  assertAgentRunEnvironmentsUnchanged,
  reconcileEnvironment,
  validateSavedBindings,
} from "./recovery.ts";
import { createAgentTask } from "./task.ts";
import { AGENT_EXTENSION } from "./tools.ts";
export class Agents {
  readonly extension: Extension;
  readonly orchestrationTools: ToolRegistration[];
  readonly parentTools: ToolRegistration[];
  private readonly harness: () => AgentRuntime;
  private readonly settings: AgentSettings;
  private readonly reports: AgentReports;
  private readonly launchAssignment: ReturnType<
    typeof createAgentCommands
  >["launchAssignment"];
  constructor(
    harness: () => AgentRuntime,
    reports: AgentReports,
    settings: AgentSettings,
  ) {
    this.harness = harness;
    this.settings = settings;
    this.reports = reports;
    const task = createAgentTask(harness, reports, settings);
    const commands = createAgentCommands(harness, reports, settings, task);
    this.orchestrationTools = commands.orchestrationTools;
    this.parentTools = commands.parentTools;
    this.launchAssignment = commands.launchAssignment;
    this.extension = defineExtension({
      name: AGENT_EXTENSION,
      tools: [...this.orchestrationTools, ...this.parentTools],
      tasks: [task],
    });
  }
  async assertAgentRunEnvironmentsUnchanged(context: Context): Promise<void> {
    await assertAgentRunEnvironmentsUnchanged(
      this.harness,
      this.settings,
      context,
    );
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
  launch(
    request: {
      owner: ConversationId;
      key: string;
      ticket: string;
      title: string;
      content: UserInput;
      conversation: ConversationId;
      environmentId?: string;
      reserve: number;
    },
    context: Context,
  ): Promise<TaskId> {
    return this.launchAssignment(request, context);
  }
  isNoSlot(error: unknown): boolean {
    return error instanceof NoAgentSlot;
  }
}
