/-
T4 — batch, aggregation, and adaptive corruption (computational tier).

Security case: `docs/verification/0001-security-case-v10.md` §6, Path B (owner
decision 2026-12-24): CONCRETE security bounds via game-hop reductions over the
idealized primitives of `IdealCrypto`, replacing the asymptotic "negligible in λ"
of the frozen §6 statements with explicit concrete bounds. (The §6 restatement is
an owner-review item; until then this tier is stated relative to `CompBounds`.)

*T4 (informal, frozen):* T2 says one sealed envelope is safe; T3 says one key is
safe. T4 says the whole warehouse is safe: even if the adversary fills it with
polynomially many messages, buys any user's keys at any moment, and picks which
records to expose, safety does not erode with volume, timing, or selection.

Computational content. The symbolic tier records T4's ingredient as monotonicity
of derivability in the adversary's view ("an adaptive run only ever *adds* to K").
The computational counterpart is the *union bound over the adaptive queries*: model
the adversary's random tape as a finite sample space `ws`; an adaptive run makes a
list `queries` of sub-experiments, each of which compromises the run with
probability at most a concrete bound `ε`. The run is compromised iff *any* query
compromises it, i.e. the event `queries.any (fun e => e ·)`. By the list union
bound (`Pr_orList_le`),

    Pr[any query bad] ≤ Σᵢ Pr[queryᵢ bad] ≤ Σᵢ ε = q · ε,

where `q = queries.length` (the last two steps are `sum_map_le_map` and
`sum_map_const`). Hence the compromise probability grows at most *linearly* in the
number of adaptive queries — safety does not erode super-linearly with volume.

The per-query bound `hEach` is the hypothesis — the concrete assumption bound
uniformly instantiated at each adaptive query, exactly as the symbolic tier is
stated relative to `IdealCrypto`. The proved content is the list-union-bound /
sum arithmetic. Axiom footprint: Lean's standard kernel axioms only (`propext`,
`Classical.choice`, `Quot.sound`), never `sorryAx` (owner-approved 2026-12-24);
the symbolic tier remains fully axiom-free.
-/

import EncryptV10.Model.Computational

namespace EncryptV10

open Computational

/-- **T4 (computational tier)** — uniform bound across an adaptive run. If every one
of the `q` adaptive sub-experiments compromises the run with probability at most
`ε`, then the probability that *any* of them does is at most `q · ε` (linear in the
number of queries). -/
theorem t4_computational {α : Type} (ws : List α) (queries : List (α → Bool))
    (ε : Rat) (hEach : ∀ e ∈ queries, Pr e ws ≤ ε) :
    Pr (fun a => queries.any (fun e => e a)) ws ≤ (queries.length : Rat) * ε := by
  have h1 := Pr_orList_le queries ws
  have h2 := sum_map_le_map (f := fun e => Pr e ws) (g := fun _ => ε) queries hEach
  have h3 := sum_map_const queries ε
  rw [← h3]
  exact Rat.le_trans h1 h2

#print axioms t4_computational

end EncryptV10
