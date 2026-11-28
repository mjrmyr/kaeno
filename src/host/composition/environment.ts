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
  withDefinitionSources,
  type DefinitionSource,
  type Diagnostic,
} from "../../extensions/definitions/index.ts";
import {
  loadSkills,
  skillsExtension,
  SKILL_TOOLS,
  SkillCatalog,
} from "../../extensions/skills/index.ts";
import type { InstalledExtension } from "../../extensions/contributions/index.ts";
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

async function packagesFrom<Source extends { alias: string }, Item>(
  sources: readonly Source[],
  snapshotSource: (source: Source) => Promise<{
    packages: readonly Item[];
    diagnostics: readonly Diagnostic[];
  }>,
): Promise<{
  packages: Item[];
  diagnostics: Diagnostic[];
  invalidSources: string[];
}> {
  const packages: Item[] = [];
  const diagnostics: Diagnostic[] = [];
  const invalidSources: string[] = [];
  for (const source of sources) {
    const snapshot = await snapshotSource(source);
    packages.push(...snapshot.packages);
    diagnostics.push(...snapshot.diagnostics);
    if (snapshot.diagnostics.length) {
      invalidSources.push(source.alias);
    }
  }
  return { packages, diagnostics, invalidSources };
}

export interface LoadEnvironmentOptions {
  configFile: string;
  sourceMode?: "refresh" | "offline";
  skillSources?: readonly DefinitionSource[];
  routerSkills?: readonly string[];
  environment?: AgentEnvironment;
  maxDepth?: number;
  maxConcurrent?: number;
  defaultModel?: ModelRef;
  extensions?: readonly InstalledExtension[];
  policy?: ContributionPolicy;
  signal?: AbortSignal;
}
export interface LoadedEnvironment {
  execution: ExecutionConfiguration;
  assistant: ConversationSetup;
  extensions: KaenoExtension[];
  agent: AgentOptions;
  diagnostics: Diagnostic[];
}

export async function loadEnvironment(
  options: LoadEnvironmentOptions,
): Promise<LoadedEnvironment> {
  const configFile = resolve(options.configFile);
  const config = parseEnvironmentConfiguration(
    JSON.parse(await readFile(configFile, "utf8")),
    configFile,
  );
  const aliases = [
    ...config.repositories.map((source) => source.repository),
    ...config.directories.map((source) => source.alias),
    ...(options.skillSources ?? []).map((source) => source.alias),
  ];
  if (new Set(aliases).size !== aliases.length) {
    throw new Error("Duplicate skill source alias");
  }
  return withDefinitionSources(
    {
      directory: config.sourceDirectory,
      repositories: config.repositories,
      directories: config.directories,
      readers: (options.extensions ?? []).flatMap(
        (extension) => extension.definitionReaders ?? [],
      ),
      mode: options.sourceMode,
      signal: options.signal,
    },
    async (sources) => {
      const skillPackages = await packagesFrom(
        [...sources.skills, ...(options.skillSources ?? [])],
        (source) => source.snapshot("SKILL.md"),
      );
      const loaded = await loadSkills(skillPackages.packages);
      const catalog = loaded.catalog.merge(
        new SkillCatalog([], skillPackages.invalidSources),
      );
      const diagnostics = [...skillPackages.diagnostics, ...loaded.diagnostics];
      if (config.skills === undefined && diagnostics.length > 0) {
        throw new Error(
          `Cannot select all configured skills: invalid skill packages. ${diagnostics.map((item) => `${item.location}: ${item.message}`).join("; ")}`,
        );
      }
      const model =
        options.defaultModel ??
        (config.defaultModel
          ? parseModelRef(config.defaultModel)
          : DEFAULT_MODEL);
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
        routerSkills: options.routerSkills,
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
      const assistant = setupFor("assistant");
      const setup = setupFor("agent");
      return {
        execution: config.execution,
        assistant,
        extensions: [
          ...standard,
          ...(options.extensions ?? []).flatMap((extension) =>
            extension.runtime ? [extension.runtime] : [],
          ),
        ],
        agent: {
          setup,
          environment: options.environment,
          tools: contributions.agentTools,
          maxDepth: options.maxDepth ?? 2,
          maxConcurrent: options.maxConcurrent ?? 4,
        },
        diagnostics,
      };
    },
  );
}
