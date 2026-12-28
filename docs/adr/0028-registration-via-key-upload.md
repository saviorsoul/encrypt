# 0028. Registration via key upload with client auto-registration

- **Status:** Accepted
- **Date:** 2026-12-28
- **Expands:** [0022](./0022-registration-via-friendship.md), [0023](./0023-feed-invitational-only-deployment-mode.md)

## Context

[ADR 0022](./0022-registration-via-friendship.md) defines registration as a `users` row, and the server created that row from data it already held: the auth headers' P-256 `publicKey` — via `registerIfAbsent` on the first protected request in open mode ([ADR 0023](./0023-feed-invitational-only-deployment-mode.md)), or via `ensureRegisteredAfterFriendship` once a key gained its first friendship in invitational-only mode.

[ADR 0024](./0024-post-quantum-only-protocol.md) splits identity into two keys: **ML-DSA-65** (identity / signing) and **ML-KEM-768** (key agreement). A registered user's row must now carry the ML-DSA public key, the recipient's ML-KEM public key, and a **binding credential** — the owner's ML-DSA signature over `{ keyId, mlKemPublicKey }` proving ownership of the KEM key (migration plan §6.1) — all `NOT NULL`.

That breaks the auto-registration _mechanism_ while leaving the product rules intact:

- The auth headers carry only the ML-DSA public key (`X-Public-Key`). The KEM key and the binding credential can only be produced by the key owner — the credential is a signature, and the server never sees the secret key. **The server cannot construct a valid `users` row from request headers alone.**
- Receiving requires a published KEM key: senders wrap the DEK to the recipient's `mlKemPublicKey`. A row without one cannot receive, so a "provisional" identity-only row would be send-only — half of the v9 auto-registration experience — and would force null handling into every future recipient flow.

The product rules that must survive:

- **Invitational-only (0022):** registration requires at least one friendship.
- **Open (0023):** registration is open — no invitation or friendship required.
- **Ergonomics:** in open mode a new key should "just work" without the user performing a registration step.

## Decision

### Server: explicit key upload is the only registration path

`POST /api/account/keys` — an auth-only route that skips the registration gate because it _is_ the registration ([`routes/account.ts`](../../apps/api/src/routes/account.ts)). The body is `{ mlKemPublicKey, bindingCredential }`; the ML-DSA public key comes from the authenticated `X-Public-Key` header. The handler ([`registerKeys.handler.ts`](../../apps/api/src/contexts/users/application/commands/registerKeys/registerKeys.handler.ts)):

1. Verifies the binding credential with [`verifySignedBindingCredential`](../../packages/core/src/crypto/pq/pqBindingCredential.ts) — the `keyId` thumbprint must match the header key, and the signature must cover exactly `{ keyId, mlKemPublicKey }`.
2. Applies the mode precondition: **invitational-only** requires `hasFriends(keyId)` (the 0022 friendship precondition, moved from the friendship flows into the upload); **open** has no precondition.
3. Upserts the `users` row — create, or replace the KEM key and credential (the rotation path [0026](./0026-intentional-kem-key-rotation.md) will rate-limit later); an inactive key gets `403`.

The registration gate ([`requireRegisteredUser`](../../apps/api/src/middleware/requireRegisteredUser.ts)) asserts the `users` row in **both** modes. Open-mode `registerIfAbsent` auto-registration and friendship-flow registration (`ensureRegisteredAfterFriendship`) are removed — neither can produce a valid row.

No provisional rows: a key is either fully registered (valid credential) or absent. This keeps the migration plan §6.4 invariant sharp — _a recipient is reachable only if registered with a valid binding credential_ — and avoids the send-only half-state.

### Client: auto-registration contract (preserves open-mode ergonomics)

The one unavoidable step — publishing the receiving key — is client material, so the ergonomics live client-side. Clients **must** register transparently:

- **On first launch** (after local key generation / load per [0025](./0025-single-multi-key-private-key-file.md)): derive `keyId`, generate / load the ML-KEM-768 pair, sign the binding credential, `POST /api/account/keys`.
- **Or recover from `400 Unknown user keyId`:** treat it as the signal to run the same upload and retry the request once.

In invitational-only mode the same contract applies, but the upload only succeeds once the first friendship exists; until then the client guides the user to accept an invitation (the accept route is auth-only by design). End users see no "registration" step in either mode — the API contract is identical; only the client's automation differs.

## Flows

### Registration (new key)

1. The client holds or creates the v10 key file (0025): an ML-DSA-65 + ML-KEM-768 pair; `keyId` is the base64url SHA-256 thumbprint of the ML-DSA public key.
2. The client signs the credential: an ML-DSA-65 signature over the canonical `{ keyId, mlKemPublicKey }`.
3. The client POSTs `/api/account/keys` with v3 auth headers (`X-Key-Id`, `X-Public-Key`, `X-Time-Slot`, `X-Nonce`, `X-Signature`) and the body.
4. The server verifies the credential, applies the mode precondition, and upserts the row → `204`. The key is now registered: it passes the gate, appears in friendship surfaces, and can receive.

### Login (authentication) — independent of registration

Authentication proves possession of the ML-DSA secret key; registration publishes receiving material. The two are deliberately decoupled:

- `POST /api/auth/challenge` (public) mints a nonce for any `keyId` — no `users` row required.
- Every request authenticates with a v3 signature over the signable (time slot, nonce, and the body hash for mutations).
- A key can authenticate **before** it is registered — required so invitees can accept invitations (the accept route is auth-only). Authentication success ≠ registered.

### Facing `400 Unknown user keyId`

- **Meaning:** the authenticated key has no active `users` row — it has never registered. An erased or inactive key gets `403 This account is inactive.`, not `400`.
- **Where:** any protected route (gate: `assertCurrentUserRegistered`).
- **Server behavior:** none — it cannot auto-register (no credential material in the headers) and does not create provisional rows.
- **Client behavior (contract):** run the registration flow above (open mode: immediately; invitational-only: only once a friendship exists, otherwise guide the user to accept an invitation), then retry the original request once.

## Alternatives considered

### Provisional server-side rows (open mode)

Open-mode middleware auto-creates an identity-only row (NULL KEM key + credential) so the gate passes immediately and sending works before key upload. Rejected: it restores only half of the v9 experience (receiving still waits for the upload, because the KEM key genuinely does not exist yet), forces null handling into every future reader of user key material, reintroduces the mode branch into the gate middleware, and bends the sharp "registered ⟺ valid credential" invariant for no cryptographic gain.

### Server-derived KEM key (deterministic from the identity)

Rejected: it kills [0026](./0026-intentional-kem-key-rotation.md)'s KEM rotation — a key derived from the identity could never change independently of the address.

### Server-forged binding credential

Impossible: the credential is an ML-DSA signature, and the server never sees the secret key.

### KEM key + credential in every auth header

Rejected: ~6 KB of overhead per request plus per-request credential verification.

### Gate bypass with no row (open mode = authenticated only)

Rejected: it creates an "authenticated but nonexistent" user class that every friendship / recipient check must reason about — messier than the status quo, with the same receiving gap.

## Consequences

### Positive

- The migration plan §6.4 invariant stays sharp: registered ⟺ row with a valid binding credential.
- Open-mode product ergonomics are preserved: zero user-visible registration steps via client automation; the mode flag now decides only the upload's friendship precondition.
- One uniform server model across modes; the rotation path (0026) reuses the same upsert endpoint.
- No null / partial rows: every reader of user key material sees complete, credential-verified data.

### Negative / accepted

- The API is stricter than 0023 described for open mode: the first protected request `400`s until keys are uploaded. Non-cooperative clients (bare curl, scripts) need one explicit call; cooperative clients automate it.
- Invitational-only registration is now two client actions in sequence (accept invitation → upload keys) instead of one server-side step; the client contract absorbs this.
- 0022's `ensureRegisteredAfterFriendship` and 0023's open-mode `registerIfAbsent` are gone (recorded in their `## Changes`).

## References

- Code: [`apps/api/src/routes/account.ts`](../../apps/api/src/routes/account.ts), [`apps/api/src/contexts/users/application/commands/registerKeys/registerKeys.handler.ts`](../../apps/api/src/contexts/users/application/commands/registerKeys/registerKeys.handler.ts), [`apps/api/src/middleware/requireRegisteredUser.ts`](../../apps/api/src/middleware/requireRegisteredUser.ts), [`packages/core/src/crypto/pq/pqBindingCredential.ts`](../../packages/core/src/crypto/pq/pqBindingCredential.ts)
- Tests: `apps/api/src/tests/registerKeys.handler.test.ts`, `apps/api/src/tests/registeredUserGate.test.ts`, `apps/api/src/tests/inactiveUserRegister.test.ts`
- Migration plan: [post-quantum migration plan](../migration/post-quantum-migration-plan.md) §6.1, §6.4, §7.1
- Related ADRs: [0022](./0022-registration-via-friendship.md) (registration via friendship — the precondition this ADR moves into the upload), [0023](./0023-feed-invitational-only-deployment-mode.md) (deployment mode — the flag whose open-mode mechanism this ADR replaces), [0024](./0024-post-quantum-only-protocol.md) (PQ-only protocol — the binding credential), [0025](./0025-single-multi-key-private-key-file.md) (key file — the client key material), [0026](./0026-intentional-kem-key-rotation.md) (KEM rotation — the upload endpoint's future rotation path)
