import type { Duplex } from "node:stream";

export type Identity = `${string}:${string}`;

export interface Identities {
  readonly owner: readonly Identity[];
  readonly trusted: readonly Identity[];
}

export interface Action {
  readonly operation: string;
  readonly input: unknown;
}

export type Decision =
  | { readonly verdict: "allow" }
  | { readonly verdict: "deny"; readonly reason: string }
  | { readonly verdict: "escalate"; readonly reason: string };

export type ActionResult =
  | { readonly verdict: "allow"; readonly output: unknown }
  | { readonly verdict: "deny"; readonly reason: string }
  | { readonly verdict: "escalate"; readonly reason: string };

export interface Delivery {
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Buffer;
}

export interface InboundEvent {
  readonly id: string;
  readonly thread: string;
  readonly actor: Identity;
  readonly text: string;
}

export type Authority = "owner" | "trusted" | "none";

export interface AdmittedEvent extends InboundEvent {
  readonly authority: Authority;
}

export interface BoundaryContext {
  readonly identities: Identities;
  readonly state: Map<string, unknown>;
  readSecret(name: string): string;
  rotateSecret(name: string, value: string): void;
  fetch(url: string, init?: RequestInit): Promise<Response>;
  connect(upstream: string): Promise<Duplex>;
}

export interface Boundary {
  readonly name: string;
  readonly description: string;
  readonly secrets: readonly string[];
  readonly upstreams: readonly string[];
  decide?(
    action: Action,
    context: BoundaryContext,
  ): Decision | Promise<Decision>;
  perform?(action: Action, context: BoundaryContext): Promise<unknown>;
  readDelivery?(
    delivery: Delivery,
    context: BoundaryContext,
  ): InboundEvent[] | Promise<InboundEvent[]>;
}

export interface BoundaryHost {
  readonly identities: Identities;
  readSecret(name: string): string | undefined;
  writeSecret(name: string, value: string): void;
  fetch(url: string, init?: RequestInit): Promise<Response>;
  connect(upstream: string): Promise<Duplex>;
  getState(boundary: string): Map<string, unknown>;
}

export class BoundaryViolation extends Error {}

export function toOrigin(url: string): string {
  const parsed = new URL(url);
  return `${parsed.protocol}//${parsed.host}`;
}

export function createContext(
  boundary: Boundary,
  host: BoundaryHost,
): BoundaryContext {
  const declaredOrigins = boundary.upstreams.map(toOrigin);
  function assertDeclaredSecret(name: string): void {
    if (!boundary.secrets.includes(name)) {
      throw new BoundaryViolation(
        `${boundary.name} did not declare secret ${name}`,
      );
    }
  }
  function assertDeclaredUpstream(url: string): void {
    if (!declaredOrigins.includes(toOrigin(url))) {
      throw new BoundaryViolation(
        `${boundary.name} did not declare upstream ${toOrigin(url)}`,
      );
    }
  }
  return {
    identities: host.identities,
    state: host.getState(boundary.name),
    readSecret(name) {
      assertDeclaredSecret(name);
      const value = host.readSecret(name);
      if (value === undefined) {
        throw new BoundaryViolation(`secret ${name} is not configured`);
      }
      return value;
    },
    rotateSecret(name, value) {
      assertDeclaredSecret(name);
      host.writeSecret(name, value);
    },
    fetch(url, init) {
      assertDeclaredUpstream(url);
      return host.fetch(url, { ...init, redirect: "manual" });
    },
    connect(upstream) {
      assertDeclaredUpstream(upstream);
      return host.connect(upstream);
    },
  };
}

export async function performAction(
  boundary: Boundary,
  action: Action,
  host: BoundaryHost,
): Promise<ActionResult> {
  if (!boundary.perform) {
    throw new BoundaryViolation(`${boundary.name} cannot perform actions`);
  }
  const context = createContext(boundary, host);
  const decision = boundary.decide
    ? await boundary.decide(action, context)
    : ({ verdict: "allow" } as const);
  if (decision.verdict !== "allow") {
    return decision;
  }
  return { verdict: "allow", output: await boundary.perform(action, context) };
}

export async function readDelivery(
  boundary: Boundary,
  delivery: Delivery,
  host: BoundaryHost,
): Promise<InboundEvent[]> {
  if (!boundary.readDelivery) {
    throw new BoundaryViolation(`${boundary.name} cannot read deliveries`);
  }
  return boundary.readDelivery(delivery, createContext(boundary, host));
}

export function resolveAuthority(
  identities: Identities,
  actor: Identity,
): Authority {
  if (identities.owner.includes(actor)) {
    return "owner";
  }
  return identities.trusted.includes(actor) ? "trusted" : "none";
}

export function admitEvents(
  events: readonly InboundEvent[],
  identities: Identities,
): AdmittedEvent[] {
  return events.map((event) => ({
    ...event,
    authority: resolveAuthority(identities, event.actor),
  }));
}
