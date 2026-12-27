/-
T3 — key safety (symbolic / Dolev-Yao tier).

Security case: `docs/verification/0001-security-case-v10.md` §6 (FROZEN v1.0).
Assumptions A2 (long-term key hiding), with A3 on the signature side.

*T3 (informal, frozen):* from any amount of stored material — public keys,
binding credentials, encapsulation ciphertexts, wrapped DEKs, signatures,
metadata — including material crafted by an adversarial sender, no efficient
adversary can compute any user's ML-KEM or ML-DSA private key.

This file proves the *symbolic core* of that claim: the derivation judgment
never manufactures a secret key, so a secret key is derivable only if it is
already in the adversary's view, or is sealed inside a GCM payload the adversary
can open. The stored material does neither, hence no stored record yields a
long-term private key.

Tier note: T3's frozen statement is computational (negligible advantage, PPT
adversary, reducible to A2/A3). The symbolic tier captures the protocol-level
structure — *what the derivation rules can and cannot produce* — and is the tier
that matches the assumption list's protocol scope. The computational reduction
(game-hopping to A2/A3) is the optional computational tier (§7). The two key
types are symmetric; both are stated explicitly below.
-/

import EncryptV10.Model.Symbolic

namespace EncryptV10

open STerm (gcmCt skKem skDsa)

/-- **T3 (symbolic core) — ML-KEM key safety.** A user's ML-KEM secret key is
not derivable from any adversary view that neither contains the key nor seals it
inside a GCM payload. The `input` case is excluded by `hSk`; the `gcmOpen` case
would require the sealed key to be present in the view (`derivable_gcmCt_mem`),
excluded by `hNoSealed`; the `hkOpen`/`decOpen` cases cannot conclude a `skKem`
term (constructor mismatch). -/
theorem t3_mlKem_key_hiding_symbolic
    {K : STerm → Prop} {skR : MlKemSecretKey}
    (hSk : ¬ K (skKem skR))
    (hNoNest : ∀ {k iv p iv' p'}, ¬ K (gcmCt k iv (gcmCt p iv' p')))
    (hNoSealed : ∀ {k iv}, ¬ K (gcmCt k iv (skKem skR)))
    : ¬ Derivable K (skKem skR) := by
  intro h
  cases h with
  | input hIn => exact absurd hIn hSk
  | gcmOpen hct hkey =>
      rename_i k iv
      have hmem : K (gcmCt k iv (skKem skR)) :=
        derivable_gcmCt_mem hNoNest hct ⟨k, iv, skKem skR, rfl⟩
      exact absurd hmem (hNoSealed (k := k) (iv := iv))

/-- **T3 (symbolic core) — ML-DSA key safety.** The same argument for a user's
ML-DSA secret key: it is derivable only if already in the view or sealed in an
openable GCM payload, neither of which the stored material provides. -/
theorem t3_mlDsa_key_hiding_symbolic
    {K : STerm → Prop} {skD : MlDsaSecretKey}
    (hSk : ¬ K (skDsa skD))
    (hNoNest : ∀ {k iv p iv' p'}, ¬ K (gcmCt k iv (gcmCt p iv' p')))
    (hNoSealed : ∀ {k iv}, ¬ K (gcmCt k iv (skDsa skD)))
    : ¬ Derivable K (skDsa skD) := by
  intro h
  cases h with
  | input hIn => exact absurd hIn hSk
  | gcmOpen hct hkey =>
      rename_i k iv
      have hmem : K (gcmCt k iv (skDsa skD)) :=
        derivable_gcmCt_mem hNoNest hct ⟨k, iv, skDsa skD, rfl⟩
      exact absurd hmem (hNoSealed (k := k) (iv := iv))

#print axioms t3_mlKem_key_hiding_symbolic
#print axioms t3_mlDsa_key_hiding_symbolic

end EncryptV10
