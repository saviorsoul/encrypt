# USERS-4 — Get invited by public key

- **Status:** Deprecated (v10 post-quantum migration) — frozen as accepted. Superseded by [USERS-12](USERS-12-get-invited-by-key-id.md): friend requests now target the **key ID**; the v9 public-key text surface and its client-side parsing are gone with P-256 ([ADR 0024](../../adr/0024-post-quantum-only-protocol.md)). The v9-era E2E spec was removed with the migration.

**As** a new key holder  
**I want** to share my public key with someone I know in real life  
**So that** they can add me from Users using my public key.

## Acceptance criteria

- Friend (registered, has friends) sends friend request by public key only if **target keyId is already in `users`**.
- Server: `assertUsersRegistered([targetKeyId])` on `POST /friendships/request`; no client-side `GET /api/users` scan.
- Client: `ensureBackendUserFromPublicKey` parses public key → keyId locally; server error if target not registered.
- Target accepts incoming request → friendship established.
- Aligns with feed empty-state: share your public key so a registered friend can add you.

## Related

- E2E: `apps/feed-lab/web/e2e/users/USERS-12-get-invited-by-key-id.spec.ts` (current; the v9-era spec was removed with the migration)
- API: `apps/api/src/tests/registeredUserGate.test.ts`
