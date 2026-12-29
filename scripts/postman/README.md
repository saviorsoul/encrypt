# Postman toolkit — Encrypt API v10 (Phases 3–4)

Import `encrypt-api-v10.postman_collection.json` **and** the generated
`encrypt-api-v10.postman_environment.json` into Postman to manually test the
post-quantum migration work. Auth headers are signed **automatically at send
time** by a small local helper — no variable copying, no time-slot races.

The collection holds structure + scripts; the environment holds the fixture
crypto material (gitignored — it contains private keys). Generate the
environment first (step 2 of the quick start), then select it in Postman's
environment dropdown.

## Automatic signing (how it works)

ML-DSA-65 signing can't run inside Postman's sandbox (it needs the
`@noble/post-quantum` lib, which scripts can't `require`). So signing lives in a
tiny **local helper server** that the collection calls at send time:

- `signing-server.mjs` listens on `http://localhost:7788`. `POST /sign` mints a
  fresh nonce from the running API, computes the current time slot, and signs
  with a fixture ML-DSA key using the repo's own core code — the exact code
  path the server verifies against. An `identity: 'friend'` field in the
  `/sign` payload switches to the friend fixture (folder 50). `POST /verify`
  checks a binding credential (ML-DSA signature over `{ keyId,
mlKemPublicKey }`) with core's verifier — the same check a client runs before
  trusting a KEM key.
- The 23 authenticated requests each carry a **pre-request script** that POSTs
  the request's `{ url, method, body }` (plus `identity` for the friend's
  requests) to the helper and sets the five `X-*` headers from the response.
  Because it runs at send time, the nonce and time slot are always fresh. The
  script is generated from `scripts/auto-sign-*.js` (see below).
- The script is injected **after** each request's body-mutation script, so the
  negative variants sign their mutated body and reach schema validation (400)
  instead of failing auth.
- The public folder (00), the no-auth 401 tests (folder 10, and the second
  request in folder 15), folder 50's public invitation GET, and the `/verify`
  request carry no script, so they stay header-less by design.

The helper reads its fixture keys from the generated environment file — the
same file Postman uses, so there is a single source of truth. If you regenerate
fixtures, restart the helper and re-import the environment.

## Collection scripts (source of truth)

The pre-request/test scripts embedded in the collection are **generated** —
their sources live in `scripts/postman/scripts/`:

```
scripts/
  auto-sign-sender.js     # the signing pre-request (injected into 18 requests)
  auto-sign-friend.js     # friend-identity variant (3 requests, folder 50)
  interpreter.js          # collection-level response interpreter
  mutations/<name>.js     # negative-variant body mutations (8)
  tests/<name>.js         # per-request assertions (28)
```

Every managed script event starts with a marker comment; the build replaces
everything after it with the referenced file's contents (the marker itself is
preserved, so the build is idempotent):

```js
// @script auto-sign-sender.js
```

After editing a source file, regenerate the collection and re-import it:

```bash
node scripts/postman/build-postman-collection.mjs          # inject + format
node scripts/postman/build-postman-collection.mjs --check  # fail if out of sync
```

The committed collection stays directly importable — the build is only needed
when script sources change. Events without a marker are left untouched, so
inline scripts keep working; new requests just need a source file plus the
marker line.

## Quick start

1. **Start the API**: `npm run dev -w @encrypt/api` (loads the root `.env` via
   `loadEnv.ts`). **Non-invitational mode is required** —
   `VITE_FEED_INVITATIONAL_ONLY=false` (the root `.env` sets it; the code
   default is `true`): registration then needs no friends, and folder 50's
   first-user bootstrap works. Needs `DATABASE_URL` + `REDIS_URL` — the docker
   stack (`npm run dev:stack`) provides citus/postgres + redis. If the
   dockerized `encrypt-api` container is running it owns :3000 with a stale
   image — `docker stop encrypt-api` first.
2. **Generate the fixtures**:

   ```bash
   node scripts/postman/generate-postman-variables.mjs
   ```

   Writes `encrypt-api-v10.postman_environment.json` (gitignored — fresh keys
   on every run). The signing helper loads this file at startup, so generate
   it **before** starting the helper.

3. **Start the signing helper** (separate terminal):

   ```bash
   node scripts/postman/signing-server.mjs
   # defaults: --port 7788 --api-url http://localhost:3000/api
   ```

4. **Import the collection and the environment** into Postman (re-import if
   you had an older copy, to pick up the auto-sign scripts). Then select
   **Encrypt API v10 — local fixtures** in the environment dropdown (top
   right). `baseUrl` defaults to `http://localhost:3000/api`; `signingUrl`
   defaults to `http://localhost:7788/sign`.
5. Run **00 · Public** and **10 · Auth enforcement** — no signing involved
   (health/challenge; 401 assertions).
6. Run **15 · Account (registration)** → **204** (valid) and **401** (no auth).
   Re-running upserts, so it stays 204 if the fixture key is already registered.
7. Run **20 / 30 / 40** — every request auto-signs. Happy paths return
   **201/200/204**; negative variants return **400**.
8. Run **50 · Friendships & key distribution** (after 15 — A must be
   registered): all eleven requests green; the test scripts assert the three
   key-distribution surfaces and verify B's credential via the helper's
   `/verify`. The folder opens with an idempotent pre-cleanup and closes with
   the unfriend, so it is re-runnable even after an interrupted run.
9. Run **60 · Account erasure** only when you intend to retire the sender
   fixture — it is **one-shot and destructive** (see below).

The collection's test scripts log an interpretation of every response in the
Postman console, so you always know which middleware layer accepted/rejected the
request. If a request fails auth, check the helper's terminal and the Postman
console (a "signing helper unreachable" message means the helper isn't running).

## Key distribution (folder 50)

Folder 50 exercises Phase 4 slice 1 — the API's key-distribution responses —
with **two identities**: the sender fixture (A) and a friend fixture (B, the
`friend*` variables). The flow:

| #   | Request                             | Identity   | Proves                                                                                                                                                    |
| --- | ----------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0   | `DELETE /friendships`               | A          | Idempotent pre-cleanup — removes a leftover friendship from an interrupted run (204, or 404 if none existed)                                              |
| 1   | `POST /friend-invitations`          | A          | A holds a pending invitation (201, token captured)                                                                                                        |
| 2   | `GET /friend-invitations/:token`    | — (public) | **Surface 1**: the inviter's full key record (`inviterMlDsaPublicKey` / `inviterMlKemPublicKey` / `inviterBindingCredential`) matches A's registered keys |
| 3   | `POST /account/keys`                | B          | B registers — credential verified against B's auth header (ADR 0028)                                                                                      |
| 4   | `POST /friendships/request`         | A          | Request asserted: target registered + requester's pending invitation (201 pending)                                                                        |
| 5   | `GET /friendships/requests`         | B          | **Surface 2**: B's incoming request carries A's full key record                                                                                           |
| 6   | `POST /friendships/requests/accept` | B          | Mutual friendship established                                                                                                                             |
| 7   | `GET /friendships`                  | A          | **Surface 3**: A's friendship list carries B's full key record                                                                                            |
| 8   | `POST /verify` (helper)             | —          | B's credential verifies with core's verifier — clients can trust the distributed KEM key                                                                  |
| 9   | `POST /friendships/history-shared`  | A          | The share-history flow's last step — marks the friendship shared (200 + `messageHistorySharedAt`)                                                         |
| 10  | `DELETE /friendships`               | A          | Cleanup — DB clean after a full run (the pre-cleanup covers interrupted runs)                                                                             |

Notes:

- The friend's pre-request scripts pass `identity: 'friend'` to the helper,
  which signs (and challenges) as B — same core code path, second key.
- **Re-running**: the folder opens with an idempotent pre-cleanup (step 0) and
  closes with step 10, so interrupted runs self-heal — a 409 "already friends"
  at step 4 can only happen if both cleanups were skipped. B stays registered;
  the registration step upserts.
- **Regenerating fixtures rotates both identities** — re-import the
  environment, restart the helper, and re-run folder 15 so A re-registers
  under the new keyId.
- Outside Postman, the helper's `POST /sign` endpoint signs as either identity
  (see below).

## Account erasure (folder 60 — destructive, one-shot)

Folder 60 is the collection's only **one-shot** folder:

| #   | Request                  | Identity | Proves                                                                                |
| --- | ------------------------ | -------- | ------------------------------------------------------------------------------------- |
| 0   | `DELETE /account`        | A        | Erase returns **204** — friendship edges + feed shards removed, keyId marked inactive |
| 1   | `GET /messages/authored` | A        | The registered gate now rejects A: **403 "This account is inactive."**                |

Notes:

- **The keyId is burned**: an inactive key can never be registered again
  (`POST /account/keys` rejects it) and every protected route returns 403.
  After folder 60, **regenerate the fixtures**, re-import the environment,
  restart the helper, and re-run folder 15 before using any other folder.
- The erase DELETE carries a `{}` body: POST/DELETE auth requires a JSON body
  for the bodyHash even though the route ignores it.
- Re-running the folder hits the registered gate (403, not 204) — by design.

## Signing from a shell (optional)

The helper's `POST /sign` endpoint signs any request as either identity —
useful for driving routes the collection does not cover:

```bash
# Sign as the sender fixture (add "identity":"friend" to the JSON to sign as B):
curl -s localhost:7788/sign -H 'content-type: application/json' \
  -d '{"url":"http://localhost:3000/api/friendships","method":"GET"}'
# → {"keyId":"...","publicKey":"...","timeSlot":...,"nonce":"...","signature":"..."}

# Send with those five values as X-* headers:
curl -H "X-Key-Id: <keyId>" -H "X-Public-Key: <publicKey>" \
     -H "X-Time-Slot: <timeSlot>" -H "X-Nonce: <nonce>" \
     -H "X-Signature: <signature>" \
     http://localhost:3000/api/friendships
```

Notes:

- The signature covers `{v: 3, keyId, method, path, query, timeSlot, nonce,
bodyHash}` — pass the exact `url`, `method`, and `body` you intend to send
  (POST and DELETE include a bodyHash; GET does not).
- Nonces are single-use and time-slot-bound (~30 s slots, ±1 skew) — sign
  immediately before each send. For negative variants, sign the _mutated_ body
  you actually send.

## Fixtures

`generate-postman-variables.mjs` regenerates all crypto material and sample bodies into
the Postman environment file (gitignored — never committed):

```bash
node scripts/postman/generate-postman-variables.mjs
```

It generates fresh ML-DSA-65 / ML-KEM-768 keys **for two identities** (sender +
friend — the `friend*` variables + `friendAccountKeysBody` used by folder 50),
builds signed v10 sample bodies (message, share + parent, comment) using the
repo's own core signing code (via Node 24 type stripping), signs both fixture
**binding credentials** (`bindingCredential` / `accountKeysBody`, folder 15),
and **self-verifies every signature against core's verifiers**. The signatures
are real — they verify against the exact body bytes Postman sends, so those
requests pass schema + binding + signature verification for real.

The environment file carries private keys, so `scripts/postman/.gitignore`
excludes it. After regenerating: **re-import the environment into Postman and
restart the signing helper** so both pick up the new keys.

If you edit a sample body by hand, re-sign it (or regenerate fixtures) —
otherwise `verifySignature` will reject it.

## Out of scope

The remaining friendship routes (invitation accept-by-token, invitation
list/remove, request reject, mute) are not in the collection —
drive them manually via the helper's `/sign` endpoint (either identity).
Invitational-only registration (the friendship precondition, ADR 0022/0028) is
likewise not covered — folder 50 runs in open mode.
