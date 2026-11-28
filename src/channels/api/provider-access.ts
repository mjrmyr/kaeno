import type { AuthEvent, AuthPrompt, AuthType } from "@earendil-works/pi-ai";

export interface ProviderDescription {
  id: string;
  name: string;
  methods: { type: AuthType; label: string }[];
  stored: AuthType | null;
}

export interface ProviderLogin {
  id: string;
  status: "pending" | "connected" | "failed" | "cancelled";
  events: readonly AuthEvent[];
  prompt:
    | (Omit<AuthPrompt, "signal"> & {
        id: string;
        options?: Extract<AuthPrompt, { type: "select" }>["options"];
      })
    | null;
}

export type ProviderChange = "ok" | "not-found" | "conflict" | "invalid";

export interface ProviderAccess {
  list(): Promise<ProviderDescription[]>;
  start(providerId: string, type: AuthType): ProviderChange | { id: string };
  read(id: string): ProviderLogin | undefined;
  answer(id: string, promptId: string, value: string): ProviderChange;
  cancel(id: string): ProviderChange;
  disconnect(providerId: string): Promise<ProviderChange>;
}
