# 0027. Keep HKDF over the ML-KEM secret and bind KEK derivation to the wrap context

- **Status:** Accepted
- **Date:** 2026-12-25

## Context

Two questions arose during the v9 → v10 migration ([ADR 0024](./0024-post-quantum-only-protocol.md)):

**1. Is HKDF still needed on top of ML-KEM?** In v9, `HKDF(Z)` did double duty:

- **Uniformization.** ECDH's output `Z` is a curve-point x-coordinate — algebraically structured, *not* uniform over the 2²⁵⁶ key space. RFC 7748 §6, RFC 5869, and SP 800-56A all require passing `Z` through a KDF before key use.
- **Labeled derivation.** The KEK was derived under an explicit context label, separating manifest-wrap keys from other key types.

ML-KEM removes the first job. FIPS 203's decapsulation output `K` (32 bytes for every parameter set) is indistinguishable from uniform *by construction* — that is precisely its IND-CPA security definition (security-case assumption A1) — and FIPS 203's implicit rejection means even adversarial ciphertexts yield a pseudorandom `K` instead of a distinguishable error. So with ML-KEM, HKDF no longer uniformizes anything. The question is whether the second job justifies keeping it.

**2. The `info` binding gap.** The v10 KEK derivation used a single global constant `info = "manifest-v4:key-wrap"` for every recipient, every message, and every call site — no party identity, scheme identifier, or transaction context in the derivation. This is the `hkdf-fixedinfo` item of the NIST SP 800-56A alignment plan (`.cursor/plans/nist_sp_800_56a_alignment.plan.md`):

- SP 800-56A Rev. 3 §5.8.2: `FixedInfo` "**should** be used to ensure that the derived keying material is adequately 'bound' to the context of the key-agreement transaction"; failure to bind "could adversely affect the types of assurance that can be provided."
- SP 800-56C Rev. 2 §4.1: `FixedInfo` is "a bit string of context-specific data that is appropriate for the relying key-establishment scheme." Our HKDF construction is the SP 800-56C Rev. 2 §5 two-step (extraction-then-expansion) method with HKDF (RFC 5869 / SP 800-108) as the approved KDF family — the standard NIST shape, but missing its binding input.

In the v10 framing the gap's practical severity is lower than the v9 one: ML-KEM `Encaps` is randomized (fresh `K` per encapsulation) and each shard carries a fresh random 32-byte salt, so KEKs were already unique per shard. The real losses were: **audit conformance** (no FixedInfo), **bug blast radius** (the low-level API had a *default* `info`, so a call site that forgot to pass context silently derived a same-shaped key in the wrong context), **KAT testability** (derivation was not a pure function of public wire material), and **future hybrid / multi-secret constructions**, which need a context-binding KDF regardless.

The app is **not in production** (ADR 0024's premise: no users, messages, or key files to preserve), so the derivation can change within v10 without a wire-format version bump.

## Decision

**Keep HKDF-SHA-256 between the ML-KEM shared secret and the AES-GCM KEK, and bind its `info` to the wrap context.**

### 1. HKDF stays — the justification shifts from uniformization to binding

HKDF is retained in v10, but its rationale is no longer "hash the structured ECDH secret" (that rationale died with ECDH). It is kept for:

- **Domain separation / labeling.** Every KEK is derived under an explicit context; the derivation is never a bare `K` floating outside a scheme.
- **NIST alignment.** SP 800-56A Rev. 3 §5.8.2 / SP 800-56C Rev. 2 expect derived keying material bound to transaction context; HKDF is the approved two-step construction (SP 800-108 family). Removing HKDF would move the protocol *away* from the NIST shape for no measurable gain (one HMAC-SHA-256; 32 B in → 32 B out, no entropy loss — `K` is already full-entropy).
- **Security-case continuity.** Assumption A4 models HKDF as a random oracle over its inputs; the frozen theorems (T2's game hop `A4 HKDF-RO`) are stated against this step. Keeping it leaves the formal model untouched.
- **Fail-loud misuse.** With `info` a *required* parameter (Decision 3), a future derivation path that forgets context is a compile error instead of a silent wrong-context key.
- **Agility.** Hybrid or multi-secret KEM constructions (e.g., ML-KEM-1024 wraps, future `Z || T` hybrids per SP 800-56C Rev. 2 §2) will need a binding KDF regardless; the slot exists and is tested.

### 2. `info` becomes per-shard context-bound

```text
info = UTF-8("<wrap>|<infoVersion>|sender=<senderKeyId>|recipient=<recipientKeyId>")
```

Example: `mlkem768-hkdf-aes|manifest-v5|sender=<b64url>|recipient=<b64url>`.

- `<wrap>` — the wire wrap identifier (`mlkem768-hkdf-aes`), making the derivation self-describing and algorithm-agile across the wrap registry (a future `mlkem1024-…` wrap derives different keys under a different label).
- `<infoVersion>` — `HKDF_INFO_VERSION` = `manifest-v5`, the **derivation-scheme** label, versioned *independently* of `MANIFEST_VERSION` (continuing the existing convention: protocol v9 used `manifest-v3`, the original unbound v10 scheme used `manifest-v4`). Bump on any change to the `info` structure — the label is part of every KEK, so different labels can never produce the same keying material.
- `<senderKeyId>` / `<recipientKeyId>` — v10 addresses: base64url SHA-256 thumbprints of the ML-DSA-65 public keys (`keyId`). For **share shards** these are the *sharer's* keyId and the new recipient's keyId (the sharer is the party that performed the encapsulation).
- The per-shard **random 32-byte `salt` is unchanged** (nonce-like role, stays on the wire); the context lives in `info` — the standard HKDF split (Extract input vs. Expand input).
- `info` is **never on the wire**: encrypt and decrypt recompute it from signed core material (`senderMlDsaPublicKey` / `sharerMlDsaPublicKey` → thumbprint) plus the shard's own `keyId`. **No wire-format change, no `MANIFEST_VERSION` bump** — the change lands within v10 while nothing is deployed.

The canonical builder is `manifestKekHkdfInfo(senderKeyId, recipientKeyId)` in `packages/core/src/crypto/kekBinding.ts`; its byte format is pinned by a known-answer test.

### 3. `info` is a required parameter — no unbound default

The global `HKDF_INFO` constant is removed. `deriveAesGcmKeyFromHkdfMaterial`, `deriveAesGcmKekFromHkdfMaterial`, and `deriveKekFromSharedSecret` now **require** `info`; `derivePerRecipientKek(recipients, senderKeyId)` and `decryptDekFromManifestEntry(entry, sk, senderKeyId, …)` take the binding context explicitly. Unbound derivation is a compile error, not a silent key-reuse hazard. The comment path (`COMMENT_HKDF_INFO` over the per-message random DEK) keeps its own distinct label — see Decision 4.

### 4. Explicitly **not** bound (and why)

- **KEM ciphertext** — `K` is already a function of (ciphertext, recipient secret key); binding the ciphertext into `info` would be redundant with the ikm.
- **Recipient ML-KEM public key** — not echoed on the wire (decision D2, resolved from the directory), and binding to it would break [ADR 0026](./0026-intentional-kem-key-rotation.md) rotation: every old shard would become undecryptable at rotation unless the rotating key were echoed. `keyId` (the ML-DSA thumbprint) is rotation-stable and already on the shard.
- **`messageId`** — available at decrypt time but adds nothing: the AES-GCM tag on the DEK wrap already ties shard ↔ body, and share deliveries carry two ids (parent + share). Recorded here so the omission is deliberate, not an oversight.
- **Comment path** — `commentKey = HKDF(parent DEK, COMMENT_HKDF_INFO)` derives from a per-message random DEK (already unique per message) under its own label; the alignment plan scopes it out ("unless we want SP 800-56C binding there too"). Revisit only if the comment path ever gains a static-secret ikm.

## Consequences

### Positive

- KEKs are cryptographically tied to (wrap scheme, derivation version, sender identity, recipient identity); cross-context confusion becomes impossible even if a future code path reuses raw KEM secrets or salts.
- Closes the alignment plan's highest-impact crypto gap (`hkdf-fixedinfo`) for v10 — FixedInfo-style party + scheme binding, NIST-aligned.
- Derivation is now a pure function of public wire material + the KEM secret → known-answer tests are possible (format KAT + context-separation tests in `v10RoundTrip.test.ts`).
- No wire change; lands within v10 pre-launch under ADR 0024's no-production-users premise.
- Security theorems unaffected: A4 models HKDF as a random oracle over its inputs and `info` is an abstract input — binding only strengthens separation. Security case updated to v1.5 (§2.2 description); statements/assumptions unchanged; O4 (re-freeze when RFC 0002 lands) still covers the final wording.

### Negative / limitations

- **Breaking derivation change within v10** — anything encrypted under the unbound scheme becomes undecryptable. Only local/dev artifacts exist (no production users, per ADR 0024/0025); accepted.
- **Feed-lab bridge migrated (2026-12-29)** — obligation met: `feedLabBridgeClientCrypto.ts` and the bridge session envelope now compile against v10 core and adopt bound `info`. Manifest wraps go through the v10 KEK path (`derivePerRecipientKek` / `encryptManifestWithPerRecipientKek`, whose binding context is explicit per Decision 2), and the bridge session KEK follows the same pattern with its own label: `feed-bridge-session|feed-bridge-v1|session=<sessionKeyId>`.
- Slightly more derivation inputs to keep in sync between encrypt and decrypt paths — both recompute from signed core + shard `keyId`; tests pin the format.
- Binding does not change the §3.3 shard-substitution caveat: shards remain unsigned and integrity is still the GCM tag. Binding adds no attack surface (an adversary cannot forge a valid wrap without the recipient's KEM secret, bound or not).

## Alternatives considered

### Use the ML-KEM shared secret directly as the KEK (drop HKDF)

Defensible on uniformity grounds — `K` is indistinguishable from uniform (FIPS 203 IND-CPA; implicit rejection keeps it pseudorandom under crafted ciphertexts). Rejected: loses domain separation/labeling, breaks the security case's A4 modeling and the `mlkem768-hkdf-aes` wrap identity, fails SP 800-56C alignment, saves one HMAC (negligible), and would have to be re-added the moment a hybrid construction or a second wrap type appears.

### Put the context in `salt` instead of `info`

`salt` is already per-shard random and on the wire; overloading it with identity context conflates the nonce-like role with the label role and complicates the ADR 0026 rotation story. Keep random salt (Extract input) + bound `info` (Expand input) — the standard HKDF split.

### Bump `MANIFEST_VERSION` to 11 for the derivation change

Unnecessary: `info` is not wire material; shard and core fields are unchanged. The `manifest-v5` info label carries the derivation version. A version bump would have forced dual-read machinery for zero stored-message benefit.

### Bind the KEM ciphertext / `messageId` / recipient KEM public key

See Decision 4 — redundant with the ikm / the GCM tag, or broken by decision D2 and ADR 0026 rotation.

## References

- Code: `packages/core/src/crypto/kekBinding.ts`, `manifestEncrypt.ts`, `manifestDecrypt.ts`, `manifestShare.ts`, `constants/manifest.ts`; tests in `apps/encrypt/web/src/crypto/v10RoundTrip.test.ts`
- Related ADRs: [0024](./0024-post-quantum-only-protocol.md) (PQ-only; HKDF retained), [0026](./0026-intentional-kem-key-rotation.md) (rotation — why KEM public keys are not bound), 0003/0006 (historical ECDH + HKDF reasoning, superseded)
- NIST SP 800-56A Rev. 3 (2018) §5.8.2 — `FixedInfo` should bind derived keying material to the key-agreement transaction context
- NIST SP 800-56C Rev. 2 (2020) §4.1 (FixedInfo as context-specific data), §5 (two-step extraction-then-expansion — the HKDF shape)
- RFC 5869 — HKDF; SP 800-108 — PRF-based key derivation (approved KDF family)
- FIPS 203 — ML-KEM: IND-CPA security definition + implicit rejection in Decaps
- RFC 7748 §6 — why ECDH `Z` had to be hashed (the v9 rationale that no longer applies)
- Security case: `docs/verification/0001-security-case-v10.md` (A4, §2.2, changelog v1.5)
- Plan: `.cursor/plans/nist_sp_800_56a_alignment.plan.md` (`hkdf-fixedinfo`)