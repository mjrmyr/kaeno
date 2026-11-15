import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { EnvironmentServer } from "../extensions/execution/index.ts";
import { setupSsh } from "../extensions/github/index.ts";
import { browserRecipe } from "../extensions/browser/index.ts";
import { WorkMcpHost } from "../extensions/mcp/index.ts";
const mcp = new WorkMcpHost([browserRecipe]);
const token = process.env.KAENO_ENV_TOKEN ?? "";
if (token.length < 32) {
  throw new Error("KAENO_ENV_TOKEN must be set");
}
console.log(
  `github ssh: ${(await setupSsh()) ? "configured" : "no key mounted"}`,
);
const port = Number(process.env.PORT ?? 7070);
const environmentServer = new EnvironmentServer(
  token,
  (cwd) => new NodeExecutionEnv({ cwd }),
  process.cwd(),
  mcp,
);
const server = environmentServer.server.listen(port, () =>
  console.log(`envd listening on :${port}, cwd ${process.cwd()}`),
);
process.once("SIGTERM", () => {
  server.close();
  void Promise.all([
    environmentServer.managedCommands.close(),
    mcp.close(),
  ]).then(
    () => process.exit(0),
    (error: unknown) => {
      console.error("envd shutdown failed", error);
      process.exit(1);
    },
  );
});
