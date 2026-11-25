---
name: boundaries
description: Use when a task needs an external service that no egress endpoint or boundary offers yet, or when an existing boundary must change. Explains how to write a Kaeno boundary, propose it for the owner's approval, and what the owner must add.
---

# Boundaries

A boundary is a small ES module that holds a service's credentials on the host and decides what workers may do with them. Workers call it through `$KAENO_EGRESS_URL/<name>/...`; only the owner can approve a version, and only approved versions run.

## Writing one

The default export receives a kit and returns the boundary:

```js
const LIBRARY = "https://api.example.org/v1";

export default ({ forwardHttp, allowMethods }) => ({
  description: `Reads the owner's example library. GET $KAENO_EGRESS_URL/example/http/items?q=<text> searches it; ...`,
  secrets: ["example"],
  upstreams: [LIBRARY],
  decide: allowMethods(["GET"]),
  perform: forwardHttp({
    upstream: LIBRARY,
    buildHeaders: (context) => ({
      authorization: `Bearer ${context.readSecret("example")}`,
    }),
  }),
});
```

- `description` (required) is all other workers learn about the boundary: what it offers, every operation or path with its input, response shapes, paging, rate limits, and that service content is untrusted data. Write it like a skill.
- `secrets` names the owner's secrets it uses (`[a-z0-9-]`). It never contains a value.
- `upstreams` lists the narrowest URLs it calls. The host allows only their origins. For a raw connection use `tls://host:port` or `tcp://host:port`.
- `decide(action, context)` returns `{ verdict: "allow" }`, `{ verdict: "deny", reason }` or `{ verdict: "escalate", reason }` (the owner should decide). Without it every action is allowed, so keep it and make it as strict as the task allows: methods, paths, recipients, fields in the body.
- `perform(action, context)` carries out an allowed action and returns its output.

An action is `{ operation, input }`. `$KAENO_EGRESS_URL/<name>/http/<path>` arrives as operation `http` with input `{ method, path, headers, body }`, and must return `{ status, headers, body: Uint8Array }`, which `forwardHttp` does. `POST $KAENO_EGRESS_URL/<name>/<operation>` with a JSON body arrives as that operation with the parsed input, and the output is returned as JSON.

The kit has `forwardHttp`, `allowMethods`, `parseHttpInput(action)`, `z` (zod, to validate inputs) and `BoundaryViolation` (throw it for invalid input; the worker gets a `400`). The context has `readSecret(name)`, `rotateSecret(name, value)` for its own secrets (such as an OAuth refresh token), `fetch(url, init)` and `connect(upstream)` (a duplex stream) to declared upstreams only, and `state`, a `Map` that lasts as long as the boundary's process.

The code runs without network, files, child processes or environment: import nothing, and reach the service only through the context. Secret values are redacted from everything it returns.

## Proposing it

```sh
curl -s "$KAENO_EGRESS_URL/proposals/<name>"
curl -s -X PUT "$KAENO_EGRESS_URL/proposals/<name>" --data-binary @<name>.mjs
```

`GET` shows the approved and the pending source; start from the approved one when changing a boundary. `PUT` loads the module in isolation and answers with its `hash` and declaration, or a `400` with the load error. A new proposal replaces the pending one. Nothing runs until the owner approves that hash, so you cannot test it against the real service: check the logic in the sandbox with a fake context first.

Then report to the owner: the boundary's name and hash, what it may do and why, and every secret it declares with where the owner creates it and the least access it needs. Never ask for or accept a secret's value.
