/-
Symbolic model of the Encrypt v10 protocol — basic wire types.

Security case: `docs/verification/0001-security-case-v10.md` (FROZEN v1.0, 2026-12-23).
This file fixes the wire-level shapes of the message envelope: the signable body,
the core (body + signature), and the recipient shard (RFC 0001 §10 shape, v10 wrap).

All wire material is modelled as abstract byte strings (`String` stand-ins);
equality of these types is the model's notion of identity.
-/

namespace EncryptV10

/-- Protocol version identifier (v10, PQ-only). -/
def protocolVersion : Nat := 10

/-- Envelope wrap identifier (v10: ML-KEM-768 + HKDF-SHA-256 + AES-256-GCM). -/
def envelopeWrap : String := "mlkem768-hkdf-aes"

/-- Model stand-ins for abstract byte strings. -/
abbrev Plaintext := String
abbrev Ciphertext := String
abbrev Signature := String
abbrev MlDsaSecretKey := String
abbrev MlDsaPublicKey := String
abbrev MlKemSecretKey := String
abbrev MlKemPublicKey := String
abbrev KemCiphertext := String
abbrev KemSharedSecret := String
abbrev KemRandomness := String
abbrev GcmKey := String
abbrev Iv := String
abbrev Salt := String
abbrev KeyId := String

/-- The signed core of a v10 message envelope (RFC 0001 §10.1, v10 fields). -/
structure SignableBody where
  version : Nat
  wrap : String
  senderMlDsaPublicKey : MlDsaPublicKey
  encryptedContentIv : Iv
  encryptedContentCiphertext : Ciphertext

/-- Core = signable body + sender signature. -/
structure Core where
  body : SignableBody
  senderSignature : Signature

/-- Recipient shard: KEM ciphertext + wrap parameters for one recipient's DEK copy. -/
structure Shard where
  keyId : KeyId
  kemCiphertext : KemCiphertext
  iv : Iv
  salt : Salt
  encryptedDek : Ciphertext

/-- Envelope validation gate (fail-closed): version and wrap must be v10. -/
def isV10Core (c : Core) : Bool :=
  c.body.version == protocolVersion && c.body.wrap == envelopeWrap

end EncryptV10
