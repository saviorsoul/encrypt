/-
The v10 encrypt/decrypt pipeline (single recipient; multi-recipient envelopes are
the pointwise application of the same per-shard pipeline — see README §Scope).

`encrypt` and `decrypt` are total functions over `IdealCrypto`; all fresh randomness
is an explicit input (A6: the theorems quantify over every choice of randomness).
-/

import EncryptV10.Model.Basic
import EncryptV10.Model.Crypto

namespace EncryptV10

/-- Directory entry for one intended recipient (v10 binding-credential fields,
migration plan §8 Phase 3). -/
structure RecipientKeys where
  keyId : KeyId
  mlKemPublicKey : MlKemPublicKey

/-- Output of `encrypt`: the signed core plus the recipient's shard. -/
structure EncryptedMessage where
  core : Core
  shard : Shard

/-- Encrypt a plaintext for one recipient.
Returns the signed core and the recipient's shard. -/
def encrypt
    (c : IdealCrypto)
    (senderSk : MlDsaSecretKey)
    (recipient : RecipientKeys)
    (dek : Plaintext)
    (bodyIv : Iv)
    (kemRandomness : KemRandomness)
    (salt : Salt)
    (dekIv : Iv)
    (plaintext : Plaintext)
    : EncryptedMessage :=
  let pair := c.mlKemEncapsulate recipient.mlKemPublicKey kemRandomness
  let kek := c.hkdf pair.2 salt
  let encryptedDek := c.aesGcmEncrypt kek dekIv dek
  let body : SignableBody :=
    { version := protocolVersion
      wrap := envelopeWrap
      senderMlDsaPublicKey := c.mlDsaPublic senderSk
      encryptedContentIv := bodyIv
      encryptedContentCiphertext := c.aesGcmEncrypt dek bodyIv plaintext }
  let core : Core := { body := body, senderSignature := c.mlDsaSign senderSk body }
  let shard : Shard :=
    { keyId := recipient.keyId
      kemCiphertext := pair.1
      iv := dekIv
      salt := salt
      encryptedDek := encryptedDek }
  { core := core, shard := shard }

/-- Decrypt a core+shard pair for the recipient holding `recipientSk`.
Fails closed (`none`) on: non-v10 version/wrap, shard keyId mismatch, signature
verification failure, or any AEAD/KEM layer failure. -/
def decrypt
    (c : IdealCrypto)
    (recipientSk : MlKemSecretKey)
    (recipientKeyId : KeyId)
    (core : Core)
    (shard : Shard)
    : Option Plaintext :=
  if _hValid : core.body.version = protocolVersion ∧ core.body.wrap = envelopeWrap then
    if _hKey : shard.keyId = recipientKeyId then
      if _hSig : c.mlDsaVerify core.body.senderMlDsaPublicKey core.body core.senderSignature = true then
        let sec := c.mlKemDecapsulate recipientSk shard.kemCiphertext
        let kek := c.hkdf sec shard.salt
        match c.aesGcmDecrypt kek shard.iv shard.encryptedDek with
        | none => none
        | some dek =>
          c.aesGcmDecrypt dek core.body.encryptedContentIv core.body.encryptedContentCiphertext
      else
        none
    else
      none
  else
    none

end EncryptV10
