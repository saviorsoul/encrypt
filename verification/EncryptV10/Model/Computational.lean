/-
Computational security framework for the Encrypt v10 protocol.

Security case: `docs/verification/0001-security-case-v10.md` §6 (computational tier).

Path B (owner decision 2026-12-24): core-only Lean with CONCRETE security bounds via
game-hop reductions over the idealized primitives of `IdealCrypto`. This replaces the
asymptotic "negligible in λ" of the frozen §6 statements with explicit concrete bounds;
the §6 restatement is an owner-review item.

Axiom note (owner-approved 2026-12-24): the symbolic tier (`Model/Symbolic.lean`) is fully
axiom-free. This tier is built on Lean core's `Rat`, whose order/arithmetic rests on Lean's
standard kernel axioms (`propext`, `Classical.choice`, `Quot.sound`). These are trusted
kernel axioms — not `sorryAx` — so soundness is unaffected; the symbolic tier is unchanged.

Everything here is checked relative to its stated hypotheses; nothing is a global axiom.
-/

import EncryptV10.Model.Crypto

namespace EncryptV10.Computational

open EncryptV10

/-! ### §C1. Finite counting probability

A sample space is a list of equally-likely outcomes; the probability of an event is
(favorable outcomes) / (sample size), as a `Rat`. An empty sample space has probability 0
(`Rat.divInt _ 0 = 0`). -/

/-- Probability of event `p` over the finite sample space `ws` (uniform counting). -/
def Pr {α : Type} (p : α → Bool) (ws : List α) : Rat :=
  Rat.divInt (List.countP p ws : Int) (ws.length : Int)

theorem Pr_nil {α : Type} (p : α → Bool) : Pr p [] = 0 := by
  simp [Pr]

theorem Pr_nonneg {α : Type} (p : α → Bool) (ws : List α) : 0 ≤ Pr p ws := by
  simp only [Pr]
  exact Rat.divInt_nonneg (Int.natCast_nonneg _) (Int.natCast_nonneg _)

/-! ### §C2. Ordered-`Rat` toolkit

Core `Rat` carries only a sparse order/group library, so the few facts game-hopping needs
are proved here by hand (decidable sign case splits). -/

theorem add_neg_cancel (a : Rat) : a + -a = 0 := by
  rw [← Rat.sub_eq_add_neg]; exact Rat.sub_self

theorem neg_add_cancel (a : Rat) : -a + a = 0 := by
  rw [Rat.add_comm]; exact add_neg_cancel a

theorem neg_nonneg_of_nonpos {a : Rat} (h : a ≤ 0) : 0 ≤ -a := by
  have h1 := (Rat.add_le_add_right (c := -a)).mpr h  -- a + -a ≤ 0 + -a
  rw [add_neg_cancel, Rat.zero_add] at h1
  exact h1

theorem neg_nonpos_of_nonneg {a : Rat} (h : 0 ≤ a) : -a ≤ 0 := by
  have h1 := (Rat.add_le_add_right (c := -a)).mpr h  -- 0 + -a ≤ a + -a
  rw [Rat.zero_add, add_neg_cancel] at h1
  exact h1

/-- `(x - y) + (y - z) = x - z`. -/
theorem sub_add_sub_cancel (x y z : Rat) : (x - y) + (y - z) = x - z := by
  have h : (x + -y) + (y + -z) = x + -z := by
    calc
      (x + -y) + (y + -z) = x + (-y + (y + -z)) := by rw [Rat.add_assoc]
      _ = x + ((-y + y) + -z) := by rw [← Rat.add_assoc (-y) y (-z)]
      _ = x + (0 + -z) := by rw [neg_add_cancel]
      _ = x + -z := by rw [Rat.zero_add]
  rw [Rat.sub_eq_add_neg, Rat.sub_eq_add_neg, Rat.sub_eq_add_neg]
  exact h

/-- `a ≤ |a|`. -/
theorem le_abs (a : Rat) : a ≤ a.abs := by
  if h : 0 ≤ a then
    rw [Rat.abs_of_nonneg h]
    exact Rat.le_refl
  else
    have hneg : a ≤ 0 := Rat.le_of_lt (Rat.not_le.mp h)
    rw [Rat.abs_of_nonpos hneg]
    exact Rat.le_trans hneg (neg_nonneg_of_nonpos hneg)

/-- `-a ≤ |a|`. -/
theorem neg_le_abs (a : Rat) : -a ≤ a.abs := by
  if h : 0 ≤ a then
    rw [Rat.abs_of_nonneg h]
    exact Rat.le_trans (neg_nonpos_of_nonneg h) h
  else
    have hneg : a ≤ 0 := Rat.le_of_lt (Rat.not_le.mp h)
    rw [Rat.abs_of_nonpos hneg]
    exact Rat.le_refl

/-- Triangle inequality: `|a + b| ≤ |a| + |b|`. -/
theorem abs_add_le (a b : Rat) : (a + b).abs ≤ a.abs + b.abs := by
  if h : 0 ≤ a + b then
    rw [Rat.abs_of_nonneg h]
    have h1 : a + b ≤ a.abs + b := (Rat.add_le_add_right (c := b)).mpr (le_abs a)
    have h2 : a.abs + b ≤ a.abs + b.abs := (Rat.add_le_add_left (c := a.abs)).mpr (le_abs b)
    exact Rat.le_trans h1 h2
  else
    have hneg : a + b ≤ 0 := Rat.le_of_lt (Rat.not_le.mp h)
    rw [Rat.abs_of_nonpos hneg, Rat.neg_add]
    have h2 : -a + -b ≤ a.abs + -b := (Rat.add_le_add_right (c := -b)).mpr (neg_le_abs a)
    have h3 : a.abs + -b ≤ a.abs + b.abs := (Rat.add_le_add_left (c := a.abs)).mpr (neg_le_abs b)
    exact Rat.le_trans h2 h3

/-- Hybrid-step form: `|x - z| ≤ |x - y| + |y - z|`. -/
theorem abs_sub_le (x y z : Rat) : (x - z).abs ≤ (x - y).abs + (y - z).abs := by
  have h : x - z = (x - y) + (y - z) := (sub_add_sub_cancel x y z).symm
  rw [h]
  exact abs_add_le (x - y) (y - z)

/-! ### §C3. Distinguishing advantage and the hybrid step

The game-hop workhorse. A *distinguishing advantage* is the absolute difference of two
experiments' success probabilities; a single hybrid step is bounded by the triangle
inequality (§C2). Repeated application telescopes a chain of games. -/

/-- Advantage of a distinguisher separating two experiments `p` and `q` (events over a
finite sample space `ws`): the absolute difference of their success probabilities. -/
def distAdv {α : Type} (p q : α → Bool) (ws : List α) : Rat :=
  (Pr p ws - Pr q ws).abs

/-- One hybrid step: separating `p` from `r` is no harder than going through `q`.
    `|Pr[p] - Pr[r]| ≤ |Pr[p] - Pr[q]| + |Pr[q] - Pr[r]|`. -/
theorem distAdv_triangle {α : Type} (p q r : α → Bool) (ws : List α) :
    distAdv p r ws ≤ distAdv p q ws + distAdv q r ws := by
  unfold distAdv
  have h : Pr p ws - Pr r ws = (Pr p ws - Pr q ws) + (Pr q ws - Pr r ws) :=
    (sub_add_sub_cancel (Pr p ws) (Pr q ws) (Pr r ws)).symm
  rw [h]
  exact abs_add_le (Pr p ws - Pr q ws) (Pr q ws - Pr r ws)

/-- Two hybrid steps composed (the shape of a short game-hop chain). -/
theorem distAdv_triangle2 {α : Type} (p q r s : α → Bool) (ws : List α) :
    distAdv p s ws ≤ distAdv p q ws + distAdv q r ws + distAdv r s ws := by
  have h1 : distAdv p s ws ≤ distAdv p r ws + distAdv r s ws :=
    distAdv_triangle p r s ws
  have h2 : distAdv p r ws ≤ distAdv p q ws + distAdv q r ws :=
    distAdv_triangle p q r ws
  -- h1 + h2 chained: need (a + b) + c ≤ (d + e) + f given a ≤ d + e and b ≤ f... 
  -- actually chain: p s ≤ p r + r s ≤ (p q + q r) + r s
  calc
    distAdv p s ws ≤ distAdv p r ws + distAdv r s ws := h1
    _ ≤ (distAdv p q ws + distAdv q r ws) + distAdv r s ws := by
        exact Rat.add_le_add_right.mpr h2

/-! ### §C4. Computational assumptions A1–A7 as concrete bounds

The computational counterparts of the security case's assumptions (§4). Each field is a
`Rat` upper bound on the relevant adversary advantage for the v10 parameter set — the
concrete (Path B) replacement for the asymptotic "negligible in λ" of the frozen §6
statements. These are the hypotheses the computational-tier theorems (T2–T5) are stated
relative to, exactly as the symbolic tier is stated relative to `IdealCrypto`. The exact
numeric values are fixed by the owner's §6 re-freeze; for the v10 parameter set they are
instantiated in `Model/V10Bounds.lean` (`v10Bounds`, security case §6.7, v1.4); here the
structure is carried parametrically. -/

structure CompBounds where
  /-- A1 — ML-KEM IND-CPA: advantage of distinguishing a real encapsulated secret from
      a random one. -/
  kemIndCpa : Rat
  /-- A2 — long-term key hiding: advantage of recovering a user's private key. -/
  keyHiding : Rat
  /-- A3 — ML-DSA SUF-CMA: advantage of forging a signature on a never-signed body. -/
  dsaSufCma : Rat
  /-- A4 — HKDF as a random oracle: advantage of distinguishing derived keys. -/
  hkdfRo : Rat
  /-- A5 — AES-GCM AEAD: advantage of a tag forgery / wrong decryption. -/
  aeadForge : Rat
  /-- A6 — fresh encapsulation randomness: advantage of exploiting reused randomness. -/
  freshRandom : Rat
  /-- A7 — SHA-256 second-preimage: advantage of a `keyId` thumbprint collision. -/
  hashSecondPre : Rat

/-! ### §C5. Union bound, monotonicity, and basic probability facts

The counting-level union bound (`countP_or_le`), lifted to `Rat` through the core
`divInt`/order library (`Rat.le_iff_sub_nonneg`, `divInt_add_divInt`, `divInt_mul_right`,
`divInt_sub_divInt`, `divInt_nonneg`, `countP_mono_left`). These are the probability facts
the game-hop reductions consume: monotonicity in the event (`Pr_mono`), the union bound
(`Pr_or_le`) and its list form (`Pr_orList_le`), and `Pr_le_one`. -/

/-- Forward addition of inequalities (core `Rat` ships only the `↔` forms). -/
theorem add_le_add {a b c d : Rat} (h1 : a ≤ b) (h2 : c ≤ d) : a + c ≤ b + d :=
  Rat.le_trans ((Rat.add_le_add_right (c := c)).mpr h1) ((Rat.add_le_add_left (c := b)).mpr h2)

/-- `0 ≤ 1` in `Rat`. -/
theorem zero_le_one : (0 : Rat) ≤ 1 := by decide

/-- Same-denominator additivity: `a /. n + b /. n = (a + b) /. n` for `n ≠ 0`
(`divInt_add_divInt` + fraction cancellation `divInt_mul_right`). -/
theorem divInt_add_same (a b n : Int) (hn : n ≠ 0) :
    Rat.divInt a n + Rat.divInt b n = Rat.divInt (a + b) n := by
  rw [Rat.divInt_add_divInt a b (d₁ := n) (d₂ := n) hn hn]
  rw [show a * n + b * n = (a + b) * n by rw [← Int.add_mul]]
  exact Rat.divInt_mul_right (a := n) hn

/-- Same-denominator subtraction: `a /. n - b /. n = (a - b) /. n` for `n ≠ 0`. -/
theorem divInt_sub_same (a b n : Int) (hn : n ≠ 0) :
    Rat.divInt a n - Rat.divInt b n = Rat.divInt (a - b) n := by
  rw [Rat.divInt_sub_divInt a b (d₁ := n) (d₂ := n) hn hn]
  rw [show a * n - b * n = (a - b) * n by rw [← Int.sub_mul]]
  exact Rat.divInt_mul_right (a := n) hn

/-- Monotonicity in the numerator for a nonnegative denominator:
`c ≤ d → 0 ≤ n → c /. n ≤ d /. n`. -/
theorem divInt_le_divInt {c d n : Int} (hle : c ≤ d) (hn : 0 ≤ n) :
    Rat.divInt c n ≤ Rat.divInt d n := by
  by_cases hz : n = 0
  · simp [hz]
  · rw [Rat.le_iff_sub_nonneg]
    rw [divInt_sub_same _ _ _ hz]
    exact Rat.divInt_nonneg (Int.sub_nonneg.mpr hle) hn

/-- Counting-level union bound: `countP (p ∨ q) ≤ countP p + countP q`. -/
theorem countP_or_le {α : Type} (p q : α → Bool) (ws : List α) :
    List.countP (fun a => p a || q a) ws ≤ List.countP p ws + List.countP q ws := by
  induction ws with
  | nil => simp
  | cons a as ih =>
      simp only [List.countP_cons]
      by_cases hpa : p a = true <;> by_cases hqa : q a = true <;>
        simp [hpa, hqa] <;> omega

/-- **Monotonicity of `Pr` in the event**: pointwise implication on the sample space
lifts to `≤` on probabilities (`countP_mono_left` + `divInt_le_divInt`). -/
theorem Pr_mono {α : Type} {p q : α → Bool} (ws : List α)
    (h : ∀ a ∈ ws, p a → q a) : Pr p ws ≤ Pr q ws :=
  divInt_le_divInt (Int.ofNat_le.mpr (List.countP_mono_left h)) (Int.natCast_nonneg _)

/-- **Union bound**: `Pr[p ∨ q] ≤ Pr[p] + Pr[q]`. -/
theorem Pr_or_le {α : Type} (p q : α → Bool) (ws : List α) :
    Pr (fun a => p a || q a) ws ≤ Pr p ws + Pr q ws := by
  have hc : List.countP (fun a => p a || q a) ws ≤ List.countP p ws + List.countP q ws :=
    countP_or_le p q ws
  by_cases hz : ws.length = 0
  · have e1 : Pr (fun a => p a || q a) ws = 0 := by simp [Pr, hz]
    have e2 : Pr p ws = 0 := by simp [Pr, hz]
    have e3 : Pr q ws = 0 := by simp [Pr, hz]
    rw [e1, e2, e3, Rat.zero_add]
    exact Rat.le_refl
  · have hn : (ws.length : Int) ≠ 0 := Int.ofNat_ne_zero.mpr hz
    rw [Rat.le_iff_sub_nonneg]
    simp only [Pr]
    rw [divInt_add_same _ _ _ hn, ← Int.natCast_add, divInt_sub_same _ _ _ hn]
    exact Rat.divInt_nonneg
      (Int.sub_nonneg.mpr (Int.ofNat_le.mpr hc)) (Int.natCast_nonneg _)

/-- `Pr[p] ≤ 1` for any event and sample space. -/
theorem Pr_le_one {α : Type} (p : α → Bool) (ws : List α) : Pr p ws ≤ 1 := by
  have hlen : List.countP p ws ≤ ws.length := List.countP_le_length
  by_cases hz : ws.length = 0
  · have h1 : Pr p ws = 0 := by simp [Pr, hz]
    rw [h1]
    exact zero_le_one
  · have h1 : Pr p ws ≤ Rat.divInt (ws.length : Int) (ws.length : Int) :=
      divInt_le_divInt (Int.ofNat_le.mpr hlen) (Int.natCast_nonneg _)
    have h2 : Rat.divInt (ws.length : Int) (ws.length : Int) ≤ 1 := by
      rw [Rat.divInt_self' (Int.ofNat_ne_zero.mpr hz)]
      exact Rat.le_refl
    exact Rat.le_trans h1 h2

/-! #### List union bound and sum helpers (T4: many adaptive queries)

`Pr_orList_le` is the union bound over a *list* of events (the "any of q bad
events" step); `sum_map_le_map` and `sum_map_const` turn pointwise bounds into the
concrete `q · ε` uniform bound. -/

/-- **List union bound**: the probability that *any* event in a list `es` holds is at
most the sum of the individual probabilities. -/
theorem Pr_orList_le {α : Type} (es : List (α → Bool)) (ws : List α) :
    Pr (fun a => es.any (fun e => e a)) ws ≤ (es.map (fun e => Pr e ws)).sum := by
  induction es with
  | nil => simp [Pr, List.any_nil]
  | cons e es ih =>
      have hcons : (fun a => (e :: es).any (fun g => g a)) =
          fun a => e a || es.any (fun g => g a) := by
        funext a; rw [List.any_cons]
      rw [hcons]
      have h1 : Pr (fun a => e a || es.any (fun g => g a)) ws ≤
          Pr e ws + Pr (fun a => es.any (fun g => g a)) ws :=
        Pr_or_le e (fun a => es.any (fun g => g a)) ws
      have h2 : Pr e ws + Pr (fun a => es.any (fun g => g a)) ws ≤
          Pr e ws + (es.map (fun g => Pr g ws)).sum :=
        (Rat.add_le_add_left (c := Pr e ws)).mpr ih
      have h3 : Pr e ws + (es.map (fun g => Pr g ws)).sum =
          ((e :: es).map (fun g => Pr g ws)).sum := by
        simp [List.map_cons, List.sum_cons]
      rw [← h3]
      exact Rat.le_trans h1 h2

/-- Sum of a constant map: `(l.map (fun _ => ε)).sum = l.length • ε` (as `Rat`). -/
theorem sum_map_const {β : Type} (l : List β) (ε : Rat) :
    (l.map (fun _ => ε)).sum = (l.length : Rat) * ε := by
  induction l with
  | nil => simp
  | cons a l ih =>
      simp only [List.map_cons, List.sum_cons, List.length_cons, ih]
      have cast1 : (↑(1:Nat) : Rat) = 1 := rfl
      have hR : (↑(l.length + 1) : Rat) * ε = ↑l.length * ε + ε := by
        rw [show (↑(l.length + 1) : Rat) = ↑l.length + 1 from by
              rw [Rat.natCast_add, cast1]]
        rw [Rat.add_mul, Rat.one_mul]
      rw [hR]
      exact Rat.add_comm _ _

/-- Sum monotonicity: pointwise `f ≤ g` on a list lifts to `(l.map f).sum ≤ (l.map g).sum`. -/
theorem sum_map_le_map {β : Type} {f g : β → Rat} :
    ∀ (l : List β), (∀ b ∈ l, f b ≤ g b) → (l.map f).sum ≤ (l.map g).sum := by
  intro l
  induction l with
  | nil => intro _; simp
  | cons b l ih =>
      intro h
      simp only [List.map_cons, List.sum_cons]
      exact add_le_add (h b List.mem_cons_self)
        (ih (fun c hc => h c (List.mem_cons_of_mem b hc)))

-- Document the axiom footprint of the framework's core results (owner-approved
-- 2026-12-24): Lean's standard kernel axioms only, never `sorryAx`.
#print axioms distAdv_triangle
#print axioms distAdv_triangle2
#print axioms Pr_mono
#print axioms Pr_or_le
#print axioms Pr_le_one
#print axioms Pr_orList_le
#print axioms sum_map_const
#print axioms sum_map_le_map