/-
T1 — Functional correctness (security case §6, FROZEN v1.0, 2026-12-23).

Frozen statement (informal):

  "For every honest encrypt → store → fetch → decrypt run, the recipient identified
  by keyId in the shard recovers the exact plaintext; the ML-DSA signature verifies;
  the version/wrap checks accept v10 records and reject all others. Wrong-key,
  tampered-shard and tampered-signature cases fail closed."

The round-trip theorem uses only the correctness axioms of `IdealCrypto`
(functional behaviour). The fail-closed theorems additionally use the
idealization fields of `IdealCrypto` — the functional-tier stand-ins for A1
(KEM key-hiding), A3 (signature unforgeability) and A5 (AEAD integrity), as
documented in `Crypto.lean`.

Scope: single-recipient pipeline (the frozen T1 quantifies over "the recipient in
R"). Multi-recipient envelopes apply the same pipeline pointwise per shard.
-/

import EncryptV10.Model.Protocol

namespace EncryptV10

variable (c : IdealCrypto)

/-! ### T1.1 — honest round-trip -/

/-- The honest recipient recovers the exact plaintext. -/
theorem t1_honest_roundtrip
    (senderSk : MlDsaSecretKey)
    (recipient : RecipientKeys)
    (recipientSk : MlKemSecretKey)
    (hPub : c.mlKemPublic recipientSk = recipient.mlKemPublicKey)
    (dek : Plaintext) (bodyIv : Iv) (kemRandomness : KemRandomness)
    (salt : Salt) (dekIv : Iv) (plaintext : Plaintext) :
    ∀ out : EncryptedMessage,
      out = encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext →
      decrypt c recipientSk recipient.keyId out.core out.shard = some plaintext := by
  intro out hOut
  subst hOut
  simp only [decrypt]
  -- v10 version/wrap gate passes by construction.
  have hV :
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body.version =
        protocolVersion ∧
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body.wrap =
        envelopeWrap := ⟨rfl, rfl⟩
  rw [dite_eq_left hV]
  -- Shard is addressed to this recipient.
  have hKey :
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.keyId =
        recipient.keyId := rfl
  rw [dite_eq_left hKey]
  -- Signature verifies (mlDsaSignCorrect).
  have hSig :
      c.mlDsaVerify
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body.senderMlDsaPublicKey
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.senderSignature =
        true :=
    c.mlDsaSignCorrect senderSk
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body
  rw [dite_eq_left hSig]
  -- Decapsulation inverts encapsulation under the matching key (mlKemDecapsCorrect).
  have hDec :
      c.mlKemDecapsulate recipientSk
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.kemCiphertext =
        (c.mlKemEncapsulate recipient.mlKemPublicKey kemRandomness).2 := by
    have h1 :
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.kemCiphertext =
          (c.mlKemEncapsulate recipient.mlKemPublicKey kemRandomness).1 := rfl
    rw [h1, ← hPub]
    exact c.mlKemDecapsCorrect recipientSk kemRandomness
  rw [hDec]
  -- DEK unwrap round-trip (aesGcmRoundTrip).
  have hUnwrap :
      c.aesGcmDecrypt
        (c.hkdf (c.mlKemEncapsulate recipient.mlKemPublicKey kemRandomness).2
          (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.salt)
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.iv
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.encryptedDek =
        some dek :=
    c.aesGcmRoundTrip
      (c.hkdf (c.mlKemEncapsulate recipient.mlKemPublicKey kemRandomness).2 salt) dekIv dek
  rw [hUnwrap]
  -- Body decryption round-trip (aesGcmRoundTrip).
  exact c.aesGcmRoundTrip dek
    (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body.encryptedContentIv
    plaintext

#print axioms t1_honest_roundtrip

/-! ### T1.2 — version/wrap rejection -/

/-- Cores that are not v10 are rejected (fail closed). -/
theorem t1_rejects_non_v10_core
    (recipientSk : MlKemSecretKey) (recipientKeyId : KeyId)
    (core : Core) (shard : Shard)
    (hBad : core.body.version ≠ protocolVersion ∨ core.body.wrap ≠ envelopeWrap) :
    decrypt c recipientSk recipientKeyId core shard = none := by
  have hNotValid :
      ¬(core.body.version = protocolVersion ∧ core.body.wrap = envelopeWrap) :=
    fun h =>
      match hBad with
      | Or.inl hne => hne h.1
      | Or.inr hne => hne h.2
  exact dite_eq_right hNotValid

#print axioms t1_rejects_non_v10_core

/-! ### T1.3 — foreign shard rejection -/

/-- A shard addressed to a different keyId is rejected (fail closed). -/
theorem t1_rejects_foreign_shard
    (recipientSk : MlKemSecretKey) (recipientKeyId : KeyId)
    (core : Core) (shard : Shard)
    (hValid : core.body.version = protocolVersion ∧ core.body.wrap = envelopeWrap)
    (hKeyId : shard.keyId ≠ recipientKeyId) :
    decrypt c recipientSk recipientKeyId core shard = none := by
  simp only [decrypt]
  rw [dite_eq_left hValid, dite_eq_right hKeyId]

#print axioms t1_rejects_foreign_shard

/-! ### T1.4 — wrong recipient fails closed -/

/-- Decapsulation with a different recipient's secret key (different public key)
yields the wrong secret; the wrap then fails at the AEAD layer. -/
theorem t1_wrong_recipient_fails_closed
    (senderSk : MlDsaSecretKey) (recipient : RecipientKeys)
    (recipientSk recipientSk' : MlKemSecretKey)
    (hPub : c.mlKemPublic recipientSk = recipient.mlKemPublicKey)
    (hPubNe : c.mlKemPublic recipientSk ≠ c.mlKemPublic recipientSk')
    (dek : Plaintext) (bodyIv : Iv) (kemRandomness : KemRandomness)
    (salt : Salt) (dekIv : Iv) (plaintext : Plaintext) :
    ∀ out : EncryptedMessage,
      out = encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext →
      decrypt c recipientSk' recipient.keyId out.core out.shard = none := by
  intro out hOut
  subst hOut
  simp only [decrypt]
  have hV :
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body.version =
        protocolVersion ∧
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body.wrap =
        envelopeWrap := ⟨rfl, rfl⟩
  rw [dite_eq_left hV]
  have hKey :
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.keyId =
        recipient.keyId := rfl
  rw [dite_eq_left hKey]
  have hSig :
      c.mlDsaVerify
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body.senderMlDsaPublicKey
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.senderSignature =
        true :=
    c.mlDsaSignCorrect senderSk
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body
  rw [dite_eq_left hSig]
  -- Wrong key ⇒ wrong shared secret (mlKemWrongKeyWrongSecret).
  have hDecWrong :
      c.mlKemDecapsulate recipientSk'
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.kemCiphertext ≠
        (c.mlKemEncapsulate recipient.mlKemPublicKey kemRandomness).2 := by
    have h1 :
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.kemCiphertext =
          (c.mlKemEncapsulate recipient.mlKemPublicKey kemRandomness).1 := rfl
    rw [h1, ← hPub]
    exact c.mlKemWrongKeyWrongSecret recipientSk recipientSk' kemRandomness hPubNe
  -- Wrong secret ⇒ wrong KEK (hkdfSeparates).
  have hKEKNe :
      c.hkdf
        (c.mlKemDecapsulate recipientSk'
          (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.kemCiphertext)
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.salt ≠
      c.hkdf (c.mlKemEncapsulate recipient.mlKemPublicKey kemRandomness).2
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.salt :=
    c.hkdfSeparates
      (c.mlKemDecapsulate recipientSk'
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.kemCiphertext)
      (c.mlKemEncapsulate recipient.mlKemPublicKey kemRandomness).2
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.salt
      hDecWrong
  -- Wrong KEK ⇒ AEAD failure (aesGcmWrongKeyFails).
  have hUnwrap :
      c.aesGcmDecrypt
        (c.hkdf
          (c.mlKemDecapsulate recipientSk'
            (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.kemCiphertext)
          (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.salt)
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.iv
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.encryptedDek =
        none :=
    c.aesGcmWrongKeyFails
      (c.hkdf (c.mlKemEncapsulate recipient.mlKemPublicKey kemRandomness).2 salt)
      (c.hkdf
        (c.mlKemDecapsulate recipientSk'
          (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.kemCiphertext)
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.salt)
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.iv
      dek
      (Ne.symm hKEKNe)
  rw [hUnwrap]

#print axioms t1_wrong_recipient_fails_closed

/-! ### T1.5 — tampered shard fails closed -/

/-- A tampered `encryptedDek` fails at the AEAD layer, even for the correct recipient. -/
theorem t1_tampered_shard_fails_closed
    (senderSk : MlDsaSecretKey) (recipient : RecipientKeys)
    (recipientSk : MlKemSecretKey)
    (hPub : c.mlKemPublic recipientSk = recipient.mlKemPublicKey)
    (dek : Plaintext) (bodyIv : Iv) (kemRandomness : KemRandomness)
    (salt : Salt) (dekIv : Iv) (plaintext : Plaintext)
    (badDek : Ciphertext)
    (hTamp :
      badDek ≠
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.encryptedDek) :
    ∀ out : EncryptedMessage,
      out = encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext →
      decrypt c recipientSk recipient.keyId out.core { out.shard with encryptedDek := badDek } =
        none := by
  intro out hOut
  subst hOut
  simp only [decrypt]
  have hV :
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body.version =
        protocolVersion ∧
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body.wrap =
        envelopeWrap := ⟨rfl, rfl⟩
  rw [dite_eq_left hV]
  have hKey :
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.keyId =
        recipient.keyId := rfl
  rw [dite_eq_left hKey]
  have hSig :
      c.mlDsaVerify
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body.senderMlDsaPublicKey
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.senderSignature =
        true :=
    c.mlDsaSignCorrect senderSk
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body
  rw [dite_eq_left hSig]
  -- Correct recipient ⇒ correct secret (mlKemDecapsCorrect).
  have hDec :
      c.mlKemDecapsulate recipientSk
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.kemCiphertext =
        (c.mlKemEncapsulate recipient.mlKemPublicKey kemRandomness).2 := by
    have h1 :
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.kemCiphertext =
          (c.mlKemEncapsulate recipient.mlKemPublicKey kemRandomness).1 := rfl
    rw [h1, ← hPub]
    exact c.mlKemDecapsCorrect recipientSk kemRandomness
  -- Tampered ciphertext fails under the correct key (aesGcmTamperedFails).
  have hUnwrap :
      c.aesGcmDecrypt
        (c.hkdf
          (c.mlKemDecapsulate recipientSk
            (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.kemCiphertext)
          (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.salt)
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.iv
        badDek =
        none := by
    rw [hDec]
    exact c.aesGcmTamperedFails
      (c.hkdf (c.mlKemEncapsulate recipient.mlKemPublicKey kemRandomness).2 salt) dekIv dek badDek
      hTamp
  rw [hUnwrap]

#print axioms t1_tampered_shard_fails_closed

/-! ### T1.6 — tampered signature fails closed -/

/-- A tampered signature is rejected by verification (mlDsaPerfectVerify), fail closed. -/
theorem t1_tampered_signature_fails_closed
    (senderSk : MlDsaSecretKey) (recipient : RecipientKeys)
    (recipientSk : MlKemSecretKey)
    (dek : Plaintext) (bodyIv : Iv) (kemRandomness : KemRandomness)
    (salt : Salt) (dekIv : Iv) (plaintext : Plaintext)
    (badSig : Signature)
    (hTamp :
      badSig ≠
        (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.senderSignature) :
    ∀ out : EncryptedMessage,
      out = encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext →
      decrypt c recipientSk recipient.keyId { out.core with senderSignature := badSig } out.shard =
        none := by
  intro out hOut
  subst hOut
  simp only [decrypt]
  have hV :
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body.version =
        protocolVersion ∧
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body.wrap =
        envelopeWrap := ⟨rfl, rfl⟩
  rw [dite_eq_left hV]
  have hKey :
      (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).shard.keyId =
        recipient.keyId := rfl
  rw [dite_eq_left hKey]
  -- No tampered signature verifies (mlDsaPerfectVerify).
  have hNoSig :
      ¬(c.mlDsaVerify
          (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body.senderMlDsaPublicKey
          (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body
          badSig = true) := by
    intro hVerify
    have hEq :
        badSig =
          c.mlDsaSign senderSk
            (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body :=
      (c.mlDsaPerfectVerify senderSk
          (encrypt c senderSk recipient dek bodyIv kemRandomness salt dekIv plaintext).core.body badSig).mp
        hVerify
    exact hTamp hEq
  rw [dite_eq_right hNoSig]

#print axioms t1_tampered_signature_fails_closed

end EncryptV10
