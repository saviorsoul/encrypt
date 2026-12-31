# USERS-10 — Auto-register a generated or imported key

**As** someone installing the app  
**I want** to generate or import a v10 key file on my device and have the app register it automatically  
**So that** I can use the app without any server account signup.

## Acceptance criteria

- One key file holds the v10 identity: an ML-DSA-65 signing key and an ML-KEM-768 key-agreement key (ADR 0025); `keyId` is the base64url SHA-256 thumbprint of the ML-DSA public key.
- Key material stays on device; the server never generates key pairs.
- During key setup the client uploads the key via `POST /api/account/keys` (ADR 0028); in open mode the key arrives registered with no further user action, and a registration failure fails closed.
- The feed shows the no-friends guide for the fresh key and message creation is enabled.

## Related

- E2E: `apps/feed-lab/web/e2e/users/USERS-10-auto-register-new-key.spec.ts`
- ADR: [0024](../../adr/0024-post-quantum-only-protocol.md), [0025](../../adr/0025-single-multi-key-private-key-file.md), [0028](../../adr/0028-registration-via-key-upload.md)
- Supersedes the registration semantics of [USERS-1](USERS-1-generate-new-key-locally.md) (deprecated).