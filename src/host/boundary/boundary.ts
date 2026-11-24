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

export type Crossing =
  | { readonly status: "done"; readonly output: unknown }
  | { readonly status: "denied"; readonly reason: string }
  | { readonly status: "escalated"; readonly reason: string };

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
  secret(name: string): string;
  rotate(name: string, value: string): void;
  fetch(url: string, init?: RequestInit): Promise<Response>;
  connect(upstream: string): Promise<Duplex>;
  readonly state: Map<string, unknown>;
}

export interface Boundary {
  readonly name: string;
  readonly secrets: readonly string[];
  readonly upstreams: readonly string[];
  policy?(
    action: Action,
    context: BoundaryContext,
  ): Decision | Promise<Decision>;
  broker?(action: Action, context: BoundaryContext): Promise<unknown>;
  mapper?(
    delivery: Delivery,
    context: BoundaryContext,
  ): InboundEvent[] | Promise<InboundEvent[]>;
}

export interface Host {
  readonly identities: Identities;
  secret(name: string): string | undefined;
  rotate(name: string, value: string): void;
  fetch(url: string, init?: RequestInit): Promise<Response>;
  connect(upstream: string): Promise<Duplex>;
  state(boundary: string): Map<string, unknown>;
}

export class BoundaryViolation extends Error {}

function origin(upstream: string): string {
  const url = new URL(upstream);
  return `${url.protocol}//${url.host}`;
}

export function contextFor(boundary: Boundary, host: Host): BoundaryContext {
  const secrets = new Set(boundary.secrets);
  const upstreams = new Set(boundary.upstreams.map(origin));
  function declaredSecret(name: string): string {
    if (!secrets.has(name)) {
      throw new BoundaryViolation(
        `${boundary.name} did not declare secret ${name}`,
      );
    }
    return name;
  }
  function declaredUpstream(target: string): string {
    if (!upstreams.has(origin(target))) {
      throw new BoundaryViolation(
        `${boundary.name} did not declare upstream ${origin(target)}`,
      );
    }
    return target;
  }
  return {
    identities: host.identities,
    secret(name) {
      const value = host.secret(declaredSecret(name));
      if (value === undefined) {
        throw new BoundaryViolation(`secret ${name} is not configured`);
      }
      return value;
    },
    rotate(name, value) {
      host.rotate(declaredSecret(name), value);
    },
    fetch(url, init) {
      return host.fetch(declaredUpstream(url), { ...init, redirect: "manual" });
    },
    connect(upstream) {
      return host.connect(declaredUpstream(upstream));
    },
    state: host.state(boundary.name),
  };
}

export async function cross(
  boundary: Boundary,
  action: Action,
  host: Host,
): Promise<Crossing> {
  if (!boundary.broker) {
    throw new BoundaryViolation(`${boundary.name} has no broker`);
  }
  const context = contextFor(boundary, host);
  const decision = boundary.policy
    ? await boundary.policy(action, context)
    : ({ verdict: "allow" } as const);
  if (decision.verdict === "deny") {
    return { status: "denied", reason: decision.reason };
  }
  if (decision.verdict === "escalate") {
    return { status: "escalated", reason: decision.reason };
  }
  return { status: "done", output: await boundary.broker(action, context) };
}

export function authorityOf(
  identities: Identities,
  actor: Identity,
): Authority {
  if (identities.owner.includes(actor)) {
    return "owner";
  }
  return identities.trusted.includes(actor) ? "trusted" : "none";
}

export async function receive(
  boundary: Boundary,
  delivery: Delivery,
  host: Host,
): Promise<AdmittedEvent[]> {
  if (!boundary.mapper) {
    throw new BoundaryViolation(`${boundary.name} has no mapper`);
  }
  const events = await boundary.mapper(delivery, contextFor(boundary, host));
  return events.map((event) => ({
    ...event,
    authority: authorityOf(host.identities, event.actor),
  }));
}
