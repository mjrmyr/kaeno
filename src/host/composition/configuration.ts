import { dirname, resolve } from "node:path";
import { z } from "zod";

const executionSchema = z
  .object({
    provider: z.string().min(1),
    configFile: z.string().min(1),
  })
  .strict();
export type ExecutionConfiguration = z.output<typeof executionSchema>;

const schema = z
  .object({
    skills: z.array(z.string().min(1)).optional(),
    defaultModel: z.string().min(1).optional(),
    execution: executionSchema.prefault({
      provider: "docker",
      configFile: "./docker.json",
    }),
  })
  .strict();
export interface EnvironmentConfiguration {
  skills?: string[];
  defaultModel?: string;
  execution: ExecutionConfiguration;
}

export function parseEnvironmentConfiguration(
  value: unknown,
  configFile: string,
): EnvironmentConfiguration {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new Error(
      `Invalid Kaeno configuration ${configFile}: ${parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`,
    );
  }
  const config = parsed.data;
  return {
    skills: config.skills,
    defaultModel: config.defaultModel,
    execution: {
      ...config.execution,
      configFile: resolve(dirname(configFile), config.execution.configFile),
    },
  };
}
