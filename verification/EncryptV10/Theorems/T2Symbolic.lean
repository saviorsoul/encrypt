/-
T2 — server-side confidentiality (symbolic / Dolev-Yao tier).

Security case: `docs/verification/0001-security-case-v10.md` §6 (FROZEN v1.0).
Claim scoped to the passive-server adversary (substitution degrades to an
availability loss only); Byzantine senders are out of scope for T2.

The adversary's view is `K : STerm → Prop`. The theorem shows the message
plaintext is *not* derivable: any derivation would have to run the key chain
backwards, bottoming out at the recipient's ML-KEM secret key `skR`, which the
hypotheses keep out of the view.

The proof is a chain of five inversions of `Derivable`:

    plain m  ─gcmOpen/hUBody→  dek  ─gcmOpen/hUWrapped→  kek
            ─hkOpen→  secret  ─decOpen→  skR  ─input→  contradiction

The structural hypotheses capture the wire format:
  * `hUBody` / `hUWrapped` — the only sealed payload encrypting the message is
    under the DEK; the only one encrypting the DEK is under the KEK (uniqueness).
  * `hNoKeyCt` — no sealed payload encrypts a key-chain value (KEK, secret, skR).
  * `hNoNest` — the view contains no nested ciphertext (used by the structural
    lemma `derivable_gcmCt_mem`).
-/

import EncryptV10.Model.Symbolic

namespace EncryptV10

open STerm (plain gcmCt hk dec skKem kemCt pubDsa pubKem kid sig atom)

theorem t2_server_confidentiality_symbolic
    {K : STerm → Prop}
    {m : Plaintext} {saltV : String} {kemCtV : STerm} {dekName : String}
    {skR : MlKemSecretKey} {secret : STerm}
    (hSecretDef : secret = dec (skKem skR) kemCtV)
    (hPlain : ¬ K (plain m))
    (hDek : ¬ K (atom dekName))
    (hKek : ¬ K (hk secret saltV))
    (hSecret : ¬ K secret)
    (hSk : ¬ K (skKem skR))
    (hNoNest : ∀ {k iv p iv' p'}, ¬ K (gcmCt k iv (gcmCt p iv' p')))
    (hUBody : ∀ {k iv}, K (gcmCt k iv (plain m)) → k = atom dekName)
    (hUWrapped : ∀ {k iv}, K (gcmCt k iv (atom dekName)) → k = hk secret saltV)
    (hNoKeyCt : ∀ {k iv},
      ¬ K (gcmCt k iv (hk secret saltV)) ∧
      ¬ K (gcmCt k iv secret) ∧
      ¬ K (gcmCt k iv (skKem skR)))
    : ¬ Derivable K (plain m) := by
  intro hDer
  -- Step 1: a derivable plaintext must have come from a sealed payload whose key
  -- is the DEK (uniqueness `hUBody`), so the DEK is derivable.
  have h1 : Derivable K (atom dekName) := by
    cases hDer with
    | input hIn => exact absurd hIn hPlain
    | gcmOpen hct hkey =>
        rename_i k iv
        have hmem : K (gcmCt k iv (plain m)) :=
          derivable_gcmCt_mem hNoNest hct ⟨k, iv, plain m, rfl⟩
        have hkeq : k = atom dekName := hUBody hmem
        rw [← hkeq]
        exact hkey
  -- Step 2: a derivable DEK must have come from a sealed payload whose key is
  -- the KEK (uniqueness `hUWrapped`), so the KEK is derivable.
  have h2 : Derivable K (hk secret saltV) := by
    cases h1 with
    | input hIn => exact absurd hIn hDek
    | gcmOpen hct hkey =>
        rename_i k iv
        have hmem : K (gcmCt k iv (atom dekName)) :=
          derivable_gcmCt_mem hNoNest hct ⟨k, iv, atom dekName, rfl⟩
        have hkeq : k = hk secret saltV := hUWrapped hmem
        rw [← hkeq]
        exact hkey
  -- Step 3: the KEK is an HKDF output, so its input key material (`secret`) is
  -- derivable. (The gcmOpen case is excluded by `hNoKeyCt`.)
  have h3 : Derivable K secret := by
    cases h2 with
    | input hIn => exact absurd hIn hKek
    | hkOpen hsDer =>
        exact hsDer
    | gcmOpen hct hkey =>
        rename_i k iv
        have hmem : K (gcmCt k iv (hk secret saltV)) :=
          derivable_gcmCt_mem hNoNest hct ⟨k, iv, hk secret saltV, rfl⟩
        exact absurd hmem (hNoKeyCt (k := k) (iv := iv)).1
  -- Step 4: `secret` is the KEM decapsulation `dec (skKem skR) kemCtV`, so the
  -- secret key `skKem skR` is derivable. (The gcmOpen case is excluded by
  -- `hNoKeyCt`.)
  have h4 : Derivable K (skKem skR) := by
    have h3' : Derivable K (dec (skKem skR) kemCtV) := by
      rw [← hSecretDef]
      exact h3
    cases h3' with
    | input hIn =>
        have hKsecret : K secret := by
          rw [hSecretDef]
          exact hIn
        exact absurd hKsecret hSecret
    | decOpen hsDer =>
        exact hsDer
    | gcmOpen hct hkey =>
        rename_i k iv
        have hmem : K (gcmCt k iv (dec (skKem skR) kemCtV)) :=
          derivable_gcmCt_mem hNoNest hct ⟨k, iv, dec (skKem skR) kemCtV, rfl⟩
        rw [hSecretDef.symm] at hmem
        exact absurd hmem (hNoKeyCt (k := k) (iv := iv)).2.1
  -- Step 5: the secret key is not in the view (`hSk`) and no rule produces it,
  -- so this is the contradiction.
  cases h4 with
  | input hIn => exact absurd hIn hSk
  | gcmOpen hct hkey =>
      rename_i k iv
      have hmem : K (gcmCt k iv (skKem skR)) :=
        derivable_gcmCt_mem hNoNest hct ⟨k, iv, skKem skR, rfl⟩
      exact absurd hmem (hNoKeyCt (k := k) (iv := iv)).2.2

#print axioms t2_server_confidentiality_symbolic

end EncryptV10
