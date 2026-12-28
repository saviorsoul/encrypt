# RFC 0002: Post-Quantum Message Encryption Protocol (Version 10)

| Field       | Value                             |
| ----------- | --------------------------------- |
| **Status**  | Draft                             |
| **Version** | 0.1 (initial normative revision)  |
| **Date**    | 2026-12-28                        |
| **Authors** | Artur Bańka                       |

## Abstract

This document specifies **version 10**, the post-quantum (PQ-only) message encryption protocol used by the Encrypt app for multi-recipient messages (feed posts, direct threads, and similar deliveries), shares, and comments. Version 10 replaces the classical P-256 ECDH/ECDSA cryptography of [RFC 0001](./0001-message-encryption-protocol.md) entirely: key agreement is **ML-KEM-768** (FIPS 203) per-recipient encapsulation, and identity and signatures are **ML-DSA-65** (FIPS 204). There is no ECDH, no ECDHE, no ES256, and no P-256 anywhere in the protocol, and no hybrid or classical fallback ([ADR 0024](../adr/0024-post-quantum-only-protocol.md)).

All cryptographic operations run on the client; servers (when used) store opaque ciphertext and per-recipient key-delivery records. The envelope-encryption model is unchanged from v9: a random data-encryption key (DEK) encrypts the message body once, and each intended recipient receives an individually wrapped copy of that DEK. A direct one-to-one message uses the same envelope as a feed post addressed to a single other party (plus the sender).

This revision is the **normative** specification of the implemented v10 protocol. It is the source of truth that the [v10 security case](../verification/0001-security-case-v10.md) is re-frozen against. v9 envelopes (RFC 0001) are **not** required to interoperate and are rejected by v10 implementations.

## 1. Introduction

### 1.1 Purpose

Version 10 is a full post-quantum redesign of the Encrypt message protocol. The deciding constraint is that the app has **no production users and no migration burden**, so v10 is designed cleanly from scratch rather than as a hybrid transition ([ADR 0024](../adr/0024-post-quantum-only-protocol.md)). The protocol's job is unchanged: message plaintext never leaves the client in cleartext, the server sees only opaque ciphertext and key-delivery records, and only authorized recipients can decrypt.

Two changes from v9 drive everything else:

1. **Key agreement** moves from ephemeral sender ECDH to **ML-KEM-768 encapsulation**. The sender runs `ML-KEM-768.Encaps(recipientPublicKey)` per recipient; the resulting ciphertext is the sole key-agreement material for that shard. There is no ephemeral key pair.
2. **Identity and signatures** move from P-256 ECDSA to **ML-DSA-65**. The ML-DSA-65 public key *is* the identity key, and the `keyId` address is its thumbprint.

Symmetric cryptography (AES-256-GCM, HKDF-SHA-256, SHA-256) is unchanged — it is already quantum-resistant.

### 1.2 Scope

This RFC covers:

- Identity: the ML-DSA-65 + ML-KEM-768 key pair model, the `keyId` derivation, and the binding credential
- Multi-recipient message envelopes (feed posts, direct threads — same wire format; recipient count is a product choice, not a protocol variant)
- Share deliveries (granting access to an existing post)
- Comments on encrypted posts
- The split between public **core payload** and private **key-manifest shards**
- The private key envelope and public key material artifacts
- Client-side storage and optional server-backed delivery

Out of scope for this document (covered elsewhere):

- API request authentication **v3** — the ML-DSA-65 proof scheme is specified by a separate ADR and is a Phase 3 deliverable of the [migration plan](../migration/post-quantum-migration-plan.md); at the time of writing the implementation still signs API proofs with v2 ES256 ([ADR 0009](../adr/0009-api-authentication-with-server-minted-redis-nonces.md) remains the current authentication reference)
- Feed-bridge session crypto (migration plan §6.3 — local/bridge scope, low priority)
- Desktop deep-link transport ([ADR 0015](../adr/0015-browser-integration-via-encrypt-protocol.md))
- Private-key persistence and platform key handling ([ADR 0002](../adr/0002-in-memory-non-extractable-private-key-cache.md), [ADR 0016](../adr/0016-electron-safe-storage-private-key-persistence.md), [ADR 0025](../adr/0025-single-multi-key-private-key-file.md))
- The v9 protocol ([RFC 0001](./0001-message-encryption-protocol.md)) — retained for reference only; no interoperability requirement

### 1.3 Conventions

The key words **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT**, and **MAY** are to be interpreted as described in [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119).

**Normative** sections (§10) state binding requirements: an independent implementation that follows them **MUST** interoperate with Encrypt clients. **Informative** sections (overview, trust model, security discussion) explain rationale and threat context but do not by themselves define wire behavior.

Binary fields on the wire are standard Base64 (RFC 4648 §4). The `keyId` is encoded as base64url **without padding** (RFC 4648 §5). The two encodings use different alphabets and **MUST NOT** be interchanged.

## 2. Terminology

| Term                    | Definition                                                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **DEK**                 | Data Encryption Key — a random AES-256 key used to encrypt the message body (`encryptedContent`). One DEK per post.                                              |
| **KEK**                 | Key Encryption Key — a derived AES-256 key used to wrap the DEK for a single recipient.                                                                          |
| **ML-DSA-65**           | The FIPS 204 digital signature algorithm at parameter set 65. The v10 **identity and signing** key.                                                              |
| **ML-KEM-768**          | The FIPS 203 key encapsulation mechanism at parameter set 768. The v10 **key-agreement** key.                                                                    |
| **KEM ciphertext**      | The 1088-byte output of `ML-KEM-768.Encaps`; the per-shard key-agreement material that replaces the v9 ephemeral public key.                                     |
| **Shared secret (K)**   | The 32-byte output of ML-KEM encapsulation/decapsulation; the sole HKDF input (ikm) for the per-recipient KEK.                                                   |
| **Shard**               | A per-recipient record in `keyManifest` containing a KEM ciphertext, wrapped DEK, salt, IV, and the recipient `keyId`.                                            |
| **Core payload**        | The signed, publicly visible part of a message: sender identity, encrypted body, and signature. Does not include `keyManifest`.                                   |
| **Key manifest**        | Map of recipient `keyId` → shard. Stored and delivered separately from the core payload.                                                                         |
| **keyId**               | Recipient identifier: base64url (unpadded) SHA-256 thumbprint of the recipient's **ML-DSA-65 public key** (§4.2). Replaces the v9 P-256 RFC 7638 JWK thumbprint.  |
| **Binding credential**  | The owner's ML-DSA-65 signature over `{ keyId, mlKemPublicKey }`, binding the KEM key to the identity (§4.3).                                                     |
| **Delivery**            | A stored message or share row together with the recipient's shard, enabling decrypt for that party.                                                              |
| **Parent message**      | The original feed post that a share or comment refers to.                                                                                                         |
| **Private key envelope**| The on-disk multi-key file holding the ML-DSA-65 + ML-KEM-768 secret keys (§10.7).                                                                                |
| **Public key material** | The out-of-band exchange artifact carrying a user's public keys + binding credential (§4.4).                                                                      |

## 3. Trust Model

```
┌──────────────┐         ┌──────────────┐         ┌──────────────┐
│   Client A   │         │   Server     │         │   Client B   │
│              │         │  (optional)  │         │              │
│ • generate   │         │ • store      │         │ • decapsulate│
│   ML-DSA+KEM │         │   ciphertext │         │   (ML-KEM)   │
│ • encapsulate│ ──────► │ • ACL-scoped │ ──────► │ • verify     │
│   (ML-KEM)   │         │   shards     │         │   signatures │
│ • sign       │         │ • never sees │         │   (ML-DSA)   │
│   (ML-DSA)   │         │   plaintext  │         │ • hold       │
│ • hold       │         │   or private │         │   private    │
│   private    │         │   keys       │         │   keys       │
│   keys       │         │              │         │              │
└──────────────┘         └──────────────┘         └──────────────┘
```

| Party                | Knows                                                                                     | Must never know                |
| -------------------- | ----------------------------------------------------------------------------------------- | ------------------------------ |
| **Sender client**    | Plaintext, own private keys, all shards at compose time                                    | Other recipients' private keys |
| **Recipient client** | Plaintext after decrypt, own private keys, own shard                                       | Other recipients' private keys |
| **Server** (if used) | Core payload, full `keyManifest` (all shards at rest; ACL-filtered on delivery), metadata | Plaintext, any private key     |

**Key-material note (D5).** Unlike v9, v10 private keys are **raw bytes in JavaScript memory** on every runtime, not non-extractable Web Crypto `CryptoKey` handles — the supported runtimes have no non-extractable key type for ML-DSA / ML-KEM. This weakens the "never readable by JS" guarantee of [ADR 0002](../adr/0002-in-memory-non-extractable-private-key-cache.md) / [ADR 0016](../adr/0016-electron-safe-storage-private-key-persistence.md) **for PQ keys only**; the memory-cache and safeStorage mechanisms themselves survive. See §8.2 and [ADR 0024](../adr/0024-post-quantum-only-protocol.md) decision D5.

## 4. Identity

### 4.1 Key pairs

Each user has two long-term post-quantum key pairs and **no** P-256 key:

1. **ML-DSA-65** — the identity and signing key. Its public key is carried in every core payload the user sends and is the verification key for the user's signatures. Its thumbprint is the user's `keyId`.
2. **ML-KEM-768** — the key-agreement key. Its public key is published out-of-band (directory or direct exchange) and bound to the ML-DSA identity by a binding credential (§4.3). Its secret key is the decryption path for shards addressed to the user.

The same key material is used for every message; there is no per-message identity key.

### 4.2 keyId derivation (normative)

The `keyId` — the stable address used in the database, friendships, invitations, and shard map keys — is defined as:

```
keyId = Base64UrlNoPadding( SHA-256( mlDsaPublicKey ) )
```

where `mlDsaPublicKey` is the **raw ML-DSA-65 public-key encoding** — the same 1952-byte sequence carried on the wire as `senderMlDsaPublicKey` (Base64-decoded). The result is a 32-byte digest rendered as 43 base64url characters without padding.

This **pins the canonical thumbprint encoding** that the implementation requires a normative document to fix. It replaces the v9 scheme (RFC 7638 JWK thumbprint of a P-256 public key) entirely; the two are not comparable and a v9 `keyId` **MUST NOT** be accepted by a v10 implementation.

The derivation is synchronous (SHA-256 requires no `crypto.subtle`), so it behaves identically on every runtime. SHA-256's collision and second-preimage resistance is what makes the thumbprint bind each identity uniquely to one public key (security-case assumption **A7**).

### 4.3 Binding credential

A recipient's ML-KEM-768 public key must be bound to their ML-DSA-65 identity so that a substituted KEM key (directory poisoning, a tampered local store, an untrusted exchange channel) is rejected before it is ever used for encapsulation. The binding is a **single signature field**:

```
bindingCredential = Base64( ML-DSA-65.Sign( mlDsaPrivateKey, UTF8( JSON.stringify({ keyId, mlKemPublicKey }) ) ) )
```

- The signed payload is the canonical object `{ keyId, mlKemPublicKey }` in that fixed property order, serialized as UTF-8 JSON (the same canonicalization rule as core signing, §10.2.6).
- The payload is **not** stored inside the credential. A user is always represented by a single ML-DSA + ML-KEM key pair, so the payload is the key material's own top-level fields; a verifier reconstructs it from the material and there is no nested copy that could disagree with the record.
- **No timestamp is signed.** KEM rotation replaces the stored record for a `keyId` rather than ordering credentials by creation time ([ADR 0026](../adr/0026-intentional-kem-key-rotation.md), postponed).

Verification is fail-closed and checks three things: the payload's `keyId` matches the thumbprint of the verifying ML-DSA public key (§4.2), `mlKemPublicKey` is decodable Base64 of the correct length, and the ML-DSA-65 signature is valid. The ML-DSA public key is itself authenticated by the `keyId` thumbprint match, so the credential closes the only remaining substitution gap — swapping the KEM key without changing the address.

### 4.4 Public key material

The out-of-band exchange artifact (directory record, pasted text, or file) carries a user's public material in this shape:

```json
{
  "keyId": "<base64url SHA-256 thumbprint of mlDsaPublicKey>",
  "mlDsaPublicKey": "<standard Base64, 1952 bytes decoded>",
  "mlKemPublicKey": "<standard Base64, 1184 bytes decoded>",
  "bindingCredential": "<ML-DSA-65 signature over { keyId, mlKemPublicKey }, standard Base64>"
}
```

`keyId` is re-derived from `mlDsaPublicKey` and cross-checked at parse time, so a mismatched or substituted record is rejected before use. The binding credential is verified at the **key-acquisition trust point** (import or stored-record load), **not** per message — the per-message wire format is unchanged. This makes the artifact self-authenticating for fully offline exchange: whoever acquires the material verifies the signature locally and needs no connectivity.

**Where the sender gets it.** The reference implementation holds the recipient's material in a local key store that re-verifies the binding credential on every load; peers are added by exchanging material out-of-band (paste or file). No server-side directory is required — the binding credential is precisely what lets key-acquisition trust hold without one. A server-backed directory is a deployment concern left to a later phase of the migration plan.

### 4.5 Capability model

Every user is PQ. There is **no "classic only" state and no v9 fallback**. A recipient is receivable if and only if they are registered with a valid binding credential (§4.3). The sender UI may show per-recipient registration status, but the distinction is "registered" vs "not yet registered", not "quantum-safe" vs "classic".

## 5. Protocol Overview

### 5.1 Envelope encryption model

Every encrypted message follows the same structural pattern, whether addressed to one other party or many:

1. Generate a random **DEK** and encrypt the UTF-8 message body once → `encryptedContent`
2. For **each** intended recipient (including the sender), run `ML-KEM-768.Encaps` to obtain a shared secret, derive a per-recipient **KEK**, and wrap the same DEK → shard in `keyManifest`
3. Sign the core fields with the sender's ML-DSA-65 key → `senderSignature`
4. Store or transmit **core** and **shards** according to the delivery model (§7)

All recipients decrypt the same `encryptedContent`. Shards differ only in how each party unwraps the shared DEK. A one-to-one thread is the case `|recipients| = 1` besides the sender (two shards total when the sender is included).

### 5.2 Key wrapping: ML-KEM encapsulation

DEK shards are wrapped with KEK derived from **ML-KEM-768 encapsulation**, not ECDH. For each message or share delivery:

1. For each recipient `R`: `(kemCiphertext, K) = ML-KEM-768.Encaps(R.mlKemPublicKey)`
2. `KEK = HKDF-SHA-256(ikm = K, salt = S, info = bound context)` (§10.2.4)
3. `shard.encryptedDek = AES-256-GCM(KEK, rawDek)`
4. The recipient recovers `K` with `ML-KEM-768.Decaps(kemCiphertext, recipientSecretKey)`

The recipient's ML-KEM public key is never carried on the wire. The sender obtains it **out-of-band** as part of the recipient's public key material (§4.4), whose owner-signed binding credential authenticates the KEM key to the identity; only the 1088-byte `kemCiphertext` appears in the shard.

**Why the v9 ephemeral ECDH pair is gone.** v9's ephemeral sender ECDHE ([ADR 0003](../adr/0003-ephemeral-sender-ecdhe-for-key-manifest-shards.md)) was never about forward secrecy — it was about **shard binding**: opening Bob's shard had to require _Bob's_ private key, and the _sender's_ long-term private key had to not be sufficient. Under static ECDH a leaked sender key became a universal opener for every shard the sender ever sent; wrapping with a fresh ephemeral pair and discarding `ephemeral_private` closed that sender-side path.

ML-KEM makes that machinery unnecessary by removing the thing being managed. ECDH is **two-party agreement** — there is always a sender-side private key pairing with the recipient's public key. ML-KEM is **one-way encapsulation** — `Encaps(recipient_pub)` uses only the recipient's public key, so the sender holds no private key that pairs with it. The "sender key as universal opener" attack cannot even be expressed: unwrapping Bob's shard requires `Bob_kem_private`, automatically. Recipient-only binding becomes **inherent** rather than constructed.

Per-message freshness is preserved too: `ML-KEM-768.Encaps` is randomized, so each message gets a fresh ciphertext and shared secret — the same separation the ephemeral pair provided. Forward secrecy is unchanged (still absent from the static baseline; see §8.2 and [ADR 0026](../adr/0026-intentional-kem-key-rotation.md)).

### 5.3 Standards alignment

- **ML-KEM-768** (FIPS 203) and **ML-DSA-65** (FIPS 204) are used as specified. ML-DSA signing is **hedged by default** per FIPS 204 — fresh randomness is mixed into every signature — which removes the platform-ECDSA nonce-reuse / fault-attack surface that ES256 left open (§8.2).
- **HKDF-SHA-256 is retained** between the ML-KEM shared secret and the AES-GCM KEK. Its rationale is no longer uniformization (ML-KEM's output `K` is already indistinguishable from uniform by FIPS 203's IND-CPA definition) but **domain separation** and **NIST alignment**: the construction is the SP 800-56C Rev. 2 §5 two-step KDF shape, and the `info` parameter carries the SP 800-56A Rev. 3 §5.8.2 `FixedInfo`-style context binding ([ADR 0027](../adr/0027-hkdf-context-binding-for-ml-kem-kek-derivation.md)).
- **Symmetric crypto** is AES-256-GCM (SP 800-38D) and SHA-256 (FIPS 180-4), unchanged from v9.

This document does **not** claim full NIST SP 800-56A conformance; the ML-KEM construction is a key-encapsulation mechanism rather than an integrated key-establishment scheme, and key confirmation / secret-destroyed assurances are not separately claimed.

### 5.4 Cryptographic primitives (summary)

| Purpose            | Algorithm                                              |
| ------------------ | ------------------------------------------------------ |
| Identity + signing | ML-DSA-65 (FIPS 204), hedged                           |
| Key agreement      | ML-KEM-768 (FIPS 203), per-recipient encapsulation     |
| KEK derivation     | HKDF-SHA-256 over `K`, context-bound `info` (ADR 0027) |
| Message body       | AES-256-GCM                                            |
| DEK wrapping       | AES-256-GCM with HKDF-derived KEK                      |
| `keyId` hash       | SHA-256 over the ML-DSA-65 public key                  |
| Wire encoding      | JSON; binary fields as standard Base64; `keyId` base64url |

Normative algorithm steps, constants, and parameter sizes are specified in §10.

## 6. Message Types

### 6.1 Message envelope v10 (multi-recipient)

The primary envelope. One ciphertext, one `keyManifest` entry per intended recipient. Used for feed posts, direct threads, and any other delivery where the sender chooses who may decrypt. Recipient count is not part of the wire format.

**Core payload** (signed, identical for every viewer), in canonical property order:

- `version` = `10`
- `wrap` = `mlkem768-hkdf-aes`
- `senderMlDsaPublicKey` — the sender's ML-DSA-65 public key, standard Base64
- `encryptedContent` = `{ iv, ciphertext }` (both Base64)
- `senderSignature` — ML-DSA-65 over the canonical core (see below)

**Key manifest** (per-recipient, delivered separately): a map of `keyId` → shard, where each shard is `{ keyId, kemCiphertext, iv, salt, encryptedDek }` (§10.3 step 6).

The sender is always included as a recipient so they can decrypt their own posts, add comments, and create shares.

**Wrap identifier:** `mlkem768-hkdf-aes`. **Version:** `10`.

Compared with v9, the core drops `senderPublicJwk` and `ephemeralPublicKey` (replaced by `senderMlDsaPublicKey`), and the shard drops the inline recipient `publicKey` (the recipient's ML-KEM key is resolved out-of-band, §4.4) in favor of `kemCiphertext`.

### 6.2 Share delivery v2

Grants additional recipients access to an **existing** post without re-encrypting the body.

1. Sharer unwraps the parent DEK from a delivery shard they already hold, using ML-KEM decapsulation with their own secret key
2. For each new recipient (plus the sharer), a fresh `ML-KEM-768.Encaps` produces a new shard carrying the **same** raw DEK and its own `kemCiphertext`
3. A signed **share core** references `parentMessageId` and carries the sharer's ML-DSA public key
4. Recipients decrypt the parent `encryptedContent` using their shard on the share delivery

The parent post's ciphertext and signature are never modified ([ADR 0005](../adr/0005-feed-share-and-comments-parent-dek-model.md) model preserved). The share core is signed with ML-DSA over `{ version, wrap, parentMessageId, sharerMlDsaPublicKey }`; the v1 `ephemeralPublicKey` field disappears. The per-recipient `kemCiphertext`s live in the key manifest exactly as the encrypted DEKs do (delivered alongside, not signature-covered) — shard integrity stays implicit via the AES-GCM tag check on the DEK unwrap.

**Wrap identifier:** `manifest-share-v2`. **Version:** `2`.

### 6.3 Comment v2

Encrypted discussion text bound to a parent post.

1. Author unwraps the parent DEK via their shard (ML-KEM decapsulation)
2. `commentKey = HKDF-SHA-256(parent DEK, random salt)` — **unchanged** from v1; this derivation never touched ECDH or ES256, so it is algorithm-agnostic
3. Comment body encrypted with AES-256-GCM under `commentKey`
4. Signed comment payload includes `messageId` (parent local id), the sender's ML-DSA public key, salt, and `encryptedContent`

Comments do not add recipients to the parent `keyManifest` and do not run a second KEM round. Anyone with parent DEK access can decrypt all comments on that post. Only the signature moves: the comment is signed with ML-DSA over a signable body that carries `senderMlDsaPublicKey` instead of the v9 P-256 `senderPublicJwk`.

**Wrap identifier:** `message-bound-aes` (unchanged). **Version:** `2`.

## 7. Storage Model

### 7.1 Core / shard split

Implementations **MUST** treat the core payload and key-manifest shards as separable units:

```
Message (logical)
├── Core payload     → visible on feed / stored in messages.payload
└── Key manifest     → one shard per (messageId, recipientKeyId)
    ├── shard[Alice]   { keyId, kemCiphertext, iv, salt, encryptedDek }
    ├── shard[Bob]     { keyId, kemCiphertext, iv, salt, encryptedDek }
    └── shard[Sender]  { keyId, kemCiphertext, iv, salt, encryptedDek }
```

This split enables ACL-scoped shard delivery: a server returns only the requesting user's shard while the core payload is public to all feed subscribers. Shards are keyed by `(messageId, recipientKeyId)`, so a client or inbox query fetches a single row in O(1), and each request carries one shard, not the entire manifest.

### 7.2 Client storage (IndexedDB)

| Store                  | Holds                                               |
| ---------------------- | --------------------------------------------------- |
| `messages`             | Core payload; `parentMessageId` for share rows      |
| `message_key_manifest` | Per-recipient shards keyed by `(messageId, keyId)`  |
| `comments`             | Signed comment payloads keyed by parent `messageId` |

### 7.3 Server storage (optional)

When a backend is used, the server stores the core payload and one shard row per intended recipient. Inbox queries return only the authenticated user's shard. The server performs no cryptographic operations on message content.

## 8. Security Considerations

### 8.1 What the protocol provides

- **End-to-end confidentiality** of message plaintext against the server and unauthorized recipients
- **Sender authenticity** via ML-DSA-65 signatures on core payloads, shares, and comments (SUF-CMA, assumption **A3**)
- **Inherent recipient binding** — unwrapping a recipient's shard requires that recipient's ML-KEM secret key; a wrong key fails the AES-GCM tag (assumptions **A1**, **A5**)
- **Shard isolation** — ML-KEM one-way encapsulation makes the v9 "sender key as universal opener" attack inexpressible
- **Identity binding** — the binding credential (§4.3) closes the KEM-key substitution gap
- **KEK context binding** — each KEK is tied to (wrap scheme, derivation version, sender identity, recipient identity) per [ADR 0027](../adr/0027-hkdf-context-binding-for-ml-kem-kek-derivation.md), so cross-context key confusion is impossible

### 8.2 Known limitations

- **Unsigned shards.** `keyManifest` entries are not covered by `senderSignature`. Shard integrity relies on storage-layer trust, ACL enforcement, and the AES-GCM tag on the DEK unwrap (a substituted shard fails decryption unless the attacker also knows the DEK). Context binding (ADR 0027) adds no attack surface here.
- **No inherent forward secrecy for stored posts.** The baseline uses a static long-term ML-KEM key: compromising it retroactively exposes messages addressed to that key, and PQ-only does not change this. Bounded, **voluntary** forward secrecy via intentional user-initiated KEM rotation is specified in [ADR 0026](../adr/0026-intentional-kem-key-rotation.md) and is **postponed** until the PQ-only baseline is implemented. Per-message (ratchet-based) forward secrecy is out of scope.
- **PQ private keys are raw bytes in JS memory** on every runtime (decision D5). The non-extractable-`CryptoKey` guarantee of ADR 0002/0016 cannot hold for ML-DSA / ML-KEM in the supported runtimes. Mitigations: module-scoped lifetimes, clearing on logout/clean-data, best-effort zeroization. This is the accepted cost of one uniform code path.
- **No classical fallback.** If ML-DSA / ML-KEM are broken — algorithmically or via implementation — there is no safety net. Mitigations: parameter agility via the wrap registry (§8.4), watching NIST/CFRG updates, and reserving SLH-DSA (FIPS 205, hash-based) as a conservative fallback.
- **Backend audit status.** The reference backend `@noble/post-quantum` is self-audited with independent ACVP-based reproducibility evidence against NIST vectors (a reproducibility study, **not** an audit) and makes **no constant-time claim**. This is accepted for the client-side E2E threat model.

### 8.3 Sender-as-recipient

The sender's own shard is stored alongside other recipients'. An attacker with the sender's private keys and the sender's shard can decrypt the sender's own posts — by design, to support self-decrypt, comment, and share flows. ML-KEM adds no extra protection for the sender's copy of their own content.

### 8.4 Parameterization note

The normative algorithms are **parameterized by the wrap registry**. The current default parameter set is **ML-KEM-768 + ML-DSA-65** (decision D1, resolved by [ADR 0024](../adr/0024-post-quantum-only-protocol.md)). The protocol design and the security-case theorems (T1–T5, resting on assumptions A1–A7) hold for **any** parameter set registered in the wrap registry; the wire and derivation *shape* is preserved under a parameter change (e.g. ML-KEM-1024 / ML-DSA-87 for a CNSA 2.0 posture, or SLH-DSA as a conservative fallback), with only the fixed sizes in §10.1 changing. Algorithm agility is mandatory: all choices live behind the `version` + `wrap` registry, so a new parameter set is added as a new wrap identifier without renegotiating the design.

### 8.5 Relationship to the security case

This RFC is the **normative source of truth** for the [v10 security case](../verification/0001-security-case-v10.md), which states the threat model (§3), the cryptographic assumptions A1–A7 (§4), and theorems T1–T5 (§6) for server-side storage safety. The security case is re-frozen against this document (open item O4). Where this RFC and the security case describe the same derivation, the byte formats here are authoritative.

## 9. Protocol Versions

| Artifact             | Version           | Wrap identifier / note                          |
| -------------------- | ----------------- | ----------------------------------------------- |
| Message envelope     | **10**            | `mlkem768-hkdf-aes`                             |
| Share delivery       | **2**             | `manifest-share-v2`                             |
| Comment              | **2**             | `message-bound-aes` (wrap unchanged; signature is ML-DSA) |
| Private key envelope | **1**             | entries `ML-DSA-65`, `ML-KEM-768` (§10.7)       |
| HKDF `info` version  | `manifest-v5`     | derivation-scheme label, versioned independently of the envelope version |

The HKDF `info` version (`manifest-v5`) is the **derivation-scheme** label, versioned independently of `MANIFEST_VERSION` (v9 used `manifest-v3`; the original unbound v10 scheme used `manifest-v4`). It is bumped whenever the `info` structure changes; because the label is part of every KEK derivation, different labels can never produce the same keying material.

Implementations **MUST** reject envelopes with unknown `version` or `wrap` values (RFC 0001 §9). Because there are no production users, there is **no requirement to keep reading v9/v1** artifacts; those code paths may be deleted or kept for development reference only. The registry above is what v10 accepts.

## 10. Normative Algorithms

This section is **normative**. Post-quantum operations (ML-KEM, ML-DSA, SHA-256 for `keyId`) run through the reference backend [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum) on raw key bytes; symmetric operations (AES-GCM, HKDF) run through the [Web Cryptography API](https://www.w3.org/TR/WebCryptoAPI/) (`crypto.subtle`). Binary fields on the wire are standard Base64 (RFC 4648 §4); `keyId` values are base64url without padding (RFC 4648 §5).

The fixed byte sizes below are the encodings produced by the pinned backend (`@noble/post-quantum` v0.8.x) and enforced by the implementation; an independent implementation **MUST** produce and accept exactly these encodings.

### 10.1 Cryptographic constants

| Parameter                          | Value                                                                      |
| ---------------------------------- | -------------------------------------------------------------------------- |
| ML-DSA-65 public key               | 1952 bytes (raw encoding)                                                  |
| ML-DSA-65 secret key               | 4032 bytes (raw encoding)                                                  |
| ML-DSA-65 signature                | at most 3309 bytes                                                         |
| ML-KEM-768 public key              | 1184 bytes (raw encoding)                                                  |
| ML-KEM-768 secret key              | 2400 bytes (raw encoding)                                                  |
| ML-KEM-768 ciphertext              | 1088 bytes                                                                 |
| ML-KEM-768 shared secret (K)       | 32 bytes                                                                   |
| `keyId`                            | base64url (no padding) of SHA-256(ML-DSA-65 public key); 43 characters      |
| DEK / KEK algorithm                | AES-GCM, 256-bit key                                                       |
| AES-GCM IV length                  | 12 bytes (96 bits), from `crypto.getRandomValues`                          |
| HKDF hash                          | SHA-256                                                                    |
| HKDF salt length                   | 32 bytes                                                                   |
| Message envelope `version`         | `10`                                                                       |
| Message envelope `wrap`            | `mlkem768-hkdf-aes`                                                        |
| Manifest HKDF `info` version       | `manifest-v5`                                                              |
| Manifest KEK `info`                | UTF-8 octets of the bound derivation context (§10.2.4): wrap label, info version, sender keyId, recipient keyId |
| Share delivery `version`           | `2`                                                                        |
| Share delivery `wrap`              | `manifest-share-v2`                                                        |
| Comment `version`                  | `2`                                                                        |
| Comment `wrap`                     | `message-bound-aes`                                                        |
| Comment HKDF `info`                | UTF-8 octets of `comment-v1:content`                                       |
| Private key envelope `version`     | `1`                                                                        |

Implementations **MUST** reject envelopes whose `version` or `wrap` do not match the expected pair for that message type (§9).

### 10.2 Shared primitives

#### 10.2.1 ML-KEM-768 encapsulation (sender side)

Given a recipient's ML-KEM-768 public key `pk` (raw bytes, 1184 B), resolved out-of-band via the binding credential (§4.4):

```
(kemCiphertext, K) = ML-KEM-768.Encaps(pk)
```

`kemCiphertext` is 1088 bytes and goes in the shard; `K` is the 32-byte shared secret used as the HKDF input (ikm). Encapsulation is **randomized**, so each message yields fresh key-agreement material. The sender holds no private key that pairs with `pk`.

#### 10.2.2 ML-KEM-768 decapsulation (recipient side)

Given the shard's `kemCiphertext` and the recipient's ML-KEM-768 secret key `sk` (raw bytes, 2400 B), selected by the shard's `keyId`:

```
K = ML-KEM-768.Decaps(kemCiphertext, sk)
```

Decapsulation correctness is validated **implicitly**: the derived KEK must unwrap the DEK, so a wrong key fails the downstream AES-GCM tag check instead of yielding a bad secret. FIPS 203's implicit rejection means even adversarial ciphertexts yield a pseudorandom `K` rather than a distinguishable error; implementations **MUST** still treat a failed DEK unwrap as decrypt failure (fail-closed).

#### 10.2.3 Import HKDF key material

Given `K` from §10.2.1 or §10.2.2 (or, for comments, the raw parent DEK):

```
hkdfKeyMaterial = crypto.subtle.importKey('raw', K, 'HKDF', false, ['deriveKey'])
```

This step uses no salt or `info`; it prepares the secret for HKDF expand in §10.2.4.

#### 10.2.4 HKDF expand → AES-GCM KEK (context-bound)

Given `hkdfKeyMaterial` from §10.2.3 and a 32-byte salt `S`:

```
KEK = crypto.subtle.deriveKey(
  { name: 'HKDF', hash: 'SHA-256', salt: S, info: INFO },
  hkdfKeyMaterial,
  { name: 'AES-GCM', length: 256 },
  false,
  keyUsages   // ['encrypt'] on wrap; ['decrypt'] on unwrap
)
```

`INFO` is **required** — there is no unbound default, and an unbound derivation is a compile error ([ADR 0027](../adr/0027-hkdf-context-binding-for-ml-kem-kek-derivation.md)). The two normative `info` values are:

- **DEK-wrap KEK (manifest and share shards):**

  ```
  INFO = UTF-8("mlkem768-hkdf-aes|manifest-v5|sender=" + senderKeyId + "|recipient=" + recipientKeyId)
  ```

  `senderKeyId` is the wrapping party's address — the message sender for manifest shards, the **sharer** for share shards. It is recomputed by thumbprinting the signed core's `senderMlDsaPublicKey` (or `sharerMlDsaPublicKey`), **never** taken from unsigned shard material. `recipientKeyId` is the shard's own `keyId`. `INFO` is **never on the wire** — encrypt and decrypt recompute it from signed core material plus the shard `keyId`, so the binding requires no wire-format change.

- **Comment body key:**

  ```
  INFO = UTF-8("comment-v1:content")
  ```

  Here the ikm is the raw parent DEK, not a KEM secret (see §10.6).

On encrypt, `S` **MUST** be freshly random; on decrypt, `S` **MUST** be the Base64-decoded `salt` from the shard or comment payload.

#### 10.2.5 AES-GCM encrypt / decrypt

**DEK as `CryptoKey` vs `rawDek` (in-memory only).** `generateKey` yields a `DEK` handle for AES-GCM. To wrap the same secret for each recipient, the implementation reads the 32-byte key material in memory:

```
rawDek = crypto.subtle.exportKey('raw', DEK)   // 32 bytes; client memory only
```

`exportKey` here is the Web Cryptography API call — **not** publication in the JSON payload. **`rawDek` MUST NOT appear in cleartext on the wire.** Recipients see only `encryptedDek` in their shard. After unwrap, the recipient runs `crypto.subtle.importKey('raw', rawDek, …)` to obtain a `DEK` handle for body decryption.

**Message body** (one DEK per post):

```
plaintextIv = random(12)
ciphertext = crypto.subtle.encrypt({ name: 'AES-GCM', iv: plaintextIv }, DEK, UTF8(plaintext))
```

**Wrapped DEK** (per recipient shard; `KEK` from §10.2.4):

```
dekIv = random(12)
encryptedDek = crypto.subtle.encrypt({ name: 'AES-GCM', iv: dekIv }, KEK, rawDek)
```

Decrypt is the inverse `crypto.subtle.decrypt` call with the same IV and key. GCM authentication failure **MUST** be treated as decrypt failure (wrong key, wrong shard, or tampering).

#### 10.2.6 Canonical ML-DSA signing

Signable bodies **MUST** be serialized as UTF-8 JSON with a fixed property order (insertion order below), then signed with ML-DSA-65:

```
signature = ML-DSA-65.Sign(mlDsaPrivateKey, UTF8(JSON.stringify(canonicalObject)))
senderSignature = Base64(signature)
```

ML-DSA-65 signing is **hedged by default** per FIPS 204 — fresh randomness is mixed into every signature — so there is no nonce-reuse or fault-attack surface (assumption **A3**). Verification calls `ML-DSA-65.Verify(publicKey, sameBytes, signature)`; malformed signature encodings, wrong keys, and tampered bodies **MUST** all be treated as verification failures (fail-closed). The `keyManifest` and the signature fields themselves are **not** part of the signed byte string.

### 10.3 Message envelope v10 — encrypt

**Inputs:**

- **`plaintext`** — UTF-8 message body to encrypt.
- **Sender v10 identity:** `keyId` (thumbprint of the sender's ML-DSA public key), `mlDsaPublicKey` (raw bytes, carried in the core), `mlKemPublicKey` (raw bytes, for the sender's self-shard), plus the sender's **ML-DSA-65 secret key** (signing) and **ML-KEM-768 secret key** (self-shard decapsulation later).
- **`recipients[]`** — intended recipients, one or many. Each entry provides `keyId` and `mlKemPublicKey` (raw bytes), obtained out-of-band from the recipient's public key material (§4.4) and authenticated by its binding credential. Peer private keys never appear here.

The protocol is identical whether `recipients[]` has one external party or many; only shard count changes.

**Procedure:**

1. **Recipients including sender.** Build `allRecipients = recipients ∪ {sender}` (the sender is a full v10 identity; add the sender's self-shard unless already present). The sender **MUST** be included.

2. **Per-recipient encapsulation.** For each recipient `R` in `allRecipients`: `(kemCiphertext_R, K_R) = ML-KEM-768.Encaps(R.mlKemPublicKey)` (§10.2.1).

3. **Per-recipient KEK.** For each recipient `R`: import `K_R` as `hkdfKeyMaterial` (§10.2.3); draw random 32-byte salt `S_R`; derive `KEK_R` with `INFO = manifestKekHkdfInfo(senderKeyId, R.keyId)` (§10.2.4), where `senderKeyId` is the sender's `keyId`.

4. **DEK and message body.** Generate AES-GCM-256 `DEK`; read `rawDek = exportKey('raw', DEK)` (32 bytes, memory only). Encrypt UTF-8 `plaintext` with the `DEK` handle and random 12-byte IV → `encryptedContent = { iv, ciphertext }` (Base64 for the wire) (§10.2.5).

5. **Wrap DEK per recipient.** For each recipient `R`: AES-GCM-encrypt `rawDek` with `KEK_R` and a fresh random 12-byte IV (§10.2.5). Cleartext `rawDek` stays in client memory; the wire carries only `encryptedDek`.

6. **Key manifest.** Store one shard per recipient in `keyManifest`, keyed by `keyId`:

   | Shard field       | Source                                  |
   | ----------------- | --------------------------------------- |
   | `keyId`           | Recipient's `keyId`                     |
   | `kemCiphertext`   | Base64(`kemCiphertext_R`) from step 2   |
   | `iv`              | Base64(DEK-wrap IV) from step 5         |
   | `salt`            | Base64(`S_R`) from step 3               |
   | `encryptedDek`    | Base64(wrapped DEK) from step 5         |

7. **Core assembly.** Build the signable body in this property order (no `keyManifest`, no signature yet):

   ```json
   {
     "version": 10,
     "wrap": "mlkem768-hkdf-aes",
     "senderMlDsaPublicKey": "<Base64 of sender mlDsaPublicKey>",
     "encryptedContent": { "iv": "<Base64>", "ciphertext": "<Base64>" }
   }
   ```

8. **Sign and output.** ML-DSA-65-sign the canonical body from step 7 (§10.2.6) → `senderSignature`. Emit `{ senderSignature, ...signableBody, keyManifest }`. Implementations **MAY** split core and shards for storage (§7); the cryptographic content is unchanged.

### 10.4 Message envelope v10 — decrypt

**Inputs:**

- **Core payload** — signed manifest core, with or without inline `keyManifest`.
- **Requesting user's shard** — `keyManifest[recipientKeyId]` for the party performing decrypt.
- **Requesting user's ML-KEM-768 secret key** (raw bytes) and **`keyId`** — the `keyId` must match the shard's `keyId`; the secret key decapsulates the shard's `kemCiphertext`.

Each authorized recipient runs the same procedure against their own shard and recovers the same plaintext.

**Procedure:**

1. **Verify signature.**
   - Parse JSON; reject if `version ≠ 10` or `wrap ≠ mlkem768-hkdf-aes`.
   - Reconstruct the signable body (§10.3 step 7 fields only).
   - Verify `senderSignature` against `senderMlDsaPublicKey` (§10.2.6). Abort on failure.

2. **Recompute sender address and load shard.**
   - `senderKeyId = Base64UrlNoPadding(SHA-256(Base64Decode(senderMlDsaPublicKey)))` — recomputed from the **signed** core (§4.2). Derivation **MUST NOT** proceed with an unbound context.
   - `entry = keyManifest[recipientKeyId]`. Abort if missing.

3. **Decapsulate.**
   - `K = ML-KEM-768.Decaps(Base64Decode(entry.kemCiphertext), mlKemPrivateKey)` (§10.2.2).

4. **Derive KEK.**
   - Import `K` as `hkdfKeyMaterial` (§10.2.3).
   - `S = Base64Decode(entry.salt)`.
   - Derive `KEK` with `INFO = manifestKekHkdfInfo(senderKeyId, entry.keyId)` and usages `['decrypt']` (§10.2.4).

5. **Unwrap DEK.**
   - AES-GCM-decrypt `entry.encryptedDek` with `KEK`, IV `Base64Decode(entry.iv)` (§10.2.5) → 32-byte `rawDek` in client memory (still not sent on the wire).

6. **Decrypt body.**
   - `DEK = crypto.subtle.importKey('raw', rawDek, { name: 'AES-GCM', length: 256 }, …)`.
   - Decrypt `encryptedContent` with `DEK`, IV `Base64Decode(encryptedContent.iv)` (§10.2.5) → UTF-8 plaintext.

A GCM failure at any step, or a wrong ML-KEM secret key, **MUST** be reported as decrypt failure (fail-closed).

**Decrypt is offline and self-contained.** The procedure requires nothing beyond the message artifact and the recipient's own key material — no server, no directory, and no previously stored information about the sender. The sender's public key, the signature, and the derivation `senderKeyId` all come from the signed core.

Decrypt succeeds offline when two conditions hold:

- The artifact includes the recipient's **shard** — their `keyManifest` entry carrying the `kemCiphertext` and wrapped DEK. The core alone will **not** decrypt (§7.1).
- The recipient holds their ML-KEM-768 secret key.

Note: offline, the recipient verifies the signature but not the sender's real-world identity; and at *encrypt* time the sender must already hold the recipient's public key material (§5.2).

### 10.5 Share delivery v2 — encrypt and decrypt

Share deliveries reuse the §10.2–§10.3 wrapping for the **same** parent `rawDek`; the parent message body is not re-encrypted.

**Encrypt (sharer):**

1. Recover `rawDek` from a parent or prior share delivery shard the sharer already holds, via ML-KEM decapsulation with the sharer's own secret key (§10.4 steps 3–5; for a parent shard the wrapping `senderKeyId` is the message sender's, for a prior share shard it is that share's sharer's).
2. Verify the parent core signature (§10.4 step 1).
3. Build `allRecipients = newRecipients ∪ {sharer}`. For each recipient `R`: `(kemCiphertext_R, K_R) = ML-KEM-768.Encaps(R.mlKemPublicKey)` (§10.2.1); derive `KEK_R` with `INFO = manifestKekHkdfInfo(sharerKeyId, R.keyId)` — the **sharer's** `keyId` binds every re-wrap shard (§10.2.4).
4. For each recipient: AES-GCM-encrypt the same `rawDek` with `KEK_R` (§10.2.5); assemble shards `{ keyId, kemCiphertext, iv, salt, encryptedDek }` (§10.3 step 6) into a fresh `keyManifest`.
5. Sign a share core (not the parent body) with this canonical object:

   ```json
   {
     "version": 2,
     "wrap": "manifest-share-v2",
     "parentMessageId": "<parent local id>",
     "sharerMlDsaPublicKey": "<Base64 of sharer mlDsaPublicKey>"
   }
   ```

   → `sharerSignature = ML-DSA-65.Sign(...)` (§10.2.6). Output `{ sharerSignature, ...signableBody }` plus the separate `keyManifest`.

**Decrypt (new recipient):**

1. Verify the share core signature and the parent core signature.
2. Confirm `share.parentMessageId` matches the intended parent.
3. Unwrap the DEK from the **share** shard: `K = ML-KEM-768.Decaps(entry.kemCiphertext, recipientSecretKey)`, then derive the KEK with `INFO = manifestKekHkdfInfo(sharerKeyId, entry.keyId)` where `sharerKeyId` is recomputed from the signed share core's `sharerMlDsaPublicKey` (§10.4 steps 3–5).
4. Decrypt the **parent** `encryptedContent` with that DEK (§10.4 step 6).

### 10.6 Comment v2 — encrypt and decrypt

Comments bind to a parent post by `messageId`. They do **not** add `keyManifest` entries. The comment-key derivation is unchanged by the migration; only the signature moves to ML-DSA.

**Encrypt (author with parent access):**

1. Recover the parent `rawDek` (§10.5 parent access / §10.4).
2. `S = random(32)`; import the parent `rawDek` as `hkdfKeyMaterial` (§10.2.3); derive `commentKey` with `INFO = UTF-8("comment-v1:content")` (§10.2.4).
3. Encrypt the comment UTF-8 text with `commentKey` and a random 12-byte IV (§10.2.5) → `encryptedContent = { iv, ciphertext }`.
4. Sign the canonical body:

   ```json
   {
     "version": 2,
     "wrap": "message-bound-aes",
     "messageId": "<parent local id>",
     "senderMlDsaPublicKey": "<Base64 of author mlDsaPublicKey>",
     "salt": "<Base64(S)>",
     "encryptedContent": { "iv": "<Base64>", "ciphertext": "<Base64>" }
   }
   ```

   → `senderSignature = ML-DSA-65.Sign(...)` (§10.2.6). Output `{ senderSignature, ...signableBody }`.

**Decrypt (any party with parent DEK):**

1. Verify the comment signature (§10.2.6 over the signable body above); confirm `messageId` matches the parent.
2. Recover the parent `rawDek` (§10.5 / §10.4).
3. Import the parent `rawDek` as `hkdfKeyMaterial` (§10.2.3); derive `commentKey` with `S = Base64Decode(payload.salt)` and `INFO = UTF-8("comment-v1:content")` (§10.2.4).
4. Decrypt `encryptedContent` with `commentKey` (§10.2.5) → comment plaintext.

### 10.7 Key handling and the private key envelope

v10 has **no** Web Crypto PQ key import and no dual-algorithm import (this replaces RFC 0001 §10.7). Post-quantum keys are **raw bytes**:

- The ML-DSA-65 and ML-KEM-768 keys are held as `Uint8Array`, module-scoped. There is no non-extractable `CryptoKey` path for PQ in the supported runtimes (decision D5, §8.2), so the ADR 0002/0016 `exportKey()`-blocking guarantee does not apply to PQ keys.
- Symmetric crypto (AES-GCM, HKDF) and SHA-256 run on Web Crypto `crypto.subtle` exactly as in v9.

**Private key envelope** ([ADR 0025](../adr/0025-single-multi-key-private-key-file.md)) — the single on-disk artifact serving login and encryption alike:

```json
{
  "version": 1,
  "keys": {
    "mlDsa65": { "alg": "ML-DSA-65", "priv": "<Base64 secret key, 4032 bytes decoded>" },
    "mlKem768": { "alg": "ML-KEM-768", "priv": "<Base64 secret key, 2400 bytes decoded>" }
  }
}
```

- `priv` is the raw secret key in standard Base64. Entries are self-describing (`alg`) so future parameter sets can be added without a format change.
- Detection is simply "top-level `version` + `keys` present". There is **no** legacy bare-P-256 shape to dual-read.
- Parsing is fail-closed: `version` must equal `1`; each entry's `alg` must match and its `priv` must decode to exactly the expected byte length (4032 for ML-DSA-65, 2400 for ML-KEM-768).
- The **login `keyId`** is recovered from the envelope: the ML-DSA public key is derived from the envelope's ML-DSA secret key and thumbprinted (§4.2) — the envelope alone determines the user's address.

**Public key material** is the out-of-band counterpart (§4.4), verified at the key-acquisition trust point.

## 11. Planned / Future Normative Content

The following are specified outside this document or in later revisions:

1. **API request authentication v3** — ML-DSA-65 proofs over the existing time-slot + one-time-nonce model ([migration plan §6.5](../migration/post-quantum-migration-plan.md), Phase 3). A dedicated ADR will specify it; the current implementation still uses v2 ES256 proofs.
2. **Interoperability test vectors** — format known-answer tests and context-separation tests exist in the implementation's round-trip suite; NIST KAT vectors and an independent-implementation vector set remain planned.
3. **Feed-bridge session crypto** — migration plan §6.3; when migrated it **MUST** adopt the ADR 0027 bound `info` (the required parameter makes that obligation a compile error until then).
4. **KEM rotation / bounded forward secrecy** — [ADR 0026](../adr/0026-intentional-kem-key-rotation.md), postponed until the PQ-only baseline is implemented.
5. **RFC 0001 cross-references** — RFC 0001 will be updated to point at this document for v10 (migration plan Phase 7).

## 12. References

### 12.1 Internal

- [ADR 0024: Post-quantum-only protocol](../adr/0024-post-quantum-only-protocol.md) — the foundational PQ-only decision
- [ADR 0025: Single multi-key private key file](../adr/0025-single-multi-key-private-key-file.md) — the private key envelope
- [ADR 0026: Intentional KEM key rotation](../adr/0026-intentional-kem-key-rotation.md) — bounded forward secrecy (postponed)
- [ADR 0027: HKDF context binding for ML-KEM KEK derivation](../adr/0027-hkdf-context-binding-for-ml-kem-kek-derivation.md) — the bound `info`
- [ADR 0003: Ephemeral sender ECDHE for key-manifest shards](../adr/0003-ephemeral-sender-ecdhe-for-key-manifest-shards.md) — superseded by ML-KEM encapsulation
- [ADR 0005: Feed share and comments — parent DEK model](../adr/0005-feed-share-and-comments-parent-dek-model.md) — preserved by share v2 / comment v2
- [ADR 0006: Known DEK does not recover recipient private key](../adr/0006-known-dek-does-not-recover-recipient-private-key.md)
- [RFC 0001: Message Encryption Protocol](./0001-message-encryption-protocol.md) — the v9 protocol (reference only)
- [Security case: Protocol v10](../verification/0001-security-case-v10.md) — threat model, assumptions A1–A7, theorems T1–T5
- [Post-quantum migration plan](../migration/post-quantum-migration-plan.md)

### 12.2 External

- FIPS 203 — ML-KEM: Module-Lattice-Based Key-Encapsulation Mechanism
- FIPS 204 — ML-DSA: Module-Lattice-Based Digital Signature Standard
- FIPS 205 — SLH-DSA: Stateless Hash-Based Digital Signature Standard (reserved fallback)
- FIPS 180-4 — Secure Hash Standard (SHA-256)
- [NIST SP 800-38D](https://csrc.nist.gov/publications/detail/sp/800-38d/final) — Galois/Counter Mode (GCM)
- [NIST SP 800-56A Rev. 3](https://csrc.nist.gov/publications/detail/sp/800-56a/rev-3/final) — Recommendation for Pair-Wise Key-Establishment Schemes (§5.8.2 `FixedInfo`)
- [NIST SP 800-56C Rev. 2](https://csrc.nist.gov/publications/detail/sp/800-56c/rev-2/final) — Recommendation for Key-Establishment Schemes (§5 two-step KDF)
- [NIST SP 800-108](https://csrc.nist.gov/publications/detail/sp/800-108/rev-1/final) — PRF-based Key Derivation (approved KDF family)
- [RFC 5869](https://www.rfc-editor.org/rfc/rfc5869) — HMAC-based Extract-and-Expand Key Derivation Function (HKDF)
- [RFC 4648](https://www.rfc-editor.org/rfc/rfc4648) — Base64 encoding (and base64url)
- [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) — Key words for use in RFCs
- [noble-post-quantum](https://github.com/paulmillr/noble-post-quantum) — the reference pure-JS PQ backend

## Appendix A. High-Level Encrypt / Decrypt Flow

```
ENCRYPT (sender client) — see §10.3
═══════════════════════════════════════════════════
  Step 1   recipients ∪ {sender}
  Step 2   per recipient: ML-KEM-768.Encaps(R.mlKemPublicKey) ──► kemCiphertext_R, K_R
  Step 3   per recipient: HKDF(K_R, random salt, info=wrap|v5|sender|recipient) ──► KEK_R
  Step 4   plaintext ──► random DEK ──► AES-GCM ──► encryptedContent
  Step 5   AES-GCM(KEK_R, rawDek) ──► shard_R { keyId, kemCiphertext, iv, salt, encryptedDek }
  Step 6   assemble core payload (senderMlDsaPublicKey, encryptedContent, keyManifest)
  Step 7   ML-DSA-65 sign(core) ──► senderSignature


DECRYPT (recipient client) — see §10.4
═══════════════════════════════════════════════════
  Step 1   verify senderSignature (ML-DSA-65 over core)
  Step 2   senderKeyId = SHA-256-thumbprint(senderMlDsaPublicKey); load own shard
  Step 3   K = ML-KEM-768.Decaps(shard.kemCiphertext, own mlKemPrivateKey)
  Step 4   HKDF(K, shard.salt, info=wrap|v5|sender|recipient) ──► KEK
  Step 5   AES-GCM(KEK, shard.encryptedDek) ──► rawDek
  Step 6   AES-GCM(DEK, encryptedContent) ──► plaintext
```