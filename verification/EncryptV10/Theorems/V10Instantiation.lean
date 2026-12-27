/-
V10 instantiation of the computational-tier theorems.

Security case: `docs/verification/0001-security-case-v10.md` §6.7 (v1.4).

Specializes `t2`/`t4`/`t5_computational` to the instantiated bound structure
`v10Bounds` (`Model/V10Bounds.lean`), and records the end-to-end weakest-link
numbers at the v10 parameter set:

* T2 (server confidentiality):  distAdv  ≤ 2⁻¹⁹² + 3·2⁻¹²⁸ ≤ 2⁻¹²⁶
* T4 (batch / adaptive queries): Pr[any] ≤ q · (2·2⁻¹⁹² + 3·2⁻¹²⁸) ≤ q · 2⁻¹²⁶
* T5 (directory poisoning):      Pr[poison] ≤ 2⁻¹⁹² + 2⁻²⁵⁶ ≤ 2⁻¹⁹¹

The parametric theorems are unchanged; the per-hop / per-query hypothesis bounds
remain the cryptographic hypotheses (A1–A7 instantiated at `v10Bounds`), exactly
as in the parametric statements. The numeric weakest-link steps are concrete
`Rat` facts kernel-checked by `decide` (`v10_t2_sum_le`, `v10_query_bound_le`,
`v10_t5_sum_le`).

Axiom footprint: as for the computational tier — Lean's standard kernel axioms
(`propext`, `Classical.choice`, `Quot.sound`), never `sorryAx` (owner-approved
2026-12-24); the symbolic tier remains fully axiom-free.
-/

import EncryptV10.Model.V10Bounds
import EncryptV10.Theorems.T2Computational
import EncryptV10.Theorems.T4Computational
import EncryptV10.Theorems.T5Computational

namespace EncryptV10

open Computational

/-- **T2 at the v10 instantiated bounds** — the four-hop chain with
`B := v10Bounds` (A1 IND-CPA + A4 HKDF-RO + A5 AEAD + A6 fresh randomness). -/
theorem t2_computational_v10 {α : Type} (ws : List α)
    (g0 g1 g2 g3 g4 : α → Bool)
    (h1 : distAdv g0 g1 ws ≤ v10Bounds.kemIndCpa)
    (h2 : distAdv g1 g2 ws ≤ v10Bounds.hkdfRo)
    (h3 : distAdv g2 g3 ws ≤ v10Bounds.aeadForge)
    (h4 : distAdv g3 g4 ws ≤ v10Bounds.freshRandom) :
    distAdv g0 g4 ws ≤ v10Bounds.kemIndCpa + v10Bounds.hkdfRo +
      v10Bounds.aeadForge + v10Bounds.freshRandom :=
  t2_computational ws g0 g1 g2 g3 g4 v10Bounds h1 h2 h3 h4

/-- **T2 end-to-end at v10** — the instantiated four-hop sum is at most `2⁻¹²⁶`
(weakest link: the 128-bit symmetric floor; kernel-checked by `decide`). -/
theorem t2_computational_v10_endtoend {α : Type} (ws : List α)
    (g0 g1 g2 g3 g4 : α → Bool)
    (h1 : distAdv g0 g1 ws ≤ v10Bounds.kemIndCpa)
    (h2 : distAdv g1 g2 ws ≤ v10Bounds.hkdfRo)
    (h3 : distAdv g2 g3 ws ≤ v10Bounds.aeadForge)
    (h4 : distAdv g3 g4 ws ≤ v10Bounds.freshRandom) :
    distAdv g0 g4 ws ≤ invPow2 126 :=
  Rat.le_trans (t2_computational_v10 ws g0 g1 g2 g3 g4 h1 h2 h3 h4) v10_t2_sum_le

/-- **T4 at the v10 instantiated bounds** — uniform bound with the per-query
bound `v10QueryBound` (the A1 + A2 + A4 + A5 + A6 sum). -/
theorem t4_computational_v10 {α : Type} (ws : List α) (queries : List (α → Bool))
    (hEach : ∀ e ∈ queries, Pr e ws ≤ v10QueryBound) :
    Pr (fun a => queries.any (fun e => e a)) ws ≤
      (queries.length : Rat) * v10QueryBound :=
  t4_computational ws queries v10QueryBound hEach

/-- **T4 end-to-end at v10** — per-query compromise probability at most `2⁻¹²⁶`,
hence `Pr[any] ≤ q · 2⁻¹²⁶` (linear in the number of adaptive queries). -/
theorem t4_computational_v10_endtoend {α : Type} (ws : List α)
    (queries : List (α → Bool))
    (hEach : ∀ e ∈ queries, Pr e ws ≤ v10QueryBound) :
    Pr (fun a => queries.any (fun e => e a)) ws ≤
      (queries.length : Rat) * invPow2 126 :=
  t4_computational ws queries (invPow2 126)
    (fun e he => Rat.le_trans (hEach e he) v10_query_bound_le)

/-- **T5 at the v10 instantiated bounds** — directory-poisoning bound with
`B := v10Bounds` (A3 SUF-CMA + A7 hash second preimage). -/
theorem t5_computational_v10 {α : Type} (ws : List α)
    (poison forged collided : α → Bool)
    (hBad : ∀ a ∈ ws, poison a → forged a || collided a)
    (hForged : Pr forged ws ≤ v10Bounds.dsaSufCma)
    (hCollided : Pr collided ws ≤ v10Bounds.hashSecondPre) :
    Pr poison ws ≤ v10Bounds.dsaSufCma + v10Bounds.hashSecondPre :=
  t5_computational ws poison forged collided hBad v10Bounds hForged hCollided

/-- **T5 end-to-end at v10** — the instantiated union bound is at most `2⁻¹⁹¹`
(weakest link: ML-DSA-65, category 3; kernel-checked by `decide`). -/
theorem t5_computational_v10_endtoend {α : Type} (ws : List α)
    (poison forged collided : α → Bool)
    (hBad : ∀ a ∈ ws, poison a → forged a || collided a)
    (hForged : Pr forged ws ≤ v10Bounds.dsaSufCma)
    (hCollided : Pr collided ws ≤ v10Bounds.hashSecondPre) :
    Pr poison ws ≤ invPow2 191 :=
  Rat.le_trans
    (t5_computational_v10 ws poison forged collided hBad hForged hCollided)
    v10_t5_sum_le

-- Axiom footprint of the v10 instantiations (owner-approved footprint for the
-- computational tier; never `sorryAx`).
#print axioms t2_computational_v10_endtoend
#print axioms t4_computational_v10_endtoend
#print axioms t5_computational_v10_endtoend

end EncryptV10