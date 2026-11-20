import { expect, it } from "vitest";
import { githubPrompt, GITHUB_TOOLS } from "./index.ts";

it("advertises only selected tools", () => {
  expect(githubPrompt([])).toBeUndefined();
  const discovery = githubPrompt([GITHUB_TOOLS[0]]);
  expect(discovery).toContain("Use github_list_repositories");
  expect(discovery).not.toContain("Use github_checkout");
  expect(discovery).not.toContain("Use github_push");
  expect(discovery).not.toContain("Use github_fetch");
  const pushing = githubPrompt(["github_push"]);
  expect(pushing).toContain("kaeno/");
  expect(pushing).toContain("no force push");
  expect(pushing).not.toContain("Use github_pull_request");
  const pulls = githubPrompt(["github_pull_request"]);
  expect(pulls).toContain("ready-for-review");
  expect(pulls).toContain("wake the ticket");
  expect(githubPrompt(GITHUB_TOOLS)).toContain("Use github_fetch");
  expect(githubPrompt(GITHUB_TOOLS)).toContain(
    "GitHub controls which repositories it can reach",
  );
});

it("explains that only fetch and push need tools", () => {
  const prompt = githubPrompt(["github_checkout"]);
  expect(prompt).toContain("ordinary Git");
  expect(prompt).toContain("kaeno identity");
  expect(GITHUB_TOOLS).not.toContain("github_publish");
});
