import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import {
  HISTORY_TOOLS,
  MEMORY_TOOLS,
  ROUTER_TOOLS,
  ROUTINE_TOOLS,
  AGENT_TOOLS,
  type ConversationSetup,
  type KaenoExtension,
  type ModelRef,
  type AgentEnvironment,
  type AgentOptions,
} from "../../core/application/index.ts";
import { DEFAULT_MODEL, KAENO_PERSONA, parseModelRef } from "./persona.ts";
import {
  loadBundledSkills,
  KAENO_ROUTER_SKILLS,
  skillsExtension,
  SKILL_TOOLS,
} from "../../extensions/skills/index.ts";
import type { InstalledExtension } from "./extensions.ts";
import { resolveExtensions, type ContributionPolicy } from "./contributions.ts";
import {
  parseEnvironmentConfiguration,
  type ExecutionConfiguration,
} from "./configuration.ts";

const ORCHESTRATION = AGENT_TOOLS.orchestration;
const CODING = (CodingTools.tools ?? []).map((tool) => tool.name);
const DEFAULT_AGENT_TOOLS = [
  ...CODING,
  ...ORCHESTRATION,
  ...AGENT_TOOLS.parent,
  ...ROUTER_TOOLS.ticket,
];

export interface LoadEnvironmentOptions {
  configFile: string;
  environment?: AgentEnvironment;
  maxDepth?: number;
  maxConcurrent?: number;
  defaultModel?: ModelRef;
  extensions?: readonly InstalledExtension[];
  policy?: ContributionPolicy;
}
export interface LoadedEnvironment {
  execution: ExecutionConfiguration;
  assistant: ConversationSetup;
  extensions: KaenoExtension[];
  agent: AgentOptions;
}

export async function loadEnvironment(
  options: LoadEnvironmentOptions,
): Promise<LoadedEnvironment> {
  const configFile = resolve(options.configFile);
  const config = parseEnvironmentConfiguration(
    JSON.parse(await readFile(configFile, "utf8")),
    configFile,
  );
  const catalog = await loadBundledSkills();
  const model =
    options.defaultModel ??
    (config.defaultModel ? parseModelRef(config.defaultModel) : DEFAULT_MODEL);
  const standard: KaenoExtension[] = [
    { durable: CodingTools },
    skillsExtension(),
  ];
  const contributions = resolveExtensions({
    extensions: options.extensions ?? [],
    standard,
    sourceSkills: catalog,
    assistantTools: [
      ...ROUTER_TOOLS.router,
      ...HISTORY_TOOLS,
      ...MEMORY_TOOLS,
      ...ROUTINE_TOOLS,
      ...SKILL_TOOLS,
    ],
    agentTools: [...DEFAULT_AGENT_TOOLS, ...SKILL_TOOLS],
    policy: options.policy,
    skills: config.skills,
    routerSkills: KAENO_ROUTER_SKILLS,
  });
  function setupFor(role: "assistant" | "agent"): ConversationSetup {
    const assigned = contributions.resolve(role);
    return {
      model,
      instructions: role === "assistant" ? KAENO_PERSONA : "",
      tools: assigned.tools,
      bindings: [
        ...assigned.bindings,
        ...(assigned.skillBinding ? [assigned.skillBinding] : []),
      ],
    };
  }
  return {
    execution: config.execution,
    assistant: setupFor("assistant"),
    extensions: [
      ...standard,
      ...(options.extensions ?? []).map((extension) => extension.runtime),
    ],
    agent: {
      setup: setupFor("agent"),
      environment: options.environment,
      tools: contributions.agentTools,
      maxDepth: options.maxDepth ?? 2,
      maxConcurrent: options.maxConcurrent ?? 4,
    },
  };
}
