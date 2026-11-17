import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  commitMessageRule,
  followsCommitMessageRule,
} from "./commit-message.ts";

const path = process.argv[2];
if (path === undefined) {
  console.error("Usage: node scripts/check-commit-message.ts <message-file>");
  process.exit(1);
}
const message = execFileSync("git", ["stripspace", "--strip-comments"], {
  input: readFileSync(path, "utf8"),
  encoding: "utf8",
});
if (!followsCommitMessageRule(message)) {
  console.error(commitMessageRule);
  process.exitCode = 1;
}
