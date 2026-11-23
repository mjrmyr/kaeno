---
name: egress
description: Use when the owner asks how to connect, change or remove an external service, or when a worker reports that a task needs a service without an egress endpoint. Explains Kaeno's owner-configured egress endpoints and how to hand the owner the exact request to set one up.
---

# Egress endpoints

Kaeno never holds service credentials in a conversation or sandbox. The owner stores them on the host as **egress endpoints**: a name, an upstream URL, and headers the host adds to every request. Workers call `$KAENO_EGRESS_URL/<name>/<path>`; the host forwards it to `<upstream>/<path>` with those headers, refuses paths that would leave the upstream, and returns redirects instead of following them. Only the owner can create, change or remove endpoints. Kaeno cannot, and must never ask for or accept a credential in a message: if the owner sends one, tell them to rotate it.

## Turning a need into a setup request

When the owner wants a new service, or a worker reports a missing endpoint, work out (from the worker's report, or by asking a worker to check the service's documentation):

- **name**: short and lowercase, e.g. `zotero` or `linear`. Workers use it in their URLs.
- **upstream**: the narrowest base URL that covers the task, e.g. `https://api.zotero.org/users/<id>` rather than the whole API, because requests can never leave it.
- **headers**: the header carrying the credential with its exact format (e.g. `Authorization: Bearer <token>`), plus fixed headers the API requires.
- **credential**: where the owner creates it and the least access the task needs, read-only when possible.
- **methods** (optional): the HTTP methods the task needs, when the credential itself cannot be limited, e.g. `["PROPFIND", "REPORT", "GET"]` for reading CalDAV with an app password that could also write. Other methods are refused before they reach the upstream.

Then give the owner the request with every blank marked:

```sh
curl -X PUT <kaeno-api>/v1/egress/<name> \
  -H "authorization: Bearer $KAENO_TOKEN" \
  -d '{"upstream":"<upstream>","headers":{"<Header-Name>":"<credential>"}}'
```

Add `"methods":[...]` to the body when the endpoint should be limited.

`<kaeno-api>` is the address the owner reaches Kaeno's API at, and `KAENO_TOKEN` is their API token. The owner fills in the credential; never fill it in yourself.

## Managing endpoints

- `PUT <kaeno-api>/v1/egress/<name>` creates or replaces one. Rotating a key is the same request with the new value.
- `GET <kaeno-api>/v1/egress` lists names, upstreams, header names and allowed methods, never header values.
- `DELETE <kaeno-api>/v1/egress/<name>` removes one.

Changes apply to the next request without a restart. A ticket waiting for an endpoint can continue once the owner confirms it exists: tell its worker the endpoint's name.
