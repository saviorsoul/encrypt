# USERS-13 — Feed deployment modes (open and invitational-only)

**As** an operator deploying the Feed API  
**I want** to choose whether new keys must join via invitation  
**So that** each deployment can require invitations or allow open registration.

## Acceptance criteria

### Invitational-only (default)

- `VITE_FEED_INVITATIONAL_ONLY=true`, or unset (defaults to `true`).
- Authenticated keys **not** in `users` are rejected on protected `/api/*` routes → `400 Unknown user keyId` (see [USERS-2](USERS-2-authenticated-but-not-registered.md)).
- Key upload (`POST /api/account/keys`) requires at least one friendship — the 0022 precondition, moved from the friendship flows into the upload (ADR 0028); until then the client guides the user to accept an invitation.
- `POST /friendships/request` requires the **target** to be registered; the **requester** must also have at least one friend.
- `POST /friend-invitations` requires the inviter to be **registered**; they do **not** need existing friends.

### Open mode

- `VITE_FEED_INVITATIONAL_ONLY=false`.
- Registration is client-driven: keys are uploaded as part of key setup (ADR 0028); the server has no `registerIfAbsent` and no provisional rows.
- No invitation is required before inbox, messages, shares, or comments.
- The API **logs a warning at startup** that it is running in open mode.
- Manifest recipient checks unchanged: recipients must still be registered keys.

### Configuration

- Env var: `VITE_FEED_INVITATIONAL_ONLY` (`true` / `false`, documented in `.env.example`). Shared by API (runtime) and Vite client apps (build-time). Default is `true` when unset.

## Related

- [USERS-2](USERS-2-authenticated-but-not-registered.md) — authenticated but not registered (invitational-only behavior)
- [USERS-11](USERS-11-get-invited-via-id.md) — get invited via invitation ID
- [USERS-12](USERS-12-get-invited-by-key-id.md) — get invited by key ID (target must already be registered)
- [USERS-6](USERS-6-lose-friends-stay-registered.md) — lose all friends but stay registered (may still send invitations)
- ADR: [0023](../../adr/0023-feed-invitational-only-deployment-mode.md) (expands [0022](../../adr/0022-registration-via-friendship.md)), [0028](../../adr/0028-registration-via-key-upload.md)
- API: `apps/api/src/tests/feedInvitationalOnlyConfig.test.ts`, `apps/api/src/tests/registeredUserGate.test.ts`, `apps/api/src/tests/registerKeys.handler.test.ts`, `apps/api/src/tests/createFriendInvitation.handler.test.ts`, `apps/api/src/tests/createFriendshipRequest.handler.test.ts`
- Supersedes [USERS-9](USERS-9-feed-invitational-only-mode.md) (deprecated).