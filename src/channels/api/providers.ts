import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import type { ProviderAccess, ProviderChange } from "./provider-access.ts";

const loginInput = z.object({ type: z.enum(["api_key", "oauth"]) });
const promptAnswer = z.object({
  promptId: z.uuid(),
  value: z.string().min(1).max(16_384),
});

export async function serveProviderSettings(
  pathname: string,
  res: ServerResponse,
): Promise<boolean> {
  let asset;
  if (pathname === "/providers") {
    asset = { file: "providers.html", type: "text/html; charset=utf-8" };
  } else if (pathname === "/providers.js") {
    asset = { file: "providers.js", type: "text/javascript; charset=utf-8" };
  } else {
    return false;
  }
  const content = await readFile(new URL(asset.file, import.meta.url));
  res.writeHead(200, {
    "content-type": asset.type,
    "content-security-policy":
      "default-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  res.end(content);
  return true;
}

export async function serveProviderApi(
  providers: ProviderAccess,
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  readJson: (req: IncomingMessage) => Promise<unknown>,
): Promise<boolean> {
  const provider = /^\/v1\/providers\/([a-z0-9-]+)\/(login|credential)$/.exec(
    pathname,
  );
  const login = /^\/v1\/provider-logins\/([a-f0-9-]{36})(\/answer)?$/.exec(
    pathname,
  );
  if (pathname !== "/v1/providers" && !provider && !login) {
    return false;
  }

  function json(status: number, value: unknown): true {
    res.writeHead(status, {
      "cache-control": "no-store",
      "content-type": "application/json",
      "x-content-type-options": "nosniff",
    });
    res.end(JSON.stringify(value));
    return true;
  }

  function changed(result: ProviderChange): true {
    switch (result) {
      case "ok":
        return json(200, { ok: true });
      case "not-found":
        return json(404, { error: "Provider or sign-in not found" });
      case "conflict":
        return json(409, { error: "Provider or sign-in state changed" });
      case "invalid":
        return json(400, {
          error: "Unsupported sign-in method or invalid prompt answer",
        });
    }
  }

  try {
    if (
      req.method === "POST" &&
      req.headers["content-type"]?.split(";")[0]?.trim() !== "application/json"
    ) {
      return json(415, { error: "Expected application/json" });
    }
    if (pathname === "/v1/providers" && req.method === "GET") {
      return json(200, await providers.list());
    }
    if (provider && provider[2] === "login" && req.method === "POST") {
      const input = loginInput.safeParse(
        await readJson(req).catch(() => undefined),
      );
      if (!input.success) {
        return changed("invalid");
      }
      const result = providers.start(provider[1], input.data.type);
      return typeof result === "string" ? changed(result) : json(202, result);
    }
    if (provider && provider[2] === "credential" && req.method === "DELETE") {
      return changed(await providers.disconnect(provider[1]));
    }
    if (login) {
      const [, id, answer] = login;
      if (answer && req.method === "POST") {
        const input = promptAnswer.safeParse(
          await readJson(req).catch(() => undefined),
        );
        if (!input.success) {
          return changed("invalid");
        }
        return changed(
          providers.answer(id, input.data.promptId, input.data.value),
        );
      }
      if (!answer && req.method === "GET") {
        const attempt = providers.read(id);
        return attempt ? json(200, attempt) : changed("not-found");
      }
      if (!answer && req.method === "DELETE") {
        return changed(providers.cancel(id));
      }
    }
    return json(405, { error: "Method not allowed" });
  } catch {
    return json(500, { error: "Provider credential operation failed" });
  }
}
