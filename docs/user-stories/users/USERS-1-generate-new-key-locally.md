# USERS-1 — Generate a new key locally

- **Status:** Deprecated (v10 post-quantum migration) — frozen as accepted. Superseded by [USERS-10](USERS-10-auto-register-new-key.md): keys now auto-register on import via key upload ([ADR 0028](../../adr/0028-registration-via-key-upload.md), [ADR 0025](../../adr/0025-single-multi-key-private-key-file.md)). The v9-era E2E spec was removed with the migration.

**As** someone installing the app  
**I want** to generate or import a private/public key pair on my device  
**So that** I can use the app without any server account signup.

## Acceptance criteria

- Key material stays on device (safe storage / file).
- Server never generates key pairs.
- App can derive keyId from public key and show an empty feed state.
- No `users` row exists yet for this keyId.

## Related

- E2E: `apps/feed-lab/web/e2e/users/USERS-10-auto-register-new-key.spec.ts` (current; the v9-era spec was removed with the migration)
- API: (none — local only)
