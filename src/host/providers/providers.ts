import type { AuthPrompt, AuthType, Provider } from "@earendil-works/pi-ai";
import type { Models, MutableModels } from "@earendil-works/pi-ai/models";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { randomUUID } from "node:crypto";
import type {
  ProviderAccess,
  ProviderChange,
  ProviderDescription,
  ProviderLogin,
} from "../../channels/api/index.ts";
import { DEFAULT_AUTH_FILE, FileCredentialStore } from "../auth/index.ts";

export async function openProviders(env: NodeJS.ProcessEnv): Promise<{
  models: MutableModels;
  management: ProviderManagement;
}> {
  const credentials = new FileCredentialStore(
    env.KAENO_AUTH_FILE ?? DEFAULT_AUTH_FILE,
  );
  if (env.KAENO_AUTH_SEED_FILE) {
    console.log(
      `credential seed: ${await credentials.importSeed(env.KAENO_AUTH_SEED_FILE)}`,
    );
  }
  const models = builtinModels({ credentials });
  return { models, management: new ProviderManagement(models, credentials) };
}

const loginLifetime = 10 * 60_000;

function signInMethods(provider: Provider): ProviderDescription["methods"] {
  const methods: ProviderDescription["methods"] = [];
  const { apiKey, oauth } = provider.auth;
  if (oauth) {
    methods.push({ type: "oauth", label: oauth.loginLabel ?? oauth.name });
  }
  if (apiKey?.login) {
    methods.push({ type: "api_key", label: apiKey.name });
  }
  return methods;
}

function cloudKeyMethod(providerId: string): string | undefined {
  switch (providerId) {
    case "amazon-bedrock":
      return "bearer-token";
    case "google-vertex":
      return "api-key";
  }
}

interface Attempt {
  providerId: string;
  view: ProviderLogin;
  abort: AbortController;
  answer?: (id: string, value: string) => "ok" | "conflict" | "invalid";
  expiry: NodeJS.Timeout;
}

export class ProviderManagement implements ProviderAccess {
  private readonly attempts = new Map<string, Attempt>();
  private readonly operations = new Map<string, Promise<void>>();
  private closed = false;
  private readonly models: Models;
  private readonly credentials: FileCredentialStore;

  constructor(models: Models, credentials: FileCredentialStore) {
    this.models = models;
    this.credentials = credentials;
  }

  async list(): Promise<ProviderDescription[]> {
    const stored = new Map(
      (await this.credentials.list()).map(({ providerId, type }) => [
        providerId,
        type,
      ]),
    );
    return this.models.getProviders().map((provider) => ({
      id: provider.id,
      name: provider.name,
      methods: signInMethods(provider),
      stored: stored.get(provider.id) ?? null,
    }));
  }

  start(providerId: string, type: AuthType): ProviderChange | { id: string } {
    const provider = this.models.getProvider(providerId);
    if (!provider) {
      return "not-found";
    }
    if (!signInMethods(provider).some((method) => method.type === type)) {
      return "invalid";
    }
    if (this.closed || this.operations.has(providerId)) {
      return "conflict";
    }

    for (const [id, previous] of this.attempts) {
      if (previous.providerId === providerId) {
        clearTimeout(previous.expiry);
        this.attempts.delete(id);
      }
    }
    const id = randomUUID();
    const attempt: Attempt = {
      providerId,
      view: { id, status: "pending", events: [], prompt: null },
      abort: new AbortController(),
      expiry: setTimeout(() => {
        attempt.abort.abort();
        this.attempts.delete(id);
      }, loginLifetime).unref(),
    };
    this.attempts.set(id, attempt);
    const login = this.runLogin(attempt, providerId, type).finally(() => {
      this.operations.delete(providerId);
    });
    this.operations.set(providerId, login);
    return { id };
  }

  private async runLogin(attempt: Attempt, providerId: string, type: AuthType) {
    const { signal } = attempt.abort;
    try {
      const deviceId = await this.credentials.getDeviceId();
      signal.throwIfAborted();
      await this.models.login(
        providerId,
        type,
        {
          signal,
          prompt: (prompt) => this.browserPrompt(attempt, providerId, prompt),
          notify(event) {
            if (!signal.aborted) {
              attempt.view.events = [...attempt.view.events.slice(-15), event];
            }
          },
        },
        { agentName: "Kaeno", getDeviceId: () => deviceId },
      );
      attempt.view.status = "connected";
    } catch {
      attempt.view.status = signal.aborted ? "cancelled" : "failed";
    } finally {
      attempt.view.events = [];
      attempt.view.prompt = null;
      attempt.answer = undefined;
    }
  }

  private async browserPrompt(
    attempt: Attempt,
    providerId: string,
    prompt: AuthPrompt,
  ): Promise<string> {
    if (providerId === "github-copilot" && prompt.type === "text") {
      return "";
    }
    const cloudMethod = cloudKeyMethod(providerId);
    if (cloudMethod && prompt.type === "select") {
      const options = prompt.options.filter(({ id }) => id === cloudMethod);
      if (!options.length) {
        throw new Error("No browser sign-in method for this cloud provider");
      }
      return this.prompt(attempt, { ...prompt, options });
    }
    if (cloudMethod && prompt.type !== "secret") {
      throw new Error(
        "Cloud profiles and credential paths are host configuration",
      );
    }
    return this.prompt(attempt, prompt);
  }

  private async prompt(attempt: Attempt, prompt: AuthPrompt): Promise<string> {
    const { signal: promptSignal, ...view } = prompt;
    const signal = promptSignal
      ? AbortSignal.any([promptSignal, attempt.abort.signal])
      : attempt.abort.signal;
    signal.throwIfAborted();
    const id = randomUUID();
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    function abort() {
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
    attempt.view.prompt = { ...view, id };
    attempt.answer = (promptId, value) => {
      if (promptId !== id || signal.aborted) {
        return "conflict";
      }
      if (
        view.type === "select" &&
        !view.options.some((option) => option.id === value)
      ) {
        return "invalid";
      }
      attempt.answer = undefined;
      attempt.view.prompt = null;
      resolve(value);
      return "ok";
    };
    try {
      return await promise;
    } finally {
      signal.removeEventListener("abort", abort);
      if (attempt.view.prompt?.id === id) {
        attempt.view.prompt = null;
        attempt.answer = undefined;
      }
    }
  }

  read(id: string): ProviderLogin | undefined {
    return this.attempts.get(id)?.view;
  }

  answer(id: string, promptId: string, value: string): ProviderChange {
    const attempt = this.attempts.get(id);
    if (!attempt) {
      return "not-found";
    }
    return attempt.answer?.(promptId, value) ?? "conflict";
  }

  cancel(id: string): ProviderChange {
    const attempt = this.attempts.get(id);
    if (!attempt) {
      return "not-found";
    }
    attempt.abort.abort();
    return "ok";
  }

  async disconnect(providerId: string): Promise<ProviderChange> {
    if (!this.models.getProvider(providerId)) {
      return "not-found";
    }
    if (this.closed || this.operations.has(providerId)) {
      return "conflict";
    }
    const removal = this.models.logout(providerId);
    this.operations.set(providerId, removal);
    try {
      await removal;
      return "ok";
    } finally {
      this.operations.delete(providerId);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const attempt of this.attempts.values()) {
      clearTimeout(attempt.expiry);
      attempt.abort.abort();
    }
    this.attempts.clear();
    await Promise.allSettled(this.operations.values());
  }
}
