import { inspect } from "node:util";
import { startHost } from "./start.ts";

const host = await startHost(process.env);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void host.close().then(
      () => process.exit(0),
      (error) => {
        console.error(inspect(error, { depth: null }));
        process.exit(1);
      },
    );
  });
}
