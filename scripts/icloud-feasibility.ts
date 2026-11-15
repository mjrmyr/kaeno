import { run } from "../src/extensions/icloud/index.ts";

try {
  const result = await run(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (
    result.mail.status !== "ok" ||
    result.calendar.status !== "read-succeeded"
  ) {
    process.exitCode = 1;
  }
} catch {
  process.stderr.write(
    "iCloud feasibility refused: explicit opt-in, valid bounded selection and protected secret file required. See docs/plans/icloud/feasibility.md.\n",
  );
  process.exitCode = 1;
}
