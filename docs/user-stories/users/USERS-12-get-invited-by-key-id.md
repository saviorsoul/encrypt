# USERS-12 — Get invited by key ID

**As** a new key holder  
**I want** to share my key ID with someone I know in real life  
**So that** they can add me from Users using my key ID.

## Acceptance criteria

- Friend (registered) sends a friend request by key ID only if the **target keyId is already in `users`**.
- Server: `assertUsersRegistered([targetKeyId])` on `POST /friendships/request`; no client-side `GET /api/users` scan; unregistered target → `400 Unknown user keyId`.
- Client: Users → Add friend → **Key ID** tab takes the keyId directly; the v9 public-key text surface and `ensureBackendUserFromPublicKey` are gone with P-256 (ADR 0024).
- Target sees the request under Incoming requests and accepts it (confirming the requester's name) → friendship established.

## Related

- E2E: `apps/feed-lab/web/e2e/users/USERS-12-get-invited-by-key-id.spec.ts`
- API: `apps/api/src/tests/registeredUserGate.test.ts`
- ADR: [0024](../../adr/0024-post-quantum-only-protocol.md)
- Supersedes [USERS-4](USERS-4-get-invited-by-public-key.md) (deprecated).