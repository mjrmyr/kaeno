import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { EnvironmentServer } from "../extensions/execution/index.ts";
const token = process.env.KAENO_ENV_TOKEN ?? "";
if (token.length < 32) {
  throw new Error("KAENO_ENV_TOKEN must be set");
}
const port = Number(process.env.PORT ?? 7070);
new EnvironmentServer(
  token,
  (cwd) => new NodeExecutionEnv({ cwd }),
).server.listen(port, () =>
  console.log(`envd listening on :${port}, cwd ${process.cwd()}`),
);
