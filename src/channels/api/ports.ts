export interface EgressEndpoint {
  name: string;
  upstream: string;
  headers: readonly string[];
}

export interface WebhookSecretAccess {
  describe(): string[];
  put(source: string, input: unknown): { source: string };
  remove(source: string): boolean;
}

export interface EgressAccess {
  describe(): EgressEndpoint[];
  put(name: string, input: unknown): EgressEndpoint;
  remove(name: string): boolean;
}

export interface BoundaryAccess {
  listBoundaries(): { name: string; hash: string; updatedAt: number }[];
  putBoundary(
    name: string,
    source: unknown,
  ): { name: string; hash: string; updatedAt: number };
  removeBoundary(name: string): boolean;
  listSecretNames(): string[];
  putSecret(name: string, input: unknown): { name: string };
  removeSecret(name: string): boolean;
  readIdentities(): { owner: readonly string[]; trusted: readonly string[] };
  putIdentities(input: unknown): {
    owner: readonly string[];
    trusted: readonly string[];
  };
}
