/-
Idealized cryptographic primitives for the v10 protocol (security case §4, A1–A7).

`IdealCrypto` bundles:
  * the ideal functions (total and deterministic given their inputs; KEM
    encapsulation takes its fresh randomness as an explicit argument — A6), and
  * two groups of axioms:
      - correctness (`mlDsaSignCorrect`, `mlKemDecapsCorrect`, `aesGcmRoundTrip`):
        functional behaviour only — these are all T1's round-trip uses;
      - idealization (`aesGcmWrongKeyFails`, `aesGcmTamperedFails`,
        `mlKemWrongKeyWrongSecret`, `hkdfSeparates`, `mlDsaPerfectVerify`):
        the failure behaviour of the ideal primitives. These are the
        functional-tier idealizations of AEAD integrity (A5), KEM key-hiding
        (A1) and signature unforgeability (A3); the computational security
        tiers T2–T5 will replace them with the full assumptions.

The fields are hypotheses of the model, not global axioms: every theorem
below is checked relative to `IdealCrypto`, exactly as the security case's
theorems are stated relative to A1–A7.
-/

import EncryptV10.Model.Basic

namespace EncryptV10

structure IdealCrypto where
  -- ML-DSA (signature) primitives
  mlDsaPublic : MlDsaSecretKey → MlDsaPublicKey
  mlDsaSign : MlDsaSecretKey → SignableBody → Signature
  mlDsaVerify : MlDsaPublicKey → SignableBody → Signature → Bool
  -- ML-KEM (key encapsulation) primitives
  mlKemPublic : MlKemSecretKey → MlKemPublicKey
  mlKemEncapsulate : MlKemPublicKey → KemRandomness → KemCiphertext × KemSharedSecret
  mlKemDecapsulate : MlKemSecretKey → KemCiphertext → KemSharedSecret
  -- Key derivation and AEAD
  hkdf : KemSharedSecret → Salt → GcmKey
  aesGcmEncrypt : GcmKey → Iv → Plaintext → Ciphertext
  aesGcmDecrypt : GcmKey → Iv → Ciphertext → Option Plaintext
  -- Correctness axioms (functional; used by T1's round-trip)
  mlDsaSignCorrect :
    ∀ (sk : MlDsaSecretKey) (body : SignableBody),
      mlDsaVerify (mlDsaPublic sk) body (mlDsaSign sk body) = true
  mlKemDecapsCorrect :
    ∀ (sk : MlKemSecretKey) (r : KemRandomness),
      let pair := mlKemEncapsulate (mlKemPublic sk) r
      mlKemDecapsulate sk pair.1 = pair.2
  aesGcmRoundTrip :
    ∀ (k : GcmKey) (iv : Iv) (m : Plaintext),
      aesGcmDecrypt k iv (aesGcmEncrypt k iv m) = some m
  -- Idealization axioms (failure behaviour of the ideal primitives)
  aesGcmWrongKeyFails :
    ∀ (k k' : GcmKey) (iv : Iv) (m : Plaintext),
      k ≠ k' → aesGcmDecrypt k' iv (aesGcmEncrypt k iv m) = none
  aesGcmTamperedFails :
    ∀ (k : GcmKey) (iv : Iv) (m : Plaintext) (ct : Ciphertext),
      ct ≠ aesGcmEncrypt k iv m → aesGcmDecrypt k iv ct = none
  mlKemWrongKeyWrongSecret :
    ∀ (sk sk' : MlKemSecretKey) (r : KemRandomness),
      mlKemPublic sk ≠ mlKemPublic sk' →
      let pair := mlKemEncapsulate (mlKemPublic sk) r
      mlKemDecapsulate sk' pair.1 ≠ pair.2
  hkdfSeparates :
    ∀ (s s' : KemSharedSecret) (salt : Salt),
      s ≠ s' → hkdf s salt ≠ hkdf s' salt
  mlDsaPerfectVerify :
    ∀ (sk : MlDsaSecretKey) (body : SignableBody) (sig' : Signature),
      mlDsaVerify (mlDsaPublic sk) body sig' = true ↔ sig' = mlDsaSign sk body

end EncryptV10
