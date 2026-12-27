# 0025. Single multi-key private key file (post-quantum login + encryption)

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

Per [ADR 0024](./0024-post-quantum-only-protocol.md), the Encrypt protocol's version 10 is **fully post-quantum (PQ-only)**: the **ML-DSA-65** key pair is the identity / signing key, and the **ML-KEM-768** key pair is the key-agreement key. There is no ECDH, no ECDHE, no ES256, and no P-256 anywhere in v10. Because the app is not yet in production there are **no existing users, messages, or key files to preserve**, so the key file can be designed cleanly rather than evolved from a legacy shape.

The private key file remains the single artifact that feeds both halves of the app:

- **Login** — the file's ML-DSA private key establishes the session; `keyId` is the thumbprint of the ML-DSA public key and serves as the DB key, friendship key, invitation key, and shard key.
- **Encrypt / decrypt / sign** — the same file supplies the ML-KEM private key (encaps / decaps) and the ML-DSA private key (signing cores, shares, comments, API auth).

Historically the file was **one bare P-256 private JWK**. Electron persists that JWK via safeStorage ([ADR 0016](./0016-electron-safe-storage-private-key-persistence.md)); web caches the imported material in memory ([ADR 0002](./0002-in-memory-non-extractable-private-key-cache.md)).

Because a user must now hold **two** key pairs (ML-DSA + ML-KEM) and there is no P-256 left, a bare single JWK no longer suffices. If the two keys lived in separate files, the familiar "pick one key file → log in → encrypt" flow would gain a second artifact to pick, back up, and keep in sync, and a user could end up logged in but unable to encrypt (or vice versa). The goal is the opposite: **one file that serves login and encryption alike.**

## Decision

Evolve the private key file into a **versioned multi-key envelope holding the ML-DSA and ML-KEM private keys** (no P-256), and teach the existing parse/import path to read it.

### 1. One on-disk shape (no legacy dual-read)

| Shape           | Marker                       | Meaning                                             |
| --------------- | ---------------------------- | --------------------------------------------------- |
| **PQ envelope** | top-level `version` + `keys` | Multi-key container holding `mlDsa65` + `mlKem768`. |

Because there are no production users there is **no legacy bare-P-256 shape to keep readable**. The old bare-JWK generation/import paths are removed rather than dual-read; any development fixtures in the old format are regenerated. Detection is simply "top-level `version`/`keys` present."

### 2. Envelope schema (sketch)

```json
{
  "version": 2,
  "keys": {
    "mlDsa65": { "alg": "ML-DSA-65", "priv": "<base64url seed or JWK>" },
    "mlKem768": [
      { "alg": "ML-KEM-768", "priv": "<base64url seed or JWK>", "createdAt": "<DB acceptance timestamp>", "status": "accepted" }
    ]
  }
}
```

- Both entries are **required** — every user holds both keys; there is no "PQ not yet enabled" state.
- Entries are **self-describing** (`alg`), so future parameter sets (ML-KEM-1024, ML-DSA-87, SLH-DSA) can be added as new entries with no format change — consistent with the wrap registry's agility goal. Slot names and the exact private-key encoding (raw seed vs. JWK) are implementation details fixed with the PQ-provider decision; the envelope only requires each key to be self-describing.
- **`mlKem768` is a history array** (version 2) of `{ alg, priv, createdAt, status }` entries — accepted entries newest-first by `createdAt`, plus at most one `pending` entry with an empty (`null`) `createdAt`. The **current key is the first `accepted` entry**; `createdAt` is the database-returned acceptance timestamp (never locally generated), so it is functional metadata driving retention, ordering, and key age — not inert. [0026 §5](./0026-intentional-kem-key-rotation.md) owns the full lifecycle (confirm-before-switch, epoch + 1 day pruning, 32-entry cap): KEM rotation now happens **in-file** — the same `keyId` and file evolve, carrying superseded keys in the history. Version 1 envelopes (a single `{ alg, priv }` `mlKem768` object) remain importable — normalized in memory to a one-entry `accepted` history — while the app writes version 2 only.

### 3. Login derives `keyId` from ML-DSA

Login reads `keys.mlDsa65`, derives `keyId` as the SHA-256 thumbprint (base64url) of the ML-DSA public key — the canonical serialization of the public key before hashing is pinned with the PQ-provider decision so every client derives the same `keyId` — and establishes the session. The `keyId` scheme is **born ML-DSA-based**; there is no P-256 thumbprint and no re-addressing, since there are no existing addresses to preserve.

### 4. Encrypt / decrypt / sign uses the envelope

`importUploadedPrivateKeyMaterial` returns an `UploadedPrivateKeyMaterial` carrying:

| Field                 | Purpose                                                      |
| --------------------- | ------------------------------------------------------------ |
| `keyId`               | ML-DSA thumbprint — DB key, friendships, invitations, shards |
| `mlDsaSignPrivateKey` | ML-DSA-65 signing (cores, shares, comments, API auth)        |
| `mlKemPrivateKey`     | ML-KEM-768 encaps (send) / decaps (receive)                  |
| `senderPublicKey`     | ML-DSA public key carried in the core                        |

`withUploadedPrivateKey` keeps its single entry point; the callback simply receives this material. There is no `ecdhPrivateKey` / `ecdsaSignPrivateKey` — those classical paths are gone with v10.

### 5. The file is generated once, at registration

There is **no "Enable post-quantum protection" step** — PQ is the only option. At registration the app generates the ML-DSA + ML-KEM key pairs locally, writes them into the envelope, and the user downloads / saves the single file. The **public** halves (ML-DSA public key + ML-KEM public key) are published to the directory; the ML-KEM public key is bound to the `keyId` via an **ML-DSA-signed binding credential** `{ keyId, mlKemPublicKey }`. The private halves stay in the file.

### 6. Electron safeStorage stores the envelope

On Electron, the persisted artifact becomes the **envelope text** keyed by the same `keyId`. The safeStorage encrypt/decrypt path, session phase machine, and wipe semantics of [ADR 0016](./0016-electron-safe-storage-private-key-persistence.md) are unchanged; only the payload shape changes.

### 7. One format across all apps

Web, desktop, mobile, and extension read and write the **same** envelope shape, so a user can move their single file between clients. The download filename drops its "ecdh" connotation — from the current `{username}-ecdh-private-key.json` to `{username}-private-key.json`.

## Consequences

### Positive

- **One artifact, unchanged flow:** users still pick / download a single key file; login and encryption both work from it.
- **Single backup / restore unit:** backing up the file backs up the identity _and_ the key-agreement key together; recovery is one file.
- **No re-addressing:** `keyId` is born as the ML-DSA thumbprint; with no production users there is no address migration.
- **Algorithm agility for free:** new PQ parameter sets are new envelope entries, not a format change.
- **No dual-read burden:** one on-disk shape to parse and test — no v1/v2 matrix.

### Negative / limitations

- **Single point of loss:** the file holds two key pairs; losing it loses the identity _and_ the ability to decrypt. Documented and accepted.
- **No classical fallback:** the file is PQ-only, and the wrap registry supplies parameter agility. KEM rotation is now **in-file** — envelope v2 carries superseded KEM keys in the same `keyId` / file history ([0026](./0026-intentional-kem-key-rotation.md)) — while ML-DSA identity rotation remains a re-key (a new file / new identity).
- **Larger secret at rest:** ~9 KB of private material per user in the file (and in safeStorage ciphertext on Electron).
- **Binding-credential dependency:** the ML-KEM public key is only usable by others once the ML-DSA-signed binding credential is uploaded and verified; the file alone does not publish it.

## Alternatives considered

The algorithmic direction — PQ-only, no P-256 — is settled in [ADR 0024](./0024-post-quantum-only-protocol.md); the alternatives below concern the _shape_ of the resulting key file.

### Separate key files (`…-ml-dsa.json`, `…-ml-kem.json`)

- Keeps each file a single key.
- **Rejected:** the exact outcome this ADR avoids — the login / encrypt flow gains extra artifacts to pick, sync, and back up, and users can strand themselves (logged in but unable to encrypt, or vice versa).

### JWK Set (JWKS, `{ "keys": [ … ] }`)

- Standard multi-key container.
- **Rejected:** JWKS is oriented toward public keys and carries no established private-PQ encoding; a purpose-built envelope is simpler.

## Flow (summary)

```
User picks key file
        │
        ▼
parse key file text
        │
        └─ version/keys present?  ──► PQ envelope
                    │
                    ├─ keys.mlDsa65  ──► ML-DSA private ──► login keyId + sign
                    └─ keys.mlKem768 ──► encrypt / decrypt message
```

## References

- Code:
  - `packages/platform/src/privateKeyJwkText.ts` — parse helpers (to be generalized beyond the bare EC JWK)
  - `packages/platform/src/privateKeyFile.ts` — `readPrivateKeyJwkFromFile`, `withUploadedPrivateKey`
  - `packages/core/src/crypto/privateKeyMaterial.ts` — `importUploadedPrivateKeyMaterial`, `UploadedPrivateKeyMaterial`
  - `packages/core/src/crypto/privateKeyDownload.ts` — `generatePrivateKeyDownloadFile`
  - `packages/core/src/utils/privateKeyFilename.ts` — download filename + username heuristic
  - `apps/encrypt/web/src/crypto/loginFromPrivateKey.ts` — private-key sign-in
- Related ADRs: [0024](./0024-post-quantum-only-protocol.md) (post-quantum-only protocol — the decision this ADR implements at the key-file layer), [0026](./0026-intentional-kem-key-rotation.md) (intentional KEM rotation — envelope v2's KEM history and in-file rotation), [0002](./0002-in-memory-non-extractable-private-key-cache.md) (in-memory cache), [0016](./0016-electron-safe-storage-private-key-persistence.md) (Electron safeStorage persistence)
