/-
T5 — authenticity and identity-binding integrity (symbolic tier, core).

Security case: `docs/verification/0001-security-case-v10.md` §6 (FROZEN v1.0).
Assumptions A3 (ML-DSA signature unforgeability), A6 (key-binding), A7
(thumbprint collision resistance).

*T5 (informal, frozen):* no PPT adversary holding the stored/observed material K
can produce a valid ML-DSA signature over any canonical signable body for a keyId
whose ML-DSA private key it does not hold — so it cannot poison the directory
mapping `keyId -> (ML-DSA public key, ML-KEM public key)` for a keyId it does not
own.

What this file establishes is the *symbolic core* of the signature side: the
derivation judgment has **no rule that manufactures a signature term**. A
signature becomes derivable only by being present in the adversary's view
(`input`) — or by being the plaintext of a sealed GCM payload the adversary can
open, and the protocol transmits signatures in the clear, never sealed. Hence a
signature the adversary does not already hold is not derivable: it can only
*replay* observed signatures, never synthesize or forge one.

Tier note — what is and is not claimed here. This is the structural, Dolev-Yao
expression of assumption A3 ("signatures are unforgeable terms"): the adversary
gains no new signature from any combination of stored material. It does **not**
yet carry:
  * the computational reduction to A3 (SUF-CMA game, negligible forgery
    probability) — the optional computational tier (§7);
  * the keyId binding itself — `keyId` is the SHA-256 thumbprint of the
    recipient's ML-DSA public key, so binding rests on A7 (collision resistance)
    plus a validity/thumbprint relation that the current term algebra does not
    model. Adding those (a `ValidSig`/`thumbprint` layer) is the natural next
    step for a full T5; the unforgeability core below is its foundation.
-/

import EncryptV10.Model.Symbolic

namespace EncryptV10

open STerm (gcmCt sig)

/-- **T5 (symbolic core) — signature unforgeability.** A signature term that is
not in the adversary's view is not derivable from it. The `input` case is excluded
by `hNotInView`; the `gcmOpen` case would require the signature to be sealed
inside a GCM payload present in the view (`derivable_gcmCt_mem`), excluded by
`hNoSealed`; the `hkOpen`/`decOpen` cases cannot conclude a `sig` term (constructor
mismatch). This is the Dolev-Yao expression of assumption A3: no derivation rule
manufactures a signature, so an adversary can only replay observed ones. -/
theorem t5_signature_unforgeability_core
    {K : STerm → Prop} {s : Signature}
    (hNotInView : ¬ K (sig s))
    (hNoNest : ∀ {k iv p iv' p'}, ¬ K (gcmCt k iv (gcmCt p iv' p')))
    (hNoSealed : ∀ {k iv}, ¬ K (gcmCt k iv (sig s)))
    : ¬ Derivable K (sig s) := by
  intro h
  cases h with
  | input hIn => exact absurd hIn hNotInView
  | gcmOpen hct hkey =>
      rename_i k iv
      have hmem : K (gcmCt k iv (sig s)) :=
        derivable_gcmCt_mem hNoNest hct ⟨k, iv, sig s, rfl⟩
      exact absurd hmem (hNoSealed (k := k) (iv := iv))

/-- **T5 (symbolic core) — replay-only signatures, positive form.** Equivalently,
any derivable signature is already in the view: the adversary's signature knowledge
is exactly the signatures it has observed (modulo sealed payloads, which the
protocol never emits). Contrapositive of the core, stated for reuse. -/
theorem t5_sig_deriviable_only_if_in_view
    {K : STerm → Prop} {s : Signature}
    (hNoNest : ∀ {k iv p iv' p'}, ¬ K (gcmCt k iv (gcmCt p iv' p')))
    (hNoSealed : ∀ {k iv}, ¬ K (gcmCt k iv (sig s)))
    (h : Derivable K (sig s)) : K (sig s) := by
  cases h with
  | input hIn => exact hIn
  | gcmOpen hct hkey =>
      rename_i k iv
      have hmem : K (gcmCt k iv (sig s)) :=
        derivable_gcmCt_mem hNoNest hct ⟨k, iv, sig s, rfl⟩
      exact absurd hmem (hNoSealed (k := k) (iv := iv))

#print axioms t5_signature_unforgeability_core
#print axioms t5_sig_deriviable_only_if_in_view

end EncryptV10