import { expect, it } from "vitest";
import type {
  SandboxIdentity,
  SandboxOptions,
  SandboxProvider,
} from "../../src/extensions/execution/index.ts";

export interface SandboxProviderRig {
  provider: SandboxProvider;
  created(): number;
  existing(): number;
}

export function sandboxProviderContract(
  sandbox: SandboxIdentity,
  options: SandboxOptions,
  rig: () => SandboxProviderRig,
): void {
  it("ensures a sandbox idempotently", async () => {
    const { provider, created, existing } = rig();
    await provider.ensure(sandbox, options);
    await provider.ensure(sandbox, options);
    expect(created()).toBe(1);
    expect(existing()).toBe(1);
  });

  it("removes a sandbox safely more than once", async () => {
    const { provider, existing } = rig();
    await provider.ensure(sandbox, options);
    await provider.remove(sandbox);
    await provider.remove(sandbox);
    expect(existing()).toBe(0);
  });

  it("reconciles away sandboxes of inactive work and keeps active ones", async () => {
    const { provider, existing } = rig();
    await provider.ensure(sandbox, options);
    await provider.reconcile([sandbox]);
    expect(existing()).toBe(1);
    await provider.reconcile([]);
    expect(existing()).toBe(0);
  });
}
