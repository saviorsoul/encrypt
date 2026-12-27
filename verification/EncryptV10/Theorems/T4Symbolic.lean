/-
T4 — batch, aggregation, and adaptive corruption (symbolic tier).

Security case: `docs/verification/0001-security-case-v10.md` §6 (FROZEN v1.0).
Assumptions A1, A2, A4, A5, A6.

*T4 (plain English, frozen):* T2 says one sealed envelope is safe; T3 says one
key is safe. T4 says the whole warehouse is safe: even if the adversary fills it
with polynomially many messages, buys any user's keys at any moment, and picks
which records to expose, safety does not erode with volume, timing, or selection.

§6 records how the symbolic tier relates to T4: *"in the symbolic tier T4 is
largely monotonicity and adaptivity bookkeeping (derivability grows with K; the
question is whether it ever reaches m — T2 says no, for any K arising from any
polynomial run)."* The concrete symbolic content of that bookkeeping is the
monotonicity of the derivability judgment in the adversary's view, proved below.

Why monotonicity is the right T4 ingredient: an adaptive run only ever *adds* to
the adversary's view (corrupted keys and extra records enter K at the moment they
are chosen). Monotonicity says anything derivable at one point of the run stays
derivable afterwards; contrapositively, if a plaintext (or secret key) is not
derivable from the *largest* view the run can produce, it was never derivable at
any earlier point either. So T2/T3's non-derivability — established for an
arbitrary view satisfying the envelope hypotheses — is uniform across the whole
adaptive run, which is exactly T4's "at every point of the run" clause.

Tier note: T4's frozen statement is computational (uniform negligibility across
polynomially many adaptive queries — the game-hopping composition material). The
symbolic tier contributes the monotonicity/adaptivity structure; the computational
uniform-negligibility argument is the optional computational tier (§7).
-/

import EncryptV10.Model.Symbolic

namespace EncryptV10

/-- **T4 (symbolic core) — monotonicity of derivability in the view.** If every
term in the adversary's view `K` is also in `K'`, then anything derivable from `K`
is derivable from `K'`. Adding to the view never retracts knowledge.

This is the adaptivity bookkeeping behind T4: a run's view only grows, so a
non-derivability proved for the final (largest) view holds at every earlier point
of the run. -/
theorem t4_derivability_monotone
    {K K' : STerm → Prop}
    (hsub : ∀ t, K t → K' t)
    {t : STerm} (h : Derivable K t) : Derivable K' t := by
  induction h with
  | input ht => exact Derivable.input (hsub _ ht)
  | gcmOpen hct hkey ihct ihkey => exact Derivable.gcmOpen ihct ihkey
  | hkOpen hs ih => exact Derivable.hkOpen ih
  | decOpen hs ih => exact Derivable.decOpen ih

/-- **T4 (symbolic core) — contrapositive form.** If a term is *not* derivable from
the larger view `K'`, it is not derivable from the smaller view `K ⊆ K'`. Applied
to T2/T3: a plaintext (or secret key) unreachable even from the full stored view
was unreachable at every stage of an adaptive run. -/
theorem t4_not_derivable_of_subset
    {K K' : STerm → Prop}
    (hsub : ∀ t, K t → K' t)
    {t : STerm} (h : ¬ Derivable K' t) : ¬ Derivable K t :=
  fun hK => h (t4_derivability_monotone hsub hK)

#print axioms t4_derivability_monotone
#print axioms t4_not_derivable_of_subset

end EncryptV10
