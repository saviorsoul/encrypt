# Security Case: Protocol v10 — Server-Side Storage Safety

| Field       | Value                                                                 |
| ----------- | --------------------------------------------------------------------- |
| **Status**  | **FROZEN 1.0** — §6 statements + §4 assumptions approved by owner 2026-12-23; verification plan (§7) amended at v1.1; §8 theorem table updated at v1.2; §6 computational tier concrete-bound at v1.3 (owner-approved 2026-12-24); §6 bound values instantiated at v1.4 (owner-directed 2026-12-24); §2.2 derivation description updated at v1.5 (ADR 0027; statements + assumptions unchanged) |
| **Version** | 1.5 (§2.2 KEK derivation updated for ADR 0027 HKDF context binding; statements + assumptions unchanged from frozen v1.0) |
| **Date**    | 2026-12-21                                                            |
| **Owner**   | Artur Bańka                                                           |
| **Prepared**| Agent-drafted at owner's direction; owner review pending               |
| **Scope**   | Protocol v10 only (PQ-only envelope, shares, comments). No v9 coverage. |
| **Target**  | Phase 0 artifact of the formal verification effort (see §7)           |

## 1. Purpose and how to read this document

This document is the specification half of a formal verification effort for the Encrypt
protocol. It fixes, before any proof work begins:

1. the **threat model** (§3) — what the adversary may do, and the boundary of the claim;
2. the **idealizations and assumptions** (§4) — every cryptographic hardness assumption
   the theorems rest on, stated once, in one place;
3. the **theorem statements** (§6) — the properties to be proven, with quantifiers;
4. the **out-of-scope list** (§5) — what this effort explicitly does *not* claim.

Once the owner approves §6, those statements are **frozen**: all subsequent proofs are
machine-checked against exactly this text, and any amendment requires a new review cycle
(the statement-freeze discipline used by the AlphaProof Code work on Signal — a proof of a
sloppy statement proves nothing).

**Freeze record:** §6 (T1–T5) and §4 (A1–A7) were approved by the owner on 2026-12-23 and
frozen as v1.0. Phase 1 proofs are checked against this text. The freeze covers the
*statements* and *assumptions*; the verification plan (§7) and claim wording (§8) remain
amendable with owner approval — v1.1 amends §7 (see changelog). At v1.3 (owner-approved
2026-12-24, Path B) the §6 *computational* clauses of T2/T4/T5 were restated with explicit
concrete bounds (game-hop reductions over the idealized primitives, relative to `CompBounds`),
and T3's computational refinement deferred (subsumed by A2). The symbolic statements, the
informal statements, and the §4 assumptions are unchanged. At v1.4 (owner-directed
2026-12-24, reopening deferred decision D1) the `CompBounds` numeric values for the v10
parameter set were instantiated (`v10Bounds`, §6.7) from the FIPS 203/204 security levels
and published bounds; theorem statements, assumptions, and proof structure are unchanged —
only the parameter values are fixed.

The verification methodology follows the lineage of the machine-checked Signal
verification (AlphaProof Code, arXiv:2612.26424; Signal Shot, Beneficial AI Foundation):
a **symbolic (Dolev-Yao) model** of the protocol, **idealized cryptographic primitives**,
and **explicit, standard assumptions**. Unlike that effort, this one is scoped to the
protocol level, not machine code — see §5. The plan pairs the proof layer (Lean) with an
independent symbolic attack-search model (Tamarin, §7 Phase 1b), so that a logical protocol
bug surfaces as a concrete attack trace rather than merely as an unprovable statement.

## 2. Protocol summary (v10)

Normative source of truth: RFC 0002 (planned, Phase 1 of the migration plan — **not yet
written**). This section summarizes v10 as fixed by [ADR 0024], the
[post-quantum migration plan](../migration/post-quantum-migration-plan.md) §6, and the
current implementation in `packages/core/src/crypto/`. Theorem statements here are drafted
against that basis and **must be re-frozen when RFC 0002 lands** (open item O4, §9).

### 2.1 Identity and binding

- Every user holds one **ML-DSA-65** key pair (FIPS 204). The identity address `keyId` is
  the SHA-256 thumbprint (base64url) of the ML-DSA public key.
- Every user holds one **ML-KEM-768** key pair (FIPS 203). Its public key is published via
  a **binding credential** `{ keyId, mlKemPublicKey }` signed with the user's ML-DSA key
  (canonical JSON signing bytes, RFC 0001 §10.2.5 rule). Clients verify the credential
  signature and the `keyId` ↔ public-key thumbprint match before trusting `mlKemPublicKey`
  — and re-verify stored material on every load (fail-closed; poisoned keys are never used
  for encapsulation). This verification authenticates **key binding, not personhood**: it
  proves the KEM key belongs to the ML-DSA identity, never that the identity is the human
  a user intends to trust (§3.4 item 4, §5 item 8).
- No timestamp is signed inside the credential; KEM rotation ([ADR 0026]) replaces the
  stored record for a `keyId`.

### 2.2 Message envelope v10 (`mlkem768-hkdf-aes`)

Per message, one random **DEK** (AES-256-GCM) encrypts the body once; each recipient
receives an individually wrapped copy. Per recipient *R* (the sender is always included as
a recipient, for self-decrypt):

1. `Encaps(R.mlKemPublicKey)` → `(kemCiphertext, kemSharedSecret)` — fresh randomness per
   encapsulation; no ephemeral key pair (replaces v9 ephemeral ECDH, ADR 0003 → 0024).
2. `KEK = HKDF-SHA-256(salt, ikm = kemSharedSecret, info)` with a fresh 32-byte salt and
   the **context-bound** `info` (ADR 0027):
   `info = UTF-8("<wrap>|manifest-v5|sender=<senderKeyId>|recipient=<recipientKeyId>")`,
   i.e. wrap identifier + derivation-scheme version + both parties' keyIds (for share
   shards: the sharer's keyId and the new recipient's keyId). Both keyIds are recomputed
   from signed core material + the shard's `keyId` — `info` is never on the wire. HKDF is
   retained even though ML-KEM's `K` is already pseudorandom (FIPS 203 IND-CPA): it
   provides domain separation / context binding (SP 800-56A Rev. 3 §5.8, SP 800-56C
   Rev. 2 one-step KDF), not uniformization (the v9 rationale for hashing ECDH `Z`).
3. Shard entry: `{ keyId, kemCiphertext, iv, salt, encryptedDek }` where `encryptedDek =
   AES-GCM(KEK, rawDek)` with a fresh 12-byte IV. The recipient's ML-KEM public key is
   **not** echoed on the wire — it is resolved out-of-band from the directory (decision
   D2); validation is implicit in the GCM tag check.

**Core (signed, publicly visible):** `{ version: 10, wrap: "mlkem768-hkdf-aes",
senderMlDsaPublicKey, encryptedContent: { iv, ciphertext } }` plus `senderSignature`
(ML-DSA-65 over the canonical signable body). **Shards are not covered by the signature**
(v10 decision; see §3.3 for why this does not weaken the claims).

### 2.3 Shares v2 and comments v2

- **Share v2** (`manifest-share-v2`): the sharer decapsulates the parent DEK with their own
  ML-KEM key, then re-encapsulates independently per new recipient. Share core signed with
  ML-DSA over `{ version, wrap, parentMessageId, sharerMlDsaPublicKey }`. Parent ciphertext
  untouched (ADR 0005 model preserved).
- **Comment v2** (`message-bound-aes`): `commentKey = HKDF(parent DEK, salt)` — unchanged
  from v9; only the signature moves to ML-DSA.

### 2.4 Implementation basis (for assumption scoping only)

PQ operations run through `@noble/post-quantum` v0.8.0 (sole backend, pure TypeScript);
symmetric crypto (AES-GCM, HKDF-SHA-256, SHA-256) runs on WebCrypto `crypto.subtle`. The
implementation is part of the trusted computing base of the *artifact* but **not** of the
theorems — the theorems are about the protocol model (§5, §7 Phase 2).

## 3. Threat model

### 3.1 Parties

| Party | Role under the model |
| ----- | -------------------- |
| **Sender / sharer / comment author** | May be controlled by the adversary (Byzantine): composes records, encapsulates to any key, sends arbitrary material. Sender honesty is never assumed — see §3.4. |
| **Recipient** | The protected principal: an honest client in the target set *R* that holds its own long-term keys and decrypts its own shard. Recipients outside *R* may be corrupted (§3.2). |
| **Server** | May be fully controlled by the adversary, subject to the passive-store boundary (§3.3): persists and delivers all cores, shards, credentials, and metadata; performs no crypto on content. |
| **Adversary** | May play any role above except the protected recipient; capabilities fixed in §3.2. |

### 3.2 Adversary capabilities

The adversary is a Dolev-Yao network adversary with:

1. **Full read access to the server store**: every core, every shard (for every recipient,
   not only its own), every binding credential, all directory and message metadata.
2. **Full network control**: read, withhold, reorder, and replicate records in transit.
   Withholding affects availability only; the confidentiality theorems are stated for the
   full-read view, which subsumes any delivery choice the adversary makes.
3. **Corruption of users outside the target recipient set**: the adversary obtains the
   long-term private keys (ML-DSA + ML-KEM) of any user not in *R*, and may do so
   **adaptively** — corrupted keys are added to the adversary's knowledge when the
   corruption happens, not only at the end.
4. **Arbitrary volume**: polynomially many messages, shares, and comments; the adversary
   chooses recipient sets, message bodies, and which records to reveal.
5. **Control of any sending party**: the adversary may act as sender, sharer, or comment
   author — creating records itself, including with crafted `kemCiphertext`s, malformed
   material, and forged-signature attempts. Sender honesty is never assumed; §3.4 states
   what adversarial senders can and cannot achieve.

The adversary **cannot**: obtain the private keys of users in the target recipient set *R*;
control the randomness of honest clients; inspect or alter honest client internals.

### 3.3 Passive-server boundary and record substitution

**Decisions baked into this document** (owner, 2026-12-21):

- v10 does **not** sign shards. Shard integrity remains implicit via the AES-GCM tag check
  on the DEK unwrap (migration plan §6.3).
- The headline claim is scoped to a **passive server**: the adversary reads and selects
  stored records but the theorems do not assert tamper-evidence.

Why an unsigned, substitutable shard does not weaken T2–T3 — the argument that belongs in
the artifact as a scoped remark (not a theorem):

1. **AEAD integrity.** A substituted or corrupted shard yields an AES-GCM decryption
   failure under the recipient's KEK — the recipient experiences *failure*, never a wrong
   plaintext and never a leaked DEK. Producing a valid wrap requires the KEK, which
   requires the recipient's ML-KEM private key (assumption A1).
2. **No decapsulation oracle.** The server may substitute a `kemCiphertext` in a shard,
   but the recipient's decapsulation result is never revealed back to the server; a
   substituted ciphertext produces failure, nothing more. The adversary cannot turn honest
   clients into decapsulation oracles.
3. **Key recovery is shard-independent.** Shards contain only public-key material,
   encapsulation ciphertexts, and GCM-wrapped DEKs. Accumulating them attacks only the
   hardness assumptions A1/A2/A4/A5 — the same assumptions as T2/T3, with no additional
   surface.

**Precise claim wording for the artifact** (use this phrasing; do not overclaim):

> Substitution of stored records can only cause failure, or swap in a whole consistent
> message; it cannot leak plaintexts or key material.

**Whole-message swap caveat.** An active adversary *can* substitute a consistent
`(core, shard)` pair for another internally consistent message: the recipient decrypts
successfully — a different, legitimately signed message they were also authorized for.
That is message-level deception inherent to any server that controls delivery, not a
cryptographic break, and it is outside the claim. Stating this precisely is what makes the
claim survive review.

**Failure-oracle boundary.** The protocol reveals no decryption outcome to the server. The
implementation must not either (error timing, retry behavior, response codes). This is an
implementation requirement, noted here so the artifact's scope is explicit.

### 3.4 Malicious senders: what is and is not protected

The app — frontend and backend alike — owes every user protection from the dangers other
users pose. Under this model the sender role is fully adversarial (§3.2 item 5), and the
theorems are stated for an honest recipient *R* against *any* sender behavior.

**Cannot achieve (by the protocol, given the theorems):**

1. **Learn plaintexts** of messages created by honest senders for *R*, no matter how much
   other material the sender contributes to the store (T2, T4).
2. **Break any user's long-term keys** — including keys of users outside *R* — even when
   the sender contributes arbitrarily crafted public material: crafted KEM ciphertexts,
   malformed shards, forged-looking signatures (T3). A1/A2 are used in their full
   adversarial-query form: they hold against arbitrary, adaptively chosen inputs, not
   only honestly generated ones.
3. **Impersonate another user** (T5) — including forging a binding credential
   that redirects a victim's key address to an attacker-controlled KEM key. Directory
   credential integrity under a passive server rests on registration-time ownership
   vouching (ADR 0022) plus ML-DSA unforgeability (A3); an *active* server substituting
   credentials is outside the §3.3 boundary.

**Can still do (accepted, or outside cryptographic scope):**

1. **Availability**: create invalid or broken shards so *R*'s decryption fails — the
   well-known, accepted threat. GCM tag failure contains it to failure (A5, §3.3): never
   wrong plaintext, never key material.
2. **Hostile content — execution vector mitigated at the client; deception vector open**:
   a sender can still send any plaintext to any recipient; end-to-end encryption protects
   content *from third parties*, never recipients *from senders*. The *code-execution*
   class (script/HTML injection) is mitigated by a client-side rendering invariant,
   verified in the codebase (2026-12-21): message bodies are rendered exclusively as
   escaped plain text (React JSX interpolation, `whiteSpace: 'pre-wrap'`), with no
   `dangerouslySetInnerHTML`, no markdown or auto-linking libraries, no dynamic
   `href`/`src` sinks fed from message content, and a strict CSP (`packages/csp`) as
   defense-in-depth. What remains is *non-execution* harm — phishing,
   impersonation-style text, bidi/zero-width spoofing — which is product-level
   (moderation, blocking), not protocol-level. Because the mitigation lives in the
   rendering layer it is an **invariant with regression risk**: any future rich-text,
   markdown, or link rendering of message content re-opens the execution vector. See the
   implementation requirements below and the Phase 2 check (§7).
3. **Probe *R*'s implementation**: submit crafted inputs to *R*'s decapsulation, parsing,
   and verification paths. The protocol's answer is that every recipient-side operation is
   **fail-closed** and reveals nothing back to the sender — there is no decryption,
   decapsulation, or verification oracle for senders, symmetric to the server oracle
   boundary in §3.3. Residual implementation robustness (side channels, memory safety,
   parser hardening) is TCB scope (§5 item 4), addressed by Phase 2 conformance and
   fuzzing (migration plan §9), not by these theorems.
4. **Present a wholly new fake identity** (fabricated friendship): an attacker can
   register any number of self-consistent identities — new `keyId`s with binding
   credentials signed by attacker-generated keys — and present them as friends. These
   verify perfectly, because credential verification authenticates *key binding*, never
   *personhood*. The theorems do not protect the social graph: the defenses are
   registration-time vouching (ADR 0022), invitation-only deployment (ADR 0023), and the
   user's own judgment at key exchange — in v10, recipients enter only through explicit
   exchange of signed material (QR, paste, file), never through a silent server-driven
   path. Note the asymmetry: a malicious *server* cannot fabricate a credential for an
   *existing* `keyId` without breaking ML-DSA (A3/T5) — its options are withholding
   (availability) or serving stale material (freshness, O6) — but no cryptographic
   mechanism can prevent a malicious *peer* from inventing a new identity.

**Implementation requirements implied by this model** (frontend and backend alike):
verify binding credentials and signatures before use; fail closed on any verification or
tag failure; never reveal decryption or verification outcomes to senders or servers
(timing, error messages, retry behavior); treat every received record as untrusted input;
render message content **only** as escaped plain text — never HTML, markdown, or
auto-linked URLs — without a security review (the hostile-content execution mitigation
depends on this invariant), and keep `dangerouslySetInnerHTML` out of content paths.

**Interim freshness limitation (until migration Phase 3).** The v10 key directory does not
yet exist: the API serves only v9 P-256 friendship keys (`{ x, y }`) and has no
`mlKemPublicKey` / `bindingCredential` / `kemChangedAt` fields. Until Phase 3 lands, O6's
refresh-on-send cannot run: locally stored recipient material is re-verified on load
(blocking *poisoning*) but has no freshness check (a superseded-but-valid credential
verifies forever). Offline sends are inherently stale; ADR 0026's 31-day local retention
of superseded keys is the interim mitigation.

## 4. Idealizations and assumptions

The theorems rest on nothing beyond standard, published assumptions. Nothing in this list
is protocol-specific; every item is a property FIPS 203/204 or the cited standard already
claims.

| ID  | Assumption | Source / note | Used by |
| --- | ---------- | ------------- | ------- |
| A1  | **ML-KEM-768 IND-CPA**: given the public key and an encapsulation ciphertext, the shared secret is computationally hidden from anyone without the secret key. Passive setting — no decapsulation oracle needed for T2–T4. | FIPS 203; LWE-based | T2, T4 |
| A2  | **Long-term key hiding**: an ML-KEM public key computationally hides the ML-KEM secret key; an ML-DSA public key computationally hides the ML-DSA secret key. | FIPS 203/204 hardness foundations (LWE / MLWE) | T3, T4 |
| A3  | **ML-DSA-65 SUF-CMA**: no efficient adversary forges a signature on a fresh message under a known public key. Hedged signing (fresh randomness per signature, FIPS 204 default) — no nonce failure surface. | FIPS 204 | T5 |
| A4  | **HKDF-SHA-256 as a random oracle.** Standard idealization of RFC 5869; the same class of idealization used by the Signal verification. | RFC 5869 | T2, T4 |
| A5  | **AES-256-GCM secure AEAD**: ciphertexts unforgeable without the key; tags detect any tampering. Requires distinct (key, IV) pairs — guaranteed by A6. | NIST SP 800-38D | T2, T4, §3.3 |
| A6  | **Ideal fresh randomness**: DEKs, HKDF salts, GCM IVs, and KEM encapsulation coins are drawn from an ideal random source; no reuse across messages. | CSPRNG modeled as ideal; implementation randomness is TCB (§5) | T2, T4, T5 |
| A7  | **SHA-256 second-preimage and collision resistance**: `keyId` thumbprints bind each identity uniquely to one public key — no distinct second public key hashes to an existing `keyId`; canonical encodings are unambiguous. | FIPS 180-4 | T5, §2.1 |

Correctness (T1) assumes no security property — only the functional correctness of the
primitives (ML-KEM decapsulation inverts encapsulation, HKDF/AES-GCM/ML-DSA are
deterministic and conform to their standards).

## 5. Explicitly out of scope

The artifact **must not** be read as claiming any of the following:

1. **Metadata privacy.** The server sees who talks to whom, message sizes, timing,
   recipient counts, and the full feed graph. (Migration plan §11.)
2. **Per-message forward secrecy.** A stored message remains decryptable by the holder of
   the recipient's long-term ML-KEM key. [ADR 0026]'s intentional rotation bounds exposure
   (one current key per identity; ≤ 30 days when rotating at least every 30 days) — that
   is a protocol feature, not formalized here. Ratchet-level FS for stored broadcasts is
   an information-theoretic non-goal.
3. **Retroactive protection.** Ciphertext already harvested is unprotected forever. (The
   app has no production ciphertext; migration plan §11.)
4. **Implementation trust.** The theorems are about the protocol model. The noble-post-
   quantum implementation (self-audited only, no constant-time claim — migration plan §5),
   WebCrypto, the CSPRNG, and the JS engine (PQ private keys are raw bytes in JS memory on
   every runtime — D5) are TCB items covered by conformance testing (§7 Phase 2), not by
   these proofs.
5. **Side channels and client compromise.** Memory capture, timing, and a compromised
   recipient reading its own messages are out of scope. A sender who holds its own private
   key can decrypt its own posts — by design (self-shard, RFC 0001 §8.3 analog).
6. **Machine-code level.** Unlike the Signal effort, nothing here connects the proofs to
   compiled code. The claim is protocol-level; the artifact says so plainly (§8).
7. **Server availability.** Withholding and deletion are undetectable availability damage
   by design (passive-server scope, §3.3).
8. **Person/identity authentication beyond key binding.** The theorems guarantee that
   binding credentials tie KEM keys to ML-DSA identities (T5); they never guarantee that
   an identity corresponds to the person a user means to trust. Social-graph integrity —
   who may become a recipient — rests on vouching (ADR 0022), invitation-only mode
   (ADR 0023), and user judgment at exchange (§3.4 item 4).

## 6. Theorems (FROZEN — v1.0, 2026-12-23; computational tier concrete-bound at v1.3, 2026-12-24; bound values instantiated at v1.4, 2026-12-24)

Notation: a *run* produces a server view **V** (all stored records) and adversary
observations **O**. Adversary knowledge is **K = O ∪ V ∪ {sk_u : u ∈ C} ∪ {public keys}**
for corruption set *C*; records the adversary itself created as a sender are in **K** via
**O ∪ V**. *R* is the target recipient set; **C ∩ R = ∅** throughout.
Symbolic statements use Dolev-Yao derivability (adversary knowledge is a term set closed
under the protocol's operations); computational statements (concrete-bound refinement, v1.3)
bind adversary advantage by **explicit concrete bounds** via game-hop reductions over the
idealized primitives, stated relative to the `CompBounds` structure — seven `Rat` bounds, one
per assumption A1–A7 (`kemIndCpa`, `keyHiding`, `dsaSufCma`, `hkdfRo`, `aeadForge`,
`freshRandom`, `hashSecondPre`). A concrete bound that is negligible in the security parameter
refines — and implies — the asymptotic "negligible advantage" form of the v1.0 computational
statements; the numeric values for the v10 parameter set were fixed at **v1.4** (owner-directed
2026-12-24, reopening deferred decision D1) as the `v10Bounds` instantiation — see §6.7.

### T1 — Correctness (functional)

**Status:** frozen (v1.0). **Assumptions:** none (primitive functional correctness only).

For every honest encrypt → store → fetch → decrypt run, the recipient in *R* recovers the
exact plaintext the sender encrypted; signature verification succeeds; version/wrap checks
accept v10 records and reject others. Wrong-key, tampered-shard, and tampered-signature
cases fail closed (GCM tag failure / ML-DSA verification failure), never yielding wrong
plaintext.

*Role in the effort:* pipeline smoke test — the first theorem proven, exercising the model,
the toolchain, and the review gates before security work (§7).

### T2 — Server confidentiality (Byzantine senders)

**Status:** frozen (v1.0); computational tier concrete-bound at v1.3. **Assumptions:** A1, A4, A5, A6.

*Informal:* for every protocol run in which **any party — including the sender of the
protected message — may be controlled by the adversary**, and for every message *m*
created by an honest sender with recipient set *R*: an adversary holding everything the
server stores — all cores, all shards, all credentials, all metadata — plus the private
keys of any users outside *R*, plus everything the adversary itself contributed as a
sender, cannot learn whether *m*'s body is *m₀* or *m₁*.

(A message the adversary created itself is known to it by construction; the theorem
protects honest-sender material. This is why sender honesty is not — and cannot be —
part of the assumption.)

*Formal (symbolic):* for every run — including runs with adversarial sender behavior —
and every body plaintext *m* in the Dolev-Yao message algebra created by an honest sender
with recipient set *R*, if *C ∩ R = ∅* then *m* is not derivable from **K**.

*Formal (computational, concrete bound — v1.3):* for every adversary **A** — playing any
combination of sender, server, and corrupted users — and every pair *m₀*, *m₁*, the
distinguishing advantage of **A(V, {sk_u}_{u∈C}, adversarial contributions)** between the
real protocol game and the ideal message-hidden game obeys

```
distAdv ≤ B.kemIndCpa + B.hkdfRo + B.aeadForge + B.freshRandom
```

via the four-hop chain `g0 ─A1 IND-CPA→ g1 ─A4 HKDF-RO→ g2 ─A5 AEAD→ g3 ─A6 fresh
randomness→ g4`, each hop a triangle-inequality step telescoped by monotonicity of addition.
Lean: `t2_computational` (`verification/`). The bound is negligible in the security parameter,
refining — and implying — the v1.0 "negligible, reducible to A1/A4/A5" claim. At v1.4 the values
are instantiated (`v10Bounds`): `distAdv ≤ 2⁻¹⁹² + 2⁻¹²⁸ + 2⁻¹²⁸ + 2⁻¹²⁸ ≤ 2⁻¹²⁶` (§6.7;
`t2_computational_v10_endtoend`).

*Scope:* stated for the message envelope (owner decision O3: shares v2 and comments v2 are
out of the initial proof scope; the reductions are kept as future work in §6.6).

### T3 — Key safety

**Status:** frozen (v1.0); computational refinement deferred at v1.3. **Assumptions:** A2 (and A3 for the signature side).

*Informal:* from any amount of stored material — public keys, binding credentials,
encapsulation ciphertexts, wrapped DEKs, signatures, metadata — **including material
crafted by an adversarial sender** (arbitrary KEM ciphertexts, malformed or
forged-looking records), no efficient adversary can compute any user's ML-KEM or ML-DSA
private key.

*Formal:* for every polynomial-size set **S** of public/stored records — honestly
generated or adversarially crafted — and every PPT adversary **A**, the probability that
**A(S)** outputs *sk_u* for any user *u* is negligible, reducible to A2 (key hiding) and
A3. A1/A2 are used in their full adversarial-query form: they hold against arbitrary,
adaptively chosen inputs.

*Computational tier (v1.3 — deferred):* T3's computational content is a single-step embedding
into A2 — the stored material contains the recipient's public key, so recovering a private key
from the store is no easier than recovering it from the public key — and its concrete bound is
`B.keyHiding` verbatim. There is no game-hop composition to verify, so no separate concrete-bound
theorem is warranted; the proven content is the symbolic core (`sk_u` not derivable from the
view, `verification/`). T3's asymptotic "negligible" form is retained as-is.

*Note:* T3 is a statement about *what is in the store*; how the store grows over many
messages, with adaptive corruption and adversarial selection, without weakening the bound
is T4's job.

### T4 — Batch, aggregation, and adaptive corruption

**Status:** frozen (v1.0); computational tier concrete-bound at v1.3. **Assumptions:** A1, A2, A4, A5, A6.

*Plain English:* T2 says one sealed envelope is safe; T3 says one key is safe. T4 says the
whole warehouse is safe: even if the adversary fills it with polynomially many messages,
buys any user's keys at any moment during the process, and picks which records to expose —
safety does not erode with volume, timing, or selection. This is the theorem that licenses
the headline property: *"the server holds many messages, and that does not help decrypt
them or find private keys."* Without T4, the artifact would prove the envelope, not the
warehouse.

*Formal:* T2 and T3 hold jointly for **polynomially many** messages, shares, and comments,
with the corruption set *C* chosen **adaptively** during the run (corrupted keys enter
**K** at the moment of corruption), and the adversary free to choose which records to
reveal, withhold, or deliver to whom. **Computational (concrete bound — v1.3):** if each of
the *q* adaptive sub-experiments compromises the run with probability at most *ε*
(instantiated from A1/A2/A4/A5/A6), then the probability that *any* query compromises the run
is at most *q · ε* (linear in *q*), via the list union bound `Pr[any] ≤ Σᵢ Pr[queryᵢ] ≤ Σᵢ ε`.
Safety does not erode super-linearly with volume, timing, or selection. Lean:
`t4_computational` (`verification/`). The bound is uniformly negligible across polynomially
many adaptive queries, matching the v1.0 claim. At v1.4 the per-query value is instantiated
(`v10QueryBound ≤ 2⁻¹²⁶`): `Pr[any] ≤ q · 2⁻¹²⁶` (§6.7; `t4_computational_v10_endtoend`).

*Concretely, T4 rules out:*

1. **Sample accumulation** — collecting many KEM ciphertexts to the same recipient key
   (across messages, shares, comments) and combining them into a key-recovery or
   plaintext attack. (A1/A2 hold against any polynomial number of queries; T4 makes the
   "any number, adaptively chosen" quantification explicit.)
2. **Mid-run corruption** — corrupting user *U* after observing part of the store, then
   attacking messages to other users with *U*'s keys plus the store. (Corruption timing
   is adversarial; T2/T3 hold at every point of the run.)
3. **Selective reveal / hypothesis testing** — exposing a chosen subset of records (e.g.,
   every shard for a given keyId except the target's) to test whether some plaintext is
   recoverable. (Reveal choices do not change negligibility.)
4. **Volume scaling** — any polynomial growth in stored messages leaves the advantage
   negligible; the bound is in the security parameter, not the message count.

*Model note:* in the symbolic tier T4 is largely monotonicity and adaptivity bookkeeping
(derivability grows with **K**; the question is whether it ever reaches *m* — T2 says no,
for any **K** arising from any polynomial run). In the computational tier it is a real
statement: uniform negligibility across polynomially many adaptive queries — concretized at
v1.3 as `Pr[any] ≤ q · ε` (the union bound over adaptive queries), the standard game-hopping
composition material.

### T5 — Authenticity and identity-binding integrity (adopted — owner decision, O1)

**Status:** frozen (v1.0, adopted via O1); computational tier concrete-bound at v1.3. **Assumptions:** A3, A6, A7.

No adversary holding **K** can produce a valid ML-DSA signature over any canonical
signable body — message core, share core, comment, binding credential, or API auth proof —
for a `keyId` it does not hold the private key for. **Computational (concrete bound — v1.3):**
the probability of directory poisoning (binding an attacker-controlled KEM key to a victim
`keyId`) is at most

```
Pr[poison] ≤ B.dsaSufCma + B.hashSecondPre
```

since poisoning succeeds only via signature forgery (bounded by A3 SUF-CMA) or thumbprint
collision (bounded by A7), and `poison ⊆ forged ∨ collided`; the union bound adds the two.
(A6 fresh randomness underlies the signature side.) Lean: `t5_computational` (`verification/`).
The bound is negligible, matching the v1.0 "except with negligible probability" claim. At v1.4
the values are instantiated (`v10Bounds`): `Pr[poison] ≤ 2⁻¹⁹² + 2⁻²⁵⁶ ≤ 2⁻¹⁹¹` (§6.7;
`t5_computational_v10_endtoend`).

**KeyId-forgery protection (the headline instance, owner priority):** combined with A7,
T5 means no attacker can poison the directory mapping `keyId` → (ML-DSA public key,
ML-KEM public key) for a `keyId` it does not own, by either route:

1. **Signature forgery** (T5/A3): creating a binding credential `{ keyId,
   mlKemPublicKey }` that verifies under the victim's ML-DSA key — binding an
   attacker-controlled KEM key to the victim's address. Left open, this would hand the
   attacker the plaintext of every message senders encapsulate "to the victim,"
   dismantling T2's directory-layer precondition.
2. **Thumbprint collision** (A7): finding a distinct public key that hashes to an
   existing `keyId`.

*Scope note:* T5 says nothing about key manifests — they carry no signature by design
(v10 decision; unsigned shards). Their integrity is handled by the §3.3 mechanism
(implicit AEAD-tag verification at unwrap time), not by signatures; T5 therefore neither
requires nor implies signed shards. T5 covers exactly the five signed body types above.

*Role:* under the Byzantine-sender model (§3.4) T5 is the impersonation barrier: it is
what stops an attacker from posting, sharing, or commenting as another user, and from the
keyId-forgery routes above. It also underwrites §3.4's "cannot impersonate" claim.

### 6.6 Deferred scope: shares and comments (O3 — deferred by owner, 2026-12-21)

The initial proof scope is the **message envelope only**. The share/comment corollaries
below are kept as future work; when adopted, they extend T2–T5 to the share v2 and
comment v2 artifacts:

- **Share corollary.** Each share shard is an independent fresh encapsulation of the parent
  DEK; T2/T3 apply per-shard, and T4 extends to polynomially many share batches.
- **Comment corollary.** `commentKey` is derived from the parent DEK by HKDF (A4); comment
  confidentiality reduces to the parent envelope's T2. A comment leaks nothing beyond what
  the parent recipient set already knows.

### 6.7 Bound-value instantiation for the v10 parameter set (v1.4 — owner-directed 2026-12-24)

Decision **D1** of the concrete-bound restatement (deferred at v1.3) was reopened by the owner
on 2026-12-24: instantiate the `CompBounds` values for the v10 parameter set — ML-KEM-768 /
ML-DSA-65 / HKDF-SHA-256 / AES-256-GCM (128-bit tag) / SHA-256 — from the FIPS 203/204
security levels and published bounds. This fixes the seven numeric values of the §6
computational statements; it changes no statement, assumption, or proof — the parametric
theorems are stated relative to `CompBounds` and now have a canonical instantiation,
`v10Bounds` (`verification/EncryptV10/Model/V10Bounds.lean`).

**Convention.** Each field is set to the security-strength bound **2⁻λ** of its primitive —
2⁻λ is the conventional advantage form of a λ-bit-security label. Where a primitive carries
several published strength labels, the instantiation takes the conservative (weaker) one; the
two idealizations (A4 random oracle, A6 fresh randomness) are bounded at the symmetric
128-bit floor. Caveats below.

| Field | Assumption | Primitive / property | Value | Basis |
| ----- | ---------- | -------------------- | ----- | ----- |
| `kemIndCpa` | A1 | ML-KEM-768 IND-CPA | 2⁻¹⁹² | FIPS 203: ML-KEM-768 = **security category 3**; category 3 ≡ AES-192 key-search equivalence (~2¹⁹² classical operations; NIST IR 8547 strength table: 192 bits) |
| `keyHiding` | A2 | ML-KEM / ML-DSA long-term key hiding | 2⁻¹⁹² | Category-3 hardness foundation of FIPS 203/204 (MLWE for ML-KEM-768; MLWE + Module-SIS for ML-DSA-65) |
| `dsaSufCma` | A3 | ML-DSA-65 SUF-CMA | 2⁻¹⁹² | FIPS 204: ML-DSA-65 = **security category 3** |
| `hkdfRo` | A4 | HKDF-SHA-256 as a random oracle | 2⁻¹²⁸ | Conservative: HKDF security reduces to the underlying hash (RFC 5869); SHA-256's published strengths (SP 800-107r1) are 128 bits (collision) and ~256 bits (preimage / second preimage, short messages) — the weaker is taken |
| `aeadForge` | A5 | AES-256-GCM AEAD | 2⁻¹²⁸ | The **128-bit tag** governs the AEAD bound (expected forgeries ≈ (ℓ+1)·2⁻ᵗ·q, t = tag bits; NIST GCM forgery analysis); despite the 256-bit key, AES-GCM's strength label is tag-limited (SP 800-38D) |
| `freshRandom` | A6 | Ideal fresh randomness | 2⁻¹²⁸ | Idealization — no DEK/salt/IV/coin reuse by construction; the residual (CSPRNG-output indistinguishability) is conservatively bounded at the symmetric floor |
| `hashSecondPre` | A7 | SHA-256 second preimage (`keyId` binding) | 2⁻²⁵⁶ | SP 800-107r1: second-preimage strength ≈ L = 256 bits for messages of practical size; the `keyId` binding is a second-preimage problem (the victim thumbprint is the target). (Collision resistance — 128 bits — is a different property and is not the one A7 uses.) |

**End-to-end (weakest link; machine-checked).** Composing the instantiated sums
(`v10_t2_sum_le`, `v10_query_bound_le`, `v10_t5_sum_le`, kernel-checked by `decide`):

- **T2:** `distAdv ≤ 2⁻¹⁹² + 2⁻¹²⁸ + 2⁻¹²⁸ + 2⁻¹²⁸ ≤ 2⁻¹²⁶` — the four-hop chain is limited
  by the 128-bit symmetric floor, not the 192-bit PQ terms.
- **T4:** per-query `ε ≤ 2·2⁻¹⁹² + 3·2⁻¹²⁸ ≤ 2⁻¹²⁶`, hence `Pr[any] ≤ q · 2⁻¹²⁶`.
- **T5:** `Pr[poison] ≤ 2⁻¹⁹² + 2⁻²⁵⁶ ≤ 2⁻¹⁹¹` — limited by ML-DSA-65 (category 3).

Lean: `t2`/`t4`/`t5_computational_v10` + `..._endtoend`
(`verification/EncryptV10/Theorems/V10Instantiation.lean`). T3's computational deferral (v1.3)
is unchanged; `keyHiding` is instantiated for completeness.

**Caveats (recorded so the artifact does not overclaim).**

1. **Strength-form convention.** 2⁻λ records the standard's own strength label. A concrete
   advantage bound for an adversary expending work *W* scales as ≲ *W*·2⁻λ (search-type
   problems); the bare 2⁻λ is the per-attempt / strength-level instantiation, and the model's
   finite-sample-space (bounded random-tape) adversary semantics is the setting in which the
   hypothesis bounds are asserted.
2. **GCM data-volume factor.** The sourced forgery formula carries a factor (ℓ+1)·q (blocks ×
   invocations); the 2⁻¹²⁸ term is the strength-level bound, and a full concrete analysis
   would multiply it by the adversary's data volume.
3. **Idealizations.** A4 and A6 are idealizations, not derived bounds; their values are
   conservative floors, flagged as such.
4. **Conservatism is one-directional.** Every choice above weakens the bound (larger value)
   where published strengths disagree or an idealization is involved; no choice tightens the
   claim beyond what a standard states.

## 7. Verification plan

| Phase | Work | Who | Output / gate |
| ----- | ---- | --- | ------------- |
| **0. Security case** | This document | Owner owns §3–§6; agents draft | **Owner review → freeze §6 statements** |
| **1. Lean model + proofs** | Symbolic model of v10 (keys, encapsulation, HKDF, AES-GCM, ML-DSA as idealized primitives); T1 first, then T2–T5 | Agents draft proofs; Lean kernel checks | Theorems proven, zero `sorry`; **proofs checked against the frozen statement copy** (statement-freeze gate) |
| **1b. Symbolic attack search (Tamarin)** | Independent Dolev-Yao model of the v10 envelope (multiset rewriting), written against the same frozen §6 statements; queries mirroring T2 (secrecy), T3 (key safety), T5 (authenticity / keyId binding); active-adversary attack search with trace output | Agents draft model; Tamarin checks | **Zero attacks** against the T2/T3/T5 queries within the modeled scope; any attack trace found is triaged — protocol bug → new owner review cycle; model bug → fix model, re-run. Cross-validates the Lean model (notes below) |
| **2. Conformance** | FIPS 203/204 known-answer tests against the noble backend in CI; migration-plan §9 negative cases (wrong key, tampered shard, fail-closed); RFC §11 interop vectors; rendering-invariant regression (script-injection payloads render as literal text; no HTML/URL sinks in content paths) | Agents + CI | Implementation matches the standard the theorems assume, and the §3.4 rendering invariant holds |
| **3. Artifact packaging** | Theorem table, this document as published security case, README claim (§8), CI re-running `lake build` and the Tamarin model check | Agents draft; owner approves wording | Pointable artifact |

**Two layers: proof vs. attack search (owner direction, 2026-12-23).** Phase 1 (Lean) is the
*proof* layer — machine-checked theorems under explicit hypotheses (A1–A7); it is the assurance
artifact. A failed Lean proof is an ambiguous signal (wrong statement, incomplete search, or a
genuinely false property) and does not by itself locate a bug. Phase 1b (Tamarin) is the
*attack-search* layer — an independent symbolic model in which the adversary is maximal
(Dolev-Yao: read, withhold, reorder, replicate, modify; corrupt any sender; choose delivery),
and the frozen properties are stated as trace/equivalence lemmas. A logical protocol bug makes a
lemma false, and Tamarin returns a concrete attack trace — the bug-finding mechanism the proof
layer alone does not provide. The two models are written independently against the same frozen
statements: agreement raises confidence in both; divergence localizes a modeling error.

**Tool choice — Tamarin (recommended; ProVerif as optional cross-check).** Tamarin is GPL-3.0,
actively maintained, and built for both verification *and falsification*: when a property is
violated it returns attack traces / attack graphs, and it supports interactive search and
auxiliary lemmas for complex protocols. Precedents for this project's shape: Apple iMessage
PQ3 (a post-quantum ratchet protocol) and TLS 1.3 / SPDM 1.2, where Tamarin found a
cross-protocol authentication attack registered as a CVE. ProVerif (GPL-2.0+, Inria) is a
strong alternative — fully automatic, proven sound, with its own Signal-analysis lineage — and
is kept as an optional independent cross-check; the plan does not require it. Modeling notes
for the Tamarin layer: PQ primitives are idealized to mirror A1–A7 (ML-DSA as an unforgeable
signature; ML-KEM encapsulation as a function yielding (ciphertext, secret) with decapsulation
gated on the secret key; HKDF/AES-GCM as perfect AEAD / random oracle; SHA-256 thumbprints as
collision-resistant); directory binding is modeled per §2.1 with the §3.4/O6 staleness
limitation; scope is the message envelope only (O3) under the passive-server + Byzantine-sender
threat model (§3.3–§3.4). Model location: `verification/tamarin/`.

**Review gates (owner):** (a) frozen theorem statements at end of Phase 0; (b) final claim
wording at Phase 3. Proof mechanics are Lean's kernel's job, not the reviewer's — the
reviewer's job is statement correctness and claim honesty.

**Toolchain:** Lean 4. Symbolic tier first (the tier that matches the assumption list);
a computational (game-based reduction) tier is an optional stretch goal, as in the Signal
effort. **Risk note:** for a protocol this size, agent-assisted proving is plausible —
that is what AlphaProof Code demonstrated — but the timeline is not promised until T1
exercises the pipeline. The spec-iteration phase is the owner's by design.

## 8. Artifact packaging and claim wording

Draft README claim (final wording approved by owner at Phase 3):

> The Encrypt v10 messaging protocol is formally specified, and its core security
> properties — for the message envelope: server-side ciphertext confidentiality,
> long-term key safety, and batch safety under arbitrary stored material; for the identity
> layer: identity-binding integrity (no forged signatures, no keyId poisoning) — are
> **machine-checked in the Lean 4 theorem prover as deductions from standard cryptographic
> assumptions** (FIPS 203/204, HKDF random oracle, AES-GCM AEAD), over an idealized model of
> the v10 envelope. The computational tier bounds adversary advantage by **explicit concrete
> bounds** via game-hop reductions, instantiated for the v10 parameter set from the FIPS
> 203/204 security levels (§6.7); proofs are kernel-checked (zero `sorry`) — the computational
> tier rests only on Lean's standard kernel axioms (`propext`, `Classical.choice`, `Quot.sound`),
> the symbolic tier is fully axiom-free. The cryptographic assumptions are those of the underlying
> standards and are not themselves proven here.
> The theorems, assumptions, and scope are published in
> `docs/verification/0001-security-case-v10.md`; proofs are re-checked in CI.
> **Scope:** protocol level, message envelope + identity layer. Not machine-code level.
> No metadata privacy. No per-message forward secrecy.

Theorem table (template, filled at Phase 1):

| ID | Property | Assumptions | Status |
| -- | -------- | ----------- | ------ |
| T1 | Correctness | — | **proven** — `verification/` (6 theorems, zero `sorry`, kernel-checked) |
| T2 | Server confidentiality | A1, A4, A5, A6 | **proven (symbolic + computational)** — Dolev-Yao key-chain inversion (axiom-free) + concrete 4-hop bound `distAdv ≤ B.kemIndCpa + B.hkdfRo + B.aeadForge + B.freshRandom` (`t2_computational`, `verification/`, zero `sorry`); v1.4: values instantiated — end-to-end `≤ 2⁻¹²⁶` (§6.7) |
| T3 | Key safety | A2, A3 | **symbolic core proven** — ML-KEM/ML-DSA key hiding, `verification/` (zero `sorry`, no axiom dependence); computational refinement deferred at v1.3 (single-step embedding into A2, §6) |
| T4 | Batch / adaptive corruption | A1, A2, A4, A5, A6 | **proven (symbolic core + computational)** — monotonicity of derivability in the view + concrete uniform bound `Pr[any] ≤ q · ε` (`t4_computational`, `verification/`, zero `sorry`); v1.4: `ε ≤ 2⁻¹²⁶` ⇒ `Pr[any] ≤ q · 2⁻¹²⁶` (§6.7) |
| T5 | Authenticity & identity-binding integrity (keyId-forgery protection) | A3, A6, A7 | **proven (symbolic core + computational)** — signature unforgeability / replay-only + concrete bound `Pr[poison] ≤ B.dsaSufCma + B.hashSecondPre` (`t5_computational`, `verification/`, zero `sorry`); v1.4: `≤ 2⁻¹⁹¹` (§6.7); keyId-binding symbolic layer future work |

## 9. Open items (owner decisions)

| ID | Item | Recommendation |
| -- | ---- | -------------- |
| **O1 (resolved)** | T5 (authenticity) in or out? | **In — owner decision 2026-12-21.** KeyId-forgery protection adopted as theorem T5: signature forgery closed by A3 (ML-DSA SUF-CMA), thumbprint collision closed by A7 (SHA-256 second-preimage resistance). |
| **O2 (resolved)** | T2 adversary: full-read view + delivery control, or strictly read-only? | **Full read + delivery control — owner decision 2026-12-23 (option "a").** The confidentiality theorems are stated over the full server view, which subsumes delivery choices at no proof cost; the adversary may withhold, reorder, and replicate records in transit (availability effects scoped out per §3.3/§5). |
| **O3 (resolved)** | Shares/comments: envelope-only theorems, or explicit corollaries (§6.6)? | **Envelope only for now — owner decision 2026-12-21.** Share/comment corollaries deferred to future work (§6.6). |
| **O4 (resolved)** | Re-freeze statements when RFC 0002 (normative v10) lands. | **Confirmed by owner 2026-12-21.** This draft is against migration plan §6 + current code; re-freeze is mandatory. |
| **O5 (accepted)** | D1 (ML-KEM-768/ML-DSA-65 vs 1024/87) is still open. | **Accepted — owner action:** parameterization note (theorems hold for any wrap-registry parameters; shape preserved under a D1 change) to be stated in RFC 0002. |
| **O6 (resolved — direction set 2026-12-23)** | **Key freshness:** should clients detect and refresh stale recipient material (superseded KEM credentials, ADR 0026)? | **Option 2 (refresh-on-send), via the composer's existing friendship fetch.** The create-message modal already force-refreshes friendships (`useCreateMessageRecipientsLoading` → `ensureFriendshipsLoaded({ force: true })`, cache-bypassing); once migration Phase 3 adds the current KEM binding + `kemChangedAt` to that endpoint, the same fetch becomes the freshness check — no new plumbing. **Implementation pending Phase 3:** the API currently serves only v9 P-256 keys; v10 encrypt keys come from the local store via explicit exchange. Interim limitation recorded in §3.4. |
| **O7 (owner decision 2026-12-24)** | T5 keyId-binding symbolic layer — a thumbprint/validity relation (A6/A7) extending the T5 symbolic core, per §8. | **Greenlit but deprioritized — do NOT implement for now** (owner decision 2026-12-24). The computational tier already carries the T5 concrete bound (§6, v1.4); the symbolic binding layer stays future work. |

## 10. References

### Internal

- [RFC 0001: Message Encryption Protocol](../rfc/0001-message-encryption-protocol.md) — v9 baseline; canonical signing rule §10.2.5; registry §9
- [ADR 0024: Post-quantum-only protocol](../adr/0024-post-quantum-only-protocol.md)
- [ADR 0025: Single multi-key private key file](../adr/0025-single-multi-key-private-key-file.md)
- [ADR 0026: Intentional KEM key rotation](../adr/0026-intentional-kem-key-rotation.md) — bounded forward secrecy
- [Post-Quantum Migration Plan](../migration/post-quantum-migration-plan.md) — §3 threat model, §6 protocol design, §11 out of scope
- Implementation: `packages/core/src/crypto/` (`manifestEncrypt.ts`, `manifestDecrypt.ts`, `manifestShare.ts`, `commentCrypto.ts`, `pq/`)

### External

- FIPS 203 — ML-KEM (2024); FIPS 204 — ML-DSA (2024); FIPS 205 — SLH-DSA (2024)
- RFC 5869 — HKDF; NIST SP 800-38D — AES-GCM; FIPS 180-4 — SHA-256
- NIST IR 8547 — Transition to Post-Quantum Cryptography Standards (security-category /
  strength table: ML-KEM-768 and ML-DSA-65 = category 3, 192 bits)
- NIST SP 800-107r1 — Recommendation for Applications Using Approved Hash Algorithms
  (SHA-256 strengths: collision resistance 128 bits; second preimage ≈ 256 bits, short messages)
- NIST block-cipher-techniques comments — multiple-forgery analysis of GCM
  (expected forgeries ≈ (ℓ+1)·2⁻ᵗ·q, t = tag bits)
- Dolev & Yao, "The Security of Public Key Protocols" (1983) — symbolic model
- Chaudhuri et al., *AlphaProof Code: Verifying Signal's Security at the Machine-Code Level*, arXiv:2612.26424 — methodology lineage (statement-freeze discipline, assumption lists, symbolic + computational tiers)
- Signal Shot — Beneficial AI Foundation / Lean FRO, https://github.com/Beneficial-AI-Foundation/signal-shot
- noble-post-quantum — https://github.com/paulmillr/noble-post-quantum

## Changelog

| Version | Date | Change |
| ------- | ---- | ------ |
| 0.1 | 2026-12-21 | Initial draft for owner review. Threat model, assumptions A1–A7, theorems T1–T5 (T5 optional), scope boundaries, verification plan. Statements not frozen. |
| 0.2 | 2026-12-21 | Byzantine-sender model (owner review): §3.1/§3.2 adversary may control any sending party; new §3.4 malicious-sender remark; T2/T3 restated for adversarial senders and crafted material; T4 clarified as the aggregation/adaptive-corruption theorem; O1 recommendation updated. |
| 0.3 | 2026-12-21 | Hostile-content mitigation recorded (§3.4): code-execution vector mitigated by the escaped-plain-text rendering invariant (verified in codebase); deception vector remains product-level; invariant added to implementation requirements and Phase 2 conformance checks. |
| 0.4 | 2026-12-21 | T5 scope note (owner question): key manifests are unsigned by design; T5 covers only the five signed body types; shard integrity via the §3.3 implicit AEAD-tag mechanism; T5 role restated for the Byzantine model (credential-forgery chain). |
| 0.5 | 2026-12-21 | O1 resolved (owner): T5 adopted as "Authenticity and identity-binding integrity," with explicit keyId-forgery protection (signature forgery via A3 + thumbprint collision via A7); A7 tightened to second-preimage resistance; §8 claim wording includes identity-binding integrity; O2–O5 remain open. |
| 0.6 | 2026-12-21 | O3 resolved (owner): initial proof scope is the message envelope only; share/comment corollaries deferred (§6.6). O4 confirmed (re-freeze when RFC 0002 lands). O5 accepted (parameterization note in RFC 0002, owner action). §8 claim wording scoped to envelope + identity layer. O2 (adversary delivery control) explained to owner; recommendation (a) pending confirmation. |
| 0.7 | 2026-12-23 | O2 resolved (owner): option (a) — full read + delivery control, as drafted (§3.2 unchanged). All five open items closed; §6 ready for formal freeze pending owner confirmation. |
| 0.8 | 2026-12-23 | Owner review (malicious-server/fake-friendship question): §2.1 clarifies credential verification authenticates key binding, not personhood (re-verified on every load, fail-closed); §3.4 item 4 added (fabricated-friendship attack — crypto verifies self-consistency, social graph defends); §5 item 8 added (person authentication out of scope); new open item O6 (key freshness / superseded KEM credentials, ADR 0026) — to settle before freeze. Freeze remains pending. |
| 0.9 | 2026-12-23 | O6 resolved (owner direction): option 2 — refresh-on-send via the composer's existing modal-open friendship force-refresh (`useCreateMessageRecipientsLoading`), pending migration Phase 3 (API currently serves v9 P-256 keys only; no v10 directory fields). Interim staleness limitation recorded in §3.4. Freeze remains pending owner confirmation. |
| 1.0 | 2026-12-23 | **FROZEN.** Owner approved §6 statements (T1–T5) and assumptions (A1–A7); amendment policy per §1. Phase 1 (Lean model, T1 first) unlocked. |
| 1.1 | 2026-12-23 | Owner direction: §7 amended — added Phase 1b, an independent symbolic attack-search layer (Tamarin recommended; ProVerif kept as optional cross-check) alongside the Lean proofs; two-layer structure (proof vs. attack search), tool-choice rationale, and modeling notes recorded; Phase 3 CI gate extended to the Tamarin model check; §8 theorem table updated (T1 proven). §6 statements and §4 assumptions unchanged (frozen v1.0). |
| 1.2 | 2026-12-24 | §8 theorem table updated to reflect Phase 1 progress: T2 proven at the symbolic tier (Dolev-Yao key-chain inversion); T3/T4/T5 proven at their symbolic cores (key hiding, monotonicity in the view, signature unforgeability) — all zero `sorry`, no axiom dependence. Computational reductions (game-hops to A2/A3/A7) and T5 keyId binding remain pending. §6 statements and §4 assumptions unchanged (frozen v1.0). |
| 1.3 | 2026-12-24 | **Path B — computational tier concretized (owner-approved).** Per the owner-reviewed concrete-bound restatement proposal (the proposal draft has been retired; its decision record is folded into this entry): §6 computational clauses of T2/T4/T5 restated with **explicit concrete bounds** via game-hop reductions over the idealized primitives (relative to `CompBounds`) — T2 a 4-hop chain `distAdv ≤ B.kemIndCpa + B.hkdfRo + B.aeadForge + B.freshRandom`, T4 the uniform bound `Pr[any] ≤ q · ε`, T5 the union bound `Pr[poison] ≤ B.dsaSufCma + B.hashSecondPre`; §6 notation extended to define the concrete-bound convention. T3's computational refinement **deferred** (single-step embedding into A2). These **refine** the v1.0 "negligible" claims (a concrete negligible bound implies negligibility); symbolic statements, informal statements, and §4 assumptions unchanged. §8 theorem table updated; §8 claim wording adds the honest framing (machine-checked deduction from standard assumptions, which are not themselves proven here) and the axiom-footprint disclosure. Lean: `t2`/`t4`/`t5_computational` prove the approved bounds (`verification/`, zero `sorry`). **Owner decisions on the proposal (D1–D4, record folded from the retired draft):** *D1* — bound values carried as symbolic parameters pending a sourcing task (reopened by the owner 2026-12-24; resolved at v1.4, §6.7); *D2* — T3 computational restatement deferred (a single hop to A2 is thin standalone); *D3* — amend §6 in place (this entry) and update the §8 theorem table; *D4* — disclose the axiom footprint: the computational tier rests only on Lean's standard kernel axioms `[propext, Classical.choice, Quot.sound]` (owner-approved 2026-12-24), the symbolic tier is fully axiom-free, and the whole build has zero `sorryAx` (disclosed in the §8 claim wording and in `verification/README.md`). |
| 1.4 | 2026-12-24 | **Bound values instantiated (owner-directed; reopening deferred D1).** §6.7 added: the seven `CompBounds` values for the v10 parameter set (ML-KEM-768 / ML-DSA-65 / HKDF-SHA-256 / AES-256-GCM / SHA-256) are fixed from the FIPS 203/204 security levels and published bounds — 2⁻¹⁹² (A1/A2/A3, category 3), 2⁻¹²⁸ (A5 GCM tag-limited; conservative floor for the A4/A6 idealizations), 2⁻²⁵⁶ (A7, SHA-256 second preimage, SP 800-107r1). End-to-end weakest-link bounds, machine-checked (`decide`): T2 `distAdv ≤ 2⁻¹²⁶`, T4 `Pr[any] ≤ q · 2⁻¹²⁶`, T5 `Pr[poison] ≤ 2⁻¹⁹¹`. Lean: `v10Bounds` + `t2`/`t4`/`t5_computational_v10(_endtoend)` (`verification/`, approved axiom footprint, zero `sorry`). Theorem statements, assumptions, and the parametric computational theorems are unchanged — values only. §8 table + claim wording updated. |
| 1.5 | 2026-12-25 | §2.2 step 2 updated to match the implementation: the DEK-wrap KEK derivation now uses the **context-bound** `info` of ADR 0027 (`<wrap>\|manifest-v5\|sender=<keyId>\|recipient=<keyId>`) instead of the former global constant `info = "manifest-v4:key-wrap"`. ADR 0027 also records why HKDF is kept over the already-pseudorandom ML-KEM secret (domain separation / SP 800-56C binding, not uniformization). `info` is not wire material (recomputed from signed core + shard `keyId`), so no wire-format change; the idealized model in §5/§7 treats HKDF inputs abstractly (A4 random oracle), and **theorem statements (§6) and assumptions (§4) are unchanged** from frozen v1.0. O4 (re-freeze when RFC 0002 lands) still pending. |
