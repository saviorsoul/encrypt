# Encrypt v10 — Formal Verification

Machine-checked model and proofs for the Encrypt protocol v10, developed against the
security case [`docs/verification/0001-security-case-v10.md`](../docs/verification/0001-security-case-v10.md)
(v1.5; §6 theorem statements + §4 assumptions **frozen v1.0**, 2026-12-23; §6 computational tier
concrete-bound at **v1.3**, owner-approved 2026-12-24; bound values instantiated at **v1.4**,
owner-directed 2026-12-24; §2.2 derivation description updated at **v1.5** for ADR 0027
(statements + assumptions unchanged); §7/§8 amended). The
theorem statements in `docs/verification/0001-security-case-v10.md` §6
are the authoritative statements; the Lean theorems below are checked against that text.
Any amendment to §6 requires a new owner review cycle and a corresponding re-statement here.

## Status

| Tier | Theorems | State |
|------|----------|-------|
| Phase 1 — functional correctness | T1 (`T1Correctness.lean`) | **Proven** — 6 theorems, zero `sorry`, kernel-checked (`#print axioms` reports no axiom dependence beyond the documented `IdealCrypto` hypotheses) |
| Phase 1 — security tier, symbolic | T2 (`T2Symbolic.lean`) | **Proven** — server-side confidentiality via a five-step Dolev-Yao key-chain inversion; zero `sorry`; `#print axioms` reports **no axiom dependence** |
| Phase 1 — security tier, symbolic | T3 (`T3Symbolic.lean`) | **Proven (core)** — ML-KEM & ML-DSA secret keys not derivable from a view that neither holds nor seals them; 2 theorems, no axiom dependence |
| Phase 1 — security tier, symbolic | T4 (`T4Symbolic.lean`) | **Proven (core)** — monotonicity of derivability in the view + contrapositive (the adaptivity/volume bookkeeping behind T4); 2 theorems, no axiom dependence |
| Phase 1 — security tier, symbolic | T5 (`T5Symbolic.lean`) | **Proven (core)** — signature unforgeability / replay-only signatures (structural A3); 2 theorems, no axiom dependence. keyId-binding (A6/A7) remains |
| Phase 1 — security tier, computational | Framework (`Model/Computational.lean`) | **Proven** — concrete-probability framework (§C1–§C5): `Pr`, `distAdv` + triangle inequality, `CompBounds` (A1–A7 as concrete `Rat` bounds), union bound + list/sum helpers; `#print axioms` = `[propext, Classical.choice, Quot.sound]` (owner-approved 2026-12-24), no `sorryAx` |
| Phase 1 — security tier, computational | T2 (`T2Computational.lean`) | **Proven** — 4-hop game-chain reduction (A1 IND-CPA + A4 HKDF-RO + A5 AEAD + A6 fresh randomness) telescoped by the triangle inequality; approved footprint |
| Phase 1 — security tier, computational | T4 (`T4Computational.lean`) | **Proven** — uniform bound over an adaptive run: `Pr[any bad] ≤ q · ε` (linear in `q`) via the list union bound; approved footprint |
| Phase 1 — security tier, computational | T5 (`T5Computational.lean`) | **Proven** — directory-poisoning union bound (`poison ⊆ forged ∨ collided`) reducing to A3 SUF-CMA + A7 hash second-preimage; approved footprint |
| Phase 1 — security tier, computational | V10 instantiation (`Model/V10Bounds.lean`, `Theorems/V10Instantiation.lean`) | **Proven** — `v10Bounds` instantiates the seven `CompBounds` values for the v10 parameter set from FIPS 203/204 category 3 + published bounds (security case §6.7); end-to-end weakest-link bounds `distAdv ≤ 2⁻¹²⁶` (T2), `Pr[any] ≤ q · 2⁻¹²⁶` (T4), `Pr[poison] ≤ 2⁻¹⁹¹` (T5) kernel-checked by `decide`; approved footprint, zero `sorry` |
| Phase 1b — symbolic attack search | T2/T3/T5 queries (Tamarin) | Planned — independent Dolev-Yao model, attack-trace search (security case §7, v1.1) |

## Build

Requires [`elan`](https://github.com/leanprover/elan) (toolchain pinned in `lean-toolchain`:
`leanprover/lean4:v4.37.1`).

```sh
cd verification
lake build
```

To scratch-compile a single file without a full build (after `lake build` has produced the
library): `LEAN_PATH=.lake/build/lib/lean lean <file>`.

## Layout

```
EncryptV10/
  Model/
    Basic.lean        wire types: SignableBody, Core, Shard, validation constants
    Crypto.lean       IdealCrypto: idealized ML-KEM / ML-DSA / HKDF / AES-GCM primitives
                      + correctness axioms (functional) + idealization axioms (failure behaviour)
    Protocol.lean     encrypt / decrypt pipeline (single recipient)
    Symbolic.lean     Dolev-Yao layer for T2–T5: term algebra `STerm`, derivability judgment
                      `Derivable`, and the structural lemma `derivable_gcmCt_mem`
    Computational.lean Computational tier (§C1–§C5): concrete probability framework — `Pr`,
                      `distAdv` + triangle inequality, `CompBounds` (A1–A7 as concrete bounds),
                      union bound (`Pr_or_le`, `Pr_orList_le`) and sum helpers
    V10Bounds.lean     v10 instantiation: `invPow2`, `v10Bounds` (the seven `CompBounds` values,
                      security case §6.7), `v10QueryBound`, sanity + weakest-link arithmetic
  Theorems/
    T1Correctness.lean  T1 — functional correctness (frozen v1.0 statement)
    T2Symbolic.lean     T2 — server-side confidentiality (symbolic tier)
    T3Symbolic.lean     T3 — key safety: ML-KEM & ML-DSA secrets not derivable (symbolic core)
    T4Symbolic.lean     T4 — monotonicity of derivability in the view (symbolic core)
    T5Symbolic.lean     T5 — signature unforgeability / replay-only (symbolic core)
    T2Computational.lean T2 — 4-hop game-chain reduction (computational tier)
    T4Computational.lean T4 — uniform bound over adaptive queries (computational tier)
    T5Computational.lean T5 — directory-poisoning union bound (computational tier)
    V10Instantiation.lean T2/T4/T5 specialized to `v10Bounds` + end-to-end weakest-link numbers
```

## How the model maps to the security case

- **Wire types** (`Model/Basic.lean`) mirror RFC 0001 §10's envelope shape with v10 fields
  (`version = 10`, `wrap = "mlkem768-hkdf-aes"`). All wire material is modelled as abstract
  byte strings; equality is the model's notion of identity.
- **Primitives** (`Model/Crypto.lean`) are bundled as the hypothesis structure `IdealCrypto`
  (total, deterministic given their inputs; KEM encapsulation takes fresh randomness as an
  explicit argument — A6). Its fields fall in two groups:
  - *correctness* (`mlDsaSignCorrect`, `mlKemDecapsCorrect`, `aesGcmRoundTrip`) — functional
    behaviour only; T1's round-trip uses nothing else;
  - *idealization* (`aesGcmWrongKeyFails`, `aesGcmTamperedFails`, `mlKemWrongKeyWrongSecret`,
    `hkdfSeparates`, `mlDsaPerfectVerify`) — failure behaviour of the ideal primitives: the
    functional-tier stand-ins for A5 (AEAD integrity), A1 (KEM key-hiding) and A3 (signature
    unforgeability). The computational tiers T2–T5 will replace these with the full assumptions.
- **Pipeline** (`Model/Protocol.lean`) — `encrypt` produces the signed core + recipient shard;
  `decrypt` fails closed (`none`) on non-v10 version/wrap, foreign `keyId`, signature
  verification failure, or any KEM/AEAD layer failure.
- **T1 theorems** (`Theorems/T1Correctness.lean`):
  1. `t1_honest_roundtrip` — honest recipient recovers the exact plaintext (correctness axioms only);
  2. `t1_rejects_non_v10_core` — non-v10 version/wrap rejected;
  3. `t1_rejects_foreign_shard` — shard with mismatched `keyId` rejected;
  4. `t1_wrong_recipient_fails_closed` — wrong recipient key fails at the AEAD layer;
  5. `t1_tampered_shard_fails_closed` — tampered `encryptedDek` fails closed;
  6. `t1_tampered_signature_fails_closed` — tampered signature rejected by verification.

## Symbolic security tier (T2–T5)

T1 reasons about the `encrypt`/`decrypt` *functions*. The security theorems instead quantify
over what an adversary *cannot compute*, so they live on a separate symbolic (Dolev-Yao) tier
(`Model/Symbolic.lean`):

- **`STerm`** — a term algebra mirroring the v10 wire format and the idealized primitives
  (`gcmCt` sealed payloads, `hk` HKDF output, `dec` KEM decapsulation, `skKem`/`skDsa` a
  recipient's ML-KEM / ML-DSA secret keys, `sig` signatures, plus public data). Protected values
  are `plain`, the DEK/KEK/shared-secret positions, `skKem`/`skDsa`, and `sig`.
- **`Derivable K t`** — the Dolev-Yao judgment: with view `K : STerm → Prop`, the adversary can
  derive `t`. The only rules that can produce a *protected* value are `gcmOpen` / `hkOpen` /
  `decOpen`, each demanding the corresponding unlocking key to be derivable already — the symbolic
  counterpart of A1/A5. No rule manufactures a sealed payload, a secret key, or a plaintext.
- **`derivable_gcmCt_mem`** — a sealed GCM ciphertext becomes derivable only by being present in
  the view (a nested-ciphertext case is excluded by `hNoNest`). Proved axiom-free.

**T2 (`Theorems/T2Symbolic.lean`).** `t2_server_confidentiality_symbolic` shows the message
plaintext is not derivable. The proof is a chain of five inversions of `Derivable` that runs the
key hierarchy *backwards*:

```
plain m  ─gcmOpen/hUBody→  dek  ─gcmOpen/hUWrapped→  kek = hk secret salt
          ─hkOpen→  secret = dec (skKem skR) kemCt  ─decOpen→  skKem skR  ─input→  ⊥
```

Each inversion is discharged by case analysis on `Derivable`; the constructor-mismatch cases are
impossible, and the sealed-key cases are excluded by the structural hypotheses (`hUBody`,
`hUWrapped`, `hNoKeyCt`, `hNoNest`). These hypotheses are exactly the v10 envelope facts the real
wire satisfies (single-message scope): the body is sealed under the DEK, the DEK under the KEK,
the KEK is an HKDF of the KEM shared secret, and no sealed payload encrypts a key-chain value.
`#print axioms` reports **no axiom dependence** — the theorem is kernel-checked against nothing
but the stated hypotheses.

**T3 (`Theorems/T3Symbolic.lean`).** `t3_mlKem_key_hiding_symbolic` and `t3_mlDsa_key_hiding_symbolic`
show a user's ML-KEM / ML-DSA secret key is not derivable from any view that neither contains the
key nor seals it inside a GCM payload. This is the key-recovery barrier underlying T3: the stored
material (public keys, binding credentials, KEM ciphertexts, wrapped DEKs, signatures) never yields
a long-term private key, because no derivation rule manufactures one. The `input` case is excluded
by the "not in view" hypothesis; the `gcmOpen` case would require the sealed key to be present in
the view (`derivable_gcmCt_mem`), excluded by the "not sealed" hypothesis; `hkOpen`/`decOpen` cannot
conclude a secret-key term (constructor mismatch). Tier note: T3's frozen statement is computational
(negligible advantage, PPT adversary, reducible to A2/A3); this is the symbolic structural core —
the computational game-hopping reduction is the optional computational tier (§7).

**T4 (`Theorems/T4Symbolic.lean`).** `t4_derivability_monotone` proves the derivability judgment is
monotone in the adversary's view: if every term of `K` is also in `K'`, anything derivable from `K`
is derivable from `K'`. `t4_not_derivable_of_subset` is the contrapositive. This is the adaptivity /
volume bookkeeping behind T4: an adaptive run only ever *adds* to the view, so a non-derivability
proved for the final (largest) view — T2 for the plaintext, T3 for the secret keys — holds at every
earlier point of the run. Tier note: T4's frozen statement is computational (uniform negligibility
across polynomially many adaptive queries); the symbolic tier contributes the monotonicity
structure, the uniform-negligibility composition is the computational tier.

**T5 (`Theorems/T5Symbolic.lean`).** `t5_signature_unforgeability_core` shows a signature term not
in the view is not derivable — the Dolev-Yao expression of assumption A3: no derivation rule
manufactures a signature, so an adversary can only *replay* observed signatures, never synthesize or
forge one. `t5_sig_deriviable_only_if_in_view` is the positive/replay-only form. Tier note: this is
the structural signature-unforgeability core. The full T5 additionally needs (a) the computational
reduction to A3 (SUF-CMA) and (b) the keyId binding — `keyId` is the SHA-256 thumbprint of the
recipient's ML-DSA public key, so binding rests on A7 (collision resistance) plus a
validity/thumbprint relation the current term algebra does not model. That layer is the natural
next step — **deprioritized by owner decision 2026-12-24: do not implement for now** (security
case §9, O7); the core above is its foundation.

## Computational security tier (concrete bounds, Path B)

The symbolic tier proves *what an adversary cannot compute*. The computational tier (Path B, owner
decision 2026-12-24) replaces the asymptotic "negligible in λ" of the §6 statements with
**concrete security bounds via game-hop reductions over the idealized primitives of `IdealCrypto`**.
The computational results are stated relative to a `CompBounds` hypothesis structure — the concrete
counterparts of A1–A7, each hop's concrete bound supplied as a hypothesis (mirroring how the symbolic
tier is stated relative to `IdealCrypto`). The *proved content* is the game-hop / union-bound
arithmetic. **The concrete-bound restatement was owner-approved and frozen as v1.3** (2026-12-24; see
security case §6 + changelog) — the T2/T4/T5 bounds are now the authoritative §6 statements. **The
bound values were instantiated for the v10 parameter set at v1.4** (owner-directed 2026-12-24;
security case §6.7): `v10Bounds` (`Model/V10Bounds.lean`) fixes the seven numeric values from the
FIPS 203/204 security levels and published bounds, and `Theorems/V10Instantiation.lean` specializes
the three theorems with end-to-end weakest-link bounds — `distAdv ≤ 2⁻¹²⁶` (T2),
`Pr[any] ≤ q · 2⁻¹²⁶` (T4), `Pr[poison] ≤ 2⁻¹⁹¹` (T5) — kernel-checked by `decide`.

**Framework (`Model/Computational.lean`, §C1–§C5).** Adversaries are modeled concretely: a finite
sample space `ws` (the adversary's random tape), events `α → Bool`, and probability
`Pr p ws = countP p ws / ws.length` as a `Rat`. Core results:

- §C1–§C2 — `Pr`, `Pr_nonneg`, and a hand-built ordered-`Rat` toolkit (core `Rat` ships only a sparse
  order/group library): `abs_add_le`, `abs_sub_le`, hybrid-step subtraction cancellation;
- §C3 — `distAdv` (distinguishing advantage) and `distAdv_triangle` / `distAdv_triangle2` — the
  game-hop workhorse: a hybrid step is bounded by the triangle inequality, and repeated application
  telescopes a chain of games;
- §C4 — `CompBounds`: the concrete counterparts of A1–A7 (`kemIndCpa`, `keyHiding`, `dsaSufCma`,
  `hkdfRo`, `aeadForge`, `freshRandom`, `hashSecondPre`) as `Rat` upper bounds;
- §C5 — `Pr_mono` (monotonicity in the event), `Pr_or_le` (two-event union bound), `Pr_le_one`,
  `Pr_orList_le` (list union bound `Pr[any of a list] ≤ Σ Pr`), and `sum_map_le_map` /
  `sum_map_const` (pointwise bound → sum, and sum of a constant map = `length • ε`).

**Axiom footprint.** The computational tier rests on Lean's standard kernel axioms
`[propext, Classical.choice, Quot.sound]` (owner-approved 2026-12-24 — "use `Rat`, accept standard
axioms"); the symbolic tier remains fully axiom-free. `sorryAx` is never used (whole-build count = 0),
so soundness is unaffected.

**T2 (`Theorems/T2Computational.lean`).** `t2_computational` is a 4-hop chain down the key-derivation
hierarchy — `g0 ─A1→ g1 ─A4→ g2 ─A5→ g3 ─A6→ g4` — each hop a hybrid step (`distAdv_triangle`), the
chain telescoped by `add_le_add` and re-associated with `Rat.add_assoc`, giving the end-to-end bound
`distAdv g0 g4 ws ≤ B.kemIndCpa + B.hkdfRo + B.aeadForge + B.freshRandom`.

**T4 (`Theorems/T4Computational.lean`).** `t4_computational` is the uniform bound across an adaptive
run: if every one of the `q` adaptive sub-experiments compromises the run with probability at most
`ε`, then `Pr[any] ≤ q · ε` (linear in `q`) — via `Pr_orList_le` + `sum_map_le_map` + `sum_map_const`.
Safety does not erode super-linearly with volume, timing, or selection.

**T5 (`Theorems/T5Computational.lean`).** `t5_computational` frames directory-poisoning as a union
bound: `poison ⊆ forged ∨ collided`, so monotonicity (`Pr_mono`) + the union bound (`Pr_or_le`) + the
two concrete assumption bounds give `Pr[poison] ≤ B.dsaSufCma + B.hashSecondPre` (A3 SUF-CMA + A7
hash second-preimage).

**T3 computational — deferred (settled at v1.3).** T3's single hop to A2 (key hiding) is thin /
vacuous standalone — a one-step embedding whose bound is `B.keyHiding` verbatim — so the owner chose
to defer it. The symbolic core (T3 above) is the proven content, and §6 retains T3's asymptotic form.

**V10 instantiation (`Model/V10Bounds.lean`, `Theorems/V10Instantiation.lean`; v1.4).**
`v10Bounds` instantiates the seven `CompBounds` values for the v10 parameter set under the
strength-bound convention (2⁻λ per primitive, conservative where labels disagree — security case
§6.7): A1/A2/A3 = 2⁻¹⁹² (FIPS 203/204 category 3), A5 = 2⁻¹²⁸ (GCM tag-limited), A4/A6 = 2⁻¹²⁸
(conservative floor for the idealizations), A7 = 2⁻²⁵⁶ (SHA-256 second preimage). The end-to-end
weakest-link facts (`v10_t2_sum_le`, `v10_query_bound_le`, `v10_t5_sum_le`) are concrete `Rat`
computations kernel-checked by `decide` (sums are first exposed via the `Rat.add_def'` equation
lemma, since core `Rat.add` is `@[irreducible]`).

## Scope notes

- **Single recipient.** The frozen T1 quantifies over "the recipient in R". Multi-recipient
  envelopes apply the same pipeline pointwise per shard; composition (per-shard lookup over the
  key manifest, duplicate-`keyId` distinctness) is a refinement for the next iteration.
- **Fresh randomness** is an explicit input (A6); the theorems quantify over every choice.
- **No Mathlib dependency** — the project builds with Lean core only, keeping the assurance
  artifact small and auditable.

## Verification gate (security case §7)

Phase 1 gate: *theorems are proven, zero `sorry`, proofs checked against a frozen copy of the
statements.* Status: **met for T1–T5 at the symbolic tier** (this directory) — every symbolic theorem
is kernel-checked and `#print axioms` reports no axiom dependence (no `sorryAx`, not even
`propext`/`Classical.choice`). T2 is the full frozen statement; T3/T4/T5 are proved at their symbolic
cores. The computational tier (concrete bounds, Path B) adds `t2`/`t4`/`t5_computational` plus the
framework, resting only on the owner-approved standard kernel axioms (2026-12-24) with `sorryAx` = 0;
these prove the §6 concrete bounds that the owner froze as **v1.3** (2026-12-24), stated relative to
`CompBounds`. At **v1.4** the bound values are instantiated (`v10Bounds`, security case §6.7) with
end-to-end weakest-link bounds kernel-checked (`decide`).

Phase 1b (planned): an independent symbolic attack-search model in Tamarin
(`verification/tamarin/`), with queries mirroring T2/T3/T5 — the attack-trace bug-finding
layer described in security case §7 (v1.1). A logical protocol bug makes a Tamarin lemma
false and yields a concrete attack trace; the Lean proofs remain the assurance artifact.
