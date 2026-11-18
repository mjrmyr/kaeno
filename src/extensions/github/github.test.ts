import { expect, it } from "vitest";
import {
  githubBinding,
  githubPrompt,
  readGitHubInstallation,
  GITHUB_TOOLS,
} from "./index.ts";

it("binds only an installation and rejects old policy-bearing bindings", () => {
  const binding = githubBinding(12);
  expect(binding).toEqual({
    owner: "kaeno-github",
    version: 2,
    value: { installationId: 12 },
  });
  expect(readGitHubInstallation(binding)).toBe(12);
  expect(readGitHubInstallation(undefined)).toBeUndefined();
  expect(() =>
    readGitHubInstallation({
      ...binding,
      version: 1,
      value: {
        policy: "coder",
        installationId: 12,
        repositoryIds: [34],
        permissions: ["read"],
      },
    }),
  ).toThrow("unsupported");
  expect(() =>
    readGitHubInstallation({ ...binding, value: { installationId: "bad" } }),
  ).toThrow();
  expect(() => githubBinding(0)).toThrow();
});

it("advertises only selected tools and distinguishes missing assignment from missing tools", () => {
  expect(githubPrompt([], true)).toBeUndefined();
  expect(githubPrompt([GITHUB_TOOLS[0]], false)).toContain(
    "no installation is assigned",
  );
  const discovery = githubPrompt([GITHUB_TOOLS[0]], true);
  expect(discovery).toContain("Use github_list_repositories");
  expect(discovery).not.toContain("Use github_checkout");
  expect(discovery).not.toContain("Use github_push");
  expect(discovery).not.toContain("Use github_fetch");
  const pushing = githubPrompt(["github_push"], true);
  expect(pushing).toContain("kaeno/");
  expect(pushing).toContain("no force push");
  expect(pushing).not.toContain("Use github_pull_request");
  const pulls = githubPrompt(["github_pull_request"], true);
  expect(pulls).toContain("ready-for-review");
  expect(pulls).toContain("wake the ticket");
  expect(githubPrompt(GITHUB_TOOLS, true)).toContain("Use github_fetch");
  expect(githubPrompt(GITHUB_TOOLS, true)).toContain(
    "GitHub controls accessible repositories and permissions",
  );
});

it("explains that only fetch and push need tools", () => {
  const prompt = githubPrompt(["github_checkout"], true);
  expect(prompt).toContain("ordinary Git");
  expect(prompt).toContain("kaeno identity");
  expect(GITHUB_TOOLS).not.toContain("github_publish");
});
