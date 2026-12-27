/-
Symbolic (Dolev-Yao) model for the v10 protocol — security tier (T2–T5).

Security case: `docs/verification/0001-security-case-v10.md` (§6, FROZEN v1.0;
§7 two-layer plan). T1 was proved on the *functional* model (`Protocol.lean`):
it reasons about the `encrypt`/`decrypt` functions. T2–T5 instead quantify over
what an adversary *cannot compute*, which needs a *symbolic* model:

  * a term algebra (`STerm`) mirroring the v10 wire format and the idealized
    primitives (A1–A7), and
  * a Dolev-Yao derivability judgment (`Derivable`) describing exactly what the
    adversary can derive from the wire material it observes.

Design note — why the three `…Open` rules are the whole story:
The only derivation rules that can produce a *protected* value (a plaintext, a
data-encryption key, a key-encryption key, a KEM shared secret, or a secret
key) are `gcmOpen`, `hkOpen` and `decOpen`. Each demands the corresponding
unlocking key to already be derivable. This is the symbolic counterpart of the
`IdealCrypto` idealization axioms (A1 KEM key-hiding, A3 signature
unforgeability, A5 AEAD integrity, A6 fresh randomness). Everything else the
adversary can do is public construction, which never reveals a protected value.

`K : STerm → Prop` is the adversary's view: a predicate on terms, `K t` meaning
"the adversary has/knows `t`". (Lean core has no `Set`; `Set α = α → Prop`, so
a predicate is exactly a set.)

Scope of this file: the algebra, the judgment, and the structural lemmas used
by the security theorems. The T2 core theorem is in `Theorems/T2Symbolic.lean`.
-/

import EncryptV10.Model.Basic

namespace EncryptV10

/-! ### Symbolic message algebra -/

/-- Symbolic terms. Constructors mirror the v10 wire format and the idealized
primitives. The protected values are `plain`, the DEK/KEK/shared-secret
positions, and `skKem` (a recipient's ML-KEM secret key). -/
inductive STerm where
  | plain  : Plaintext → STerm            -- a plaintext value
  | gcmCt  : STerm → Iv → STerm → STerm   -- sealed payload: key, iv, plaintext
  | hk     : STerm → Salt → STerm         -- HKDF output (ikm, salt) = the KEK
  | dec    : STerm → STerm → STerm        -- KEM decapsulation (sk, kemCt) = shared secret
  | skKem  : MlKemSecretKey → STerm       -- an ML-KEM secret key
  | skDsa  : MlDsaSecretKey → STerm       -- an ML-DSA secret key
  | salt   : Salt → STerm
  | iv     : Iv → STerm
  | kemCt  : STerm                        -- a KEM ciphertext (public data)
  | pubDsa : MlDsaPublicKey → STerm
  | pubKem : MlKemPublicKey → STerm
  | kid    : KeyId → STerm
  | sig    : Signature → STerm
  | atom   : String → STerm               -- an opaque atomic value (e.g. the DEK)

-- Bring the term constructors into scope by short name. (`salt`/`iv` are left
-- qualified to avoid shadowing the common variable names `salt`/`iv`.)
open STerm (plain gcmCt hk dec skKem kemCt pubDsa pubKem kid sig atom)

/-! ### Dolev-Yao derivability judgment -/

/-- `Derivable K t` — the adversary, with view `K`, can derive the term `t`.

Rules:
  * `input`   — anything in the view is known.
  * `gcmOpen` — open a sealed GCM payload `gcmCt k iv p` to learn `p`, but only
                if the key `k` is itself derivable. (Symbolic A5: AEAD reveals
                its plaintext only to the holder of the key.)
  * `hkOpen`  — compute `hk s slt` (HKDF) once the input key material `s` is
                derivable. (The KEK is a public function of the shared secret.)
  * `decOpen` — decapsulate `dec sk ct` once the secret key `sk` is derivable.
                (Symbolic A1: KEM decapsulation requires the secret key.)

There is deliberately NO rule that constructs a sealed payload, a secret key, or
a plaintext out of thin air: those are exactly the values the security theorems
must show the adversary cannot reach without the corresponding key. -/
inductive Derivable (K : STerm → Prop) : STerm → Prop where
  | input   : ∀ {t}, K t → Derivable K t
  | gcmOpen : ∀ {k iv p}, Derivable K (gcmCt k iv p) → Derivable K k → Derivable K p
  | hkOpen  : ∀ {s slt}, Derivable K s → Derivable K (hk s slt)
  | decOpen : ∀ {sk ct}, Derivable K sk → Derivable K (dec sk ct)

/-! ### Structural lemmas -/

-- The adversary's view, a predicate on terms. Declared here so the structural
-- lemmas below can reference it (the project builds with `autoImplicit := false`).
variable {K : STerm → Prop}

/-- **Key structural lemma.** A sealed GCM ciphertext becomes derivable only by
being present in the adversary's view. No rule constructs a `gcmCt`, and the
nested-plaintext case (a ciphertext whose plaintext is itself a ciphertext) is
excluded by the view containing no nested ciphertexts (`hNoNest`). -/
theorem derivable_gcmCt_mem
    (hNoNest : ∀ {k iv p iv' p'}, ¬ K (gcmCt k iv (gcmCt p iv' p')))
    {t : STerm} (h : Derivable K t) : (∃ k iv p, t = gcmCt k iv p) → K t := by
  induction h with
  | input ht => intro _; exact ht
  | gcmOpen hct hkey ihct ihkey =>
      -- The conclusion plaintext is the term `t`, which the hypothesis says is a
      -- `gcmCt`; so the plaintext is a *nested* ciphertext and the premise
      -- `gcmCt k iv p` (whose membership `ihct` gives) is nested — excluded by
      -- `hNoNest`.
      rename_i k iv p
      intro ht
      obtain ⟨k₀, iv₀, p₀, hc⟩ := ht
      have hmem : K (gcmCt k iv p) := ihct ⟨k, iv, p, rfl⟩
      rw [hc] at hmem
      exact absurd hmem (hNoNest (k := k) (iv := iv) (p := k₀) (iv' := iv₀) (p' := p₀))
  | hkOpen hs ih =>
      intro ht
      obtain ⟨k₀, iv₀, p₀, hc⟩ := ht
      -- `hk s slt = gcmCt k₀ iv₀ p₀` is a constructor mismatch: this case is
      -- impossible, so `cases hc` discharges it (axiom-free).
      cases hc
  | decOpen hs ih =>
      intro ht
      obtain ⟨k₀, iv₀, p₀, hc⟩ := ht
      cases hc

end EncryptV10