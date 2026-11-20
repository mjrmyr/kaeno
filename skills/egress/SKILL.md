---
name: egress
description: Use when a task needs an external service that requires credentials, or when the owner asks how to connect, change or remove one. Explains Kaeno's owner-configured egress endpoints and gives the owner the exact request to set one up.
---

# Egress endpoints

Kaeno never holds service credentials in a conversation or sandbox. The owner stores them on the host as **egress endpoints**: a name, an upstream URL, and headers the host adds to every request. Workers call `$KAENO_EGRESS_URL/<name>/<path>`; the host forwards to `<upstream>/<path>` with those headers. Only the owner can create, change or remove endpoints. Kaeno cannot, and must never ask for a credential in a message.

## Using an endpoint (workers)

- `curl -s "$KAENO_EGRESS_URL/"` lists the endpoints: name, upstream and the names of the headers the host adds, never their values.
- Call `$KAENO_EGRESS_URL/<name>/<path>` in place of `<upstream>/<path>`; query strings pass through. Paths cannot leave the upstream, and redirects are returned, not followed.
- Configured header values are replaced with `[redacted]` if a response echoes them.
- What a request may do is decided by the credential's own permissions at the provider.

## Asking the owner for a new endpoint

When a task needs a service without an endpoint, stop and report what the owner should configure. Find out from the service's documentation:

- **name**: short, lowercase, e.g. `zotero` or `linear`.
- **upstream**: the narrowest base URL that covers the task, e.g. `https://api.zotero.org/users/<id>` rather than the whole API, because requests can never leave it.
- **headers**: the header carrying the credential and its exact format (e.g. `Authorization: Bearer <token>`), plus any fixed headers the API requires.
- **credential**: where the owner creates it and the least access the task needs (read-only when possible).

Then give the owner the request with the blanks marked, for example:

```sh
curl -X PUT <kaeno-api>/v1/egress/<name> \
  -H "authorization: Bearer $KAENO_TOKEN" \
  -d '{"upstream":"<upstream>","headers":{"<Header-Name>":"<credential>"}}'
```

`<kaeno-api>` is the address the owner reaches Kaeno's API at, and `KAENO_TOKEN` is their API token. Never fill in or ask for the credential yourself.

## Managing endpoints (owner)

- `PUT <kaeno-api>/v1/egress/<name>` creates or replaces one; rotating a key is the same request with the new value.
- `GET <kaeno-api>/v1/egress` lists them without secret values.
- `DELETE <kaeno-api>/v1/egress/<name>` removes one.

Changes apply to the next request; no restart is needed. A worker that should use a newly added endpoint only needs to be told it exists.
