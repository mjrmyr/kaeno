import { execFileSync } from "node:child_process";
import {
  commitMessageRule,
  followsCommitMessageRule,
} from "./commit-message.ts";

const base = process.argv[2];
if (base === undefined) {
  console.error("Usage: node scripts/check-history.ts <base-ref>");
  process.exit(1);
}
function git(...parts: string[]): string {
  return execFileSync("git", parts, { encoding: "utf8" });
}
const errors: string[] = [];
const commits = git("log", "--no-merges", "--format=%H", `${base}..HEAD`)
  .split("\n")
  .filter((sha) => sha !== "");
const offending = commits.filter(
  (sha) => !followsCommitMessageRule(git("log", "-1", "--format=%B", sha)),
);
if (offending.length) {
  errors.push(
    commitMessageRule,
    ...offending.map((sha) =>
      git("log", "-1", "--format=  %h %s", sha).trimEnd(),
    ),
  );
}
const addedDocs = git(
  "diff",
  "--diff-filter=A",
  "--name-only",
  `${base}...HEAD`,
  "--",
  "docs",
)
  .split("\n")
  .filter((path) => path !== "");
if (addedDocs.length) {
  errors.push(
    "Do not add design or plan docs; reference docs change only by editing existing files.",
    ...addedDocs.map((path) => `  ${path}`),
  );
}
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`History checks passed (${commits.length} commits).`);
}
