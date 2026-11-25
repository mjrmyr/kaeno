---
name: egress
description: Use when the owner asks how to connect, change or remove an external service, when a worker reports that a task needs a service without an egress endpoint, or when a worker proposes a boundary. Explains egress endpoints and boundary approval, and hands the owner the exact requests.
---

# Egress endpoints

Kaeno never holds service credentials in a conversation or sandbox. The owner stores them on the host as **egress endpoints**: a name, an upstream URL, and headers the host adds to every request. Workers call `$KAENO_EGRESS_URL/<name>/<path>`; the host forwards it to `<upstream>/<path>` with those headers, refuses paths that would leave the upstream, and returns redirects instead of following them. Only the owner can create, change or remove endpoints. Kaeno cannot, and must never ask for or accept a credential in a message: if the owner sends one, tell them to rotate it.

## Turning a need into a setup request

When the owner wants a new service, or a worker reports a missing endpoint, work out (from the worker's report, or by asking a worker to check the service's documentation):

- **name**: short and lowercase, e.g. `zotero` or `linear`. Workers use it in their URLs.
- **upstream**: the narrowest base URL that covers the task, e.g. `https://api.zotero.org/users/<id>` rather than the whole API, because requests can never leave it.
- **headers**: the header carrying the credential with its exact format (e.g. `Authorization: Bearer <token>`), plus fixed headers the API requires.
- **credential**: where the owner creates it and the least access the task needs, read-only when possible.

Then give the owner the request with every blank marked:

```sh
curl -X PUT <kaeno-api>/v1/egress/<name> \
  -H "authorization: Bearer $KAENO_TOKEN" \
  -d '{"upstream":"<upstream>","headers":{"<Header-Name>":"<credential>"}}'
```

`<kaeno-api>` is the address the owner reaches Kaeno's API at, and `KAENO_TOKEN` is their API token. The owner fills in the credential; never fill it in yourself.

## Managing endpoints

- `PUT <kaeno-api>/v1/egress/<name>` creates or replaces one. Rotating a key is the same request with the new value.
- `GET <kaeno-api>/v1/egress` lists names, upstreams and header names, never values.
- `DELETE <kaeno-api>/v1/egress/<name>` removes one.

Changes apply to the next request without a restart. A ticket waiting for an endpoint can continue once the owner confirms it exists: tell its worker the endpoint's name.

## Approving boundaries

Workers can propose boundaries: code that holds a service's credentials and decides what workers may do with them (see `kaeno:boundaries`). A proposal runs only once the owner approves its exact hash. When a worker reports one, give the owner its name and hash, what it is for, and how to review it:

```sh
curl <kaeno-api>/v1/proposals/<name> -H "authorization: Bearer $KAENO_TOKEN"
```

The review shows `changes` against the approved version (secrets, upstreams and functions added or removed, and whether the description changed), `missingSecrets` the owner still has to set, and `diff`, the code change (`| jq -r .diff` prints it). Then:

- `POST <kaeno-api>/v1/proposals/<name>/approve` with `{"hash":"<hash>"}` approves it. Approval fails if the proposal changed since, so the owner always approves what they reviewed.
- `PUT <kaeno-api>/v1/secrets/<secret>` with `{"value":"<credential>"}` sets each missing secret. The owner fills in the value; never fill it in yourself.
- `DELETE <kaeno-api>/v1/proposals/<name>` rejects it. `GET <kaeno-api>/v1/proposals` lists pending ones.
