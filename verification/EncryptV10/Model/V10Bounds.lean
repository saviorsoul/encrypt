/-
Concrete bound-value instantiation for the v10 parameter set — `v10Bounds`.

Security case: `docs/verification/0001-security-case-v10.md` §6.7 (v1.4).

Owner direction 2026-12-24 (reopening deferred decision D1 of the concrete-bound
restatement): instantiate the `CompBounds` hypothesis values for the v10 parameter
set — ML-KEM-768 / ML-DSA-65 / HKDF-SHA-256 / AES-256-GCM (128-bit tag) / SHA-256 —
from the FIPS 203/204 security levels and published bounds. The parametric theorems
(`t2`/`t4`/`t5_computational`) are unchanged; this file fixes the numbers they are
stated relative to, and `Theorems/V10Instantiation.lean` specializes them.

Value convention (security case §6.7): each field is set to the security-strength
bound 2^-λ of its primitive — 2^-λ is the conventional advantage form of a λ-bit
security label (NIST security categories; SP 800-107r1 hash strengths). Where a
primitive carries several published strength labels, the instantiation takes the
conservative (weaker) one; the two idealizations (A4 random oracle, A6 fresh
randomness) are bounded at the symmetric 128-bit floor. Caveats (adversary-work
scaling, GCM data-volume factor, idealization status) are recorded in §6.7.

Axiom footprint: as for the computational tier — Lean's standard kernel axioms
(`propext`, `Classical.choice`, `Quot.sound`), never `sorryAx` (owner-approved
2026-12-24); the symbolic tier remains fully axiom-free.
-/

import EncryptV10.Model.Computational

namespace EncryptV10.Computational

open EncryptV10

/-- `2^-n` as a `Rat` (`1 /. 2^n`) — the strength-bound form used by `v10Bounds`. -/
def invPow2 (n : Nat) : Rat :=
  Rat.divInt (1 : Int) ((2 ^ n : Nat) : Int)

/-! ### §V1. The v10 instantiation (security case §6.7)

The seven `CompBounds` fields for the v10 parameter set. Per-field provenance is
commented inline; the full sourcing table, convention, and caveats are in
`docs/verification/0001-security-case-v10.md` §6.7. -/

def v10Bounds : CompBounds where
  -- A1: ML-KEM-768 IND-CPA — FIPS 203 security category 3 (AES-192 key-search
  -- equivalence; NIST IR 8547 strength table: 192 bits).
  kemIndCpa := invPow2 192
  -- A2: long-term key hiding — the category-3 hardness foundation of FIPS 203/204
  -- (MLWE for ML-KEM-768; MLWE + Module-SIS for ML-DSA-65).
  keyHiding := invPow2 192
  -- A3: ML-DSA-65 SUF-CMA — FIPS 204 security category 3.
  dsaSufCma := invPow2 192
  -- A4: HKDF-SHA-256 random oracle — conservative: HKDF security reduces to the
  -- underlying hash (RFC 5869); SHA-256's published strengths are 128 bits
  -- (collision) and ~256 bits (preimage / second preimage, short messages;
  -- SP 800-107r1). The weaker is taken.
  hkdfRo := invPow2 128
  -- A5: AES-256-GCM AEAD — the 128-bit tag governs the bound (expected forgeries
  -- ≈ (l+1)·2^-t·q, t = tag bits; NIST GCM forgery analysis); despite the
  -- 256-bit key, AES-GCM's strength label is tag-limited (SP 800-38D).
  aeadForge := invPow2 128
  -- A6: ideal fresh randomness — idealization (no DEK/salt/IV/coin reuse by
  -- construction); the residual (CSPRNG-output indistinguishability) is
  -- conservatively bounded at the symmetric 128-bit floor.
  freshRandom := invPow2 128
  -- A7: SHA-256 second preimage (`keyId` thumbprint binding) — SP 800-107r1:
  -- second-preimage strength ≈ L = 256 bits for messages of practical size; the
  -- binding is a second-preimage problem (the victim thumbprint is the target).
  -- (Collision resistance — 128 bits — is a different property, not the one A7 uses.)
  hashSecondPre := invPow2 256

/-! ### §V2. Sanity and concrete arithmetic

All numeric facts below are concrete `Rat` comparisons/sums over powers of two,
kernel-checked by `decide`. Every inequality is conservative in the safe
direction (the instantiated sums never exceed the stated weakest-link bounds).

Reduction note: core `Rat.add` is `@[irreducible]`, so `decide` alone cannot see
through sums; the sums are first rewritten with the sanctioned equation lemma
`Rat.add_def'` (which exposes the computable `mkRat`/`normalize` core), and the
resulting concrete `Rat` terms are then evaluated by `decide`. -/

/-- The per-query bound for T4: the sum of the five fields T4's assumptions
(A1, A2, A4, A5, A6) instantiate. -/
def v10QueryBound : Rat :=
  v10Bounds.kemIndCpa + v10Bounds.keyHiding + v10Bounds.hkdfRo +
    v10Bounds.aeadForge + v10Bounds.freshRandom

/-- The instantiated bounds are well-formed probability bounds: every field lies
in `[0, 1]`. -/
theorem v10Bounds_sane :
    0 ≤ v10Bounds.kemIndCpa ∧ v10Bounds.kemIndCpa ≤ 1 ∧
    0 ≤ v10Bounds.keyHiding ∧ v10Bounds.keyHiding ≤ 1 ∧
    0 ≤ v10Bounds.dsaSufCma ∧ v10Bounds.dsaSufCma ≤ 1 ∧
    0 ≤ v10Bounds.hkdfRo ∧ v10Bounds.hkdfRo ≤ 1 ∧
    0 ≤ v10Bounds.aeadForge ∧ v10Bounds.aeadForge ≤ 1 ∧
    0 ≤ v10Bounds.freshRandom ∧ v10Bounds.freshRandom ≤ 1 ∧
    0 ≤ v10Bounds.hashSecondPre ∧ v10Bounds.hashSecondPre ≤ 1 := by
  decide

/-- **T2 weakest link (v10):** the instantiated four-hop sum
`2⁻¹⁹² + 2⁻¹²⁸ + 2⁻¹²⁸ + 2⁻¹²⁸` is at most `2⁻¹²⁶` — the chain is limited by the
128-bit symmetric floor, not the 192-bit PQ terms (`2⁻¹⁹² < 2⁻¹²⁸`). -/
theorem v10_t2_sum_le :
    v10Bounds.kemIndCpa + v10Bounds.hkdfRo + v10Bounds.aeadForge +
      v10Bounds.freshRandom ≤ invPow2 126 := by
  simp only [Rat.add_def']
  decide

/-- **T4 weakest link (v10):** the per-query bound `2·2⁻¹⁹² + 3·2⁻¹²⁸` is at most
`2⁻¹²⁶`. -/
theorem v10_query_bound_le : v10QueryBound ≤ invPow2 126 := by
  simp only [v10QueryBound, Rat.add_def']
  decide

/-- **T5 weakest link (v10):** the instantiated union bound `2⁻¹⁹² + 2⁻²⁵⁶` is at
most `2⁻¹⁹¹` — limited by ML-DSA-65 (category 3). -/
theorem v10_t5_sum_le :
    v10Bounds.dsaSufCma + v10Bounds.hashSecondPre ≤ invPow2 191 := by
  simp only [Rat.add_def']
  decide

-- Axiom footprint of the instantiation facts (owner-approved footprint for the
-- computational tier; the `decide`-checked arithmetic adds nothing beyond it).
#print axioms v10Bounds_sane
#print axioms v10_t2_sum_le
#print axioms v10_query_bound_le
#print axioms v10_t5_sum_le

end EncryptV10.Computational