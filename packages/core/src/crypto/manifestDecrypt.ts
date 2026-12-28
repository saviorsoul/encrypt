import { logError } from '../utils/logError.ts';
import { base64ToBytes } from '../utils/bytes.ts';
import type {
  KeyManifestRecipientPayload,
  ManifestCorePayload,
  ManifestEncryptedContentSignableBody,
  ManifestPayload,
  ManifestSignableBody,
} from '../types/manifest.ts';
import { MANIFEST_VERSION, MANIFEST_WRAP } from '../constants/manifest.ts';
import {
  deriveAesGcmKekFromHkdfMaterial,
  importSharedSecretAsHkdfKeyMaterial,
} from '../crypto/manifestEncrypt.ts';
import { manifestKekHkdfInfo } from './kekBinding.ts';
import { verifyManifestSignature } from '../crypto/manifestSign.ts';
import {
  assembleManifestForRecipient,
  parseManifestCorePayload,
} from '../crypto/manifestStorage.ts';
import { parseBaseJsonObjectOrThrow } from '../utils/validateBaseJsonText.ts';
import {
  kemDecapsulate,
  type MlKemCiphertext,
  type MlKemPrivateKey,
  type MlKemSharedSecret,
} from './pq/pqMlKem.ts';
import { mlDsaPublicKeyFromBase64 } from './pq/pqMlDsa.ts';
import { mlDsaPublicKeyKeyId } from './pq/pqIdentity.ts';

export function parseManifestPayload(payloadJson: string): ManifestPayload {
  const parsed = parseBaseJsonObjectOrThrow(payloadJson);
  if (!isManifestPayload(parsed)) {
    throw new Error(validateManifestPayload(parsed) ?? 'Invalid manifest.');
  }
  return parsed;
}

/** Returns an error message when unsupported; `null` when the payload is acceptable. */
export function validateManifestPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return 'Payload must be a JSON object.';
  }

  const manifest = payload as ManifestPayload;
  if (
    manifest.version !== MANIFEST_VERSION ||
    manifest.wrap !== MANIFEST_WRAP
  ) {
    return `Only supported version is ${MANIFEST_VERSION}, wrap: ${MANIFEST_WRAP}.`;
  }

  if (!manifest.senderMlDsaPublicKey) {
    return 'Missing senderMlDsaPublicKey in payload (invalid manifest).';
  }

  if (
    !manifest.encryptedContent?.iv ||
    !manifest.encryptedContent?.ciphertext
  ) {
    return 'Missing encryptedContent iv or ciphertext in payload (invalid manifest).';
  }

  return null;
}

export function isManifestPayload(
  payload: unknown,
): payload is ManifestPayload {
  return validateManifestPayload(payload) === null;
}

/** Stored manifest core: signable body + signature, without inline keyManifest shards. */
export function isManifestCorePayload(
  payload: unknown,
): payload is ManifestCorePayload {
  if (validateManifestPayload(payload) !== null) {
    return false;
  }

  return (
    typeof payload === 'object' &&
    payload !== null &&
    !('keyManifest' in payload)
  );
}

/** ML-DSA-signed manifest fields (excludes keyManifest and senderSignature). */
export function getManifestSignableBody(
  payload: ManifestPayload,
): ManifestSignableBody {
  return {
    version: payload.version,
    wrap: payload.wrap,
    senderMlDsaPublicKey: payload.senderMlDsaPublicKey,
    encryptedContent: payload.encryptedContent,
  };
}

/**
 * Import a v9 ephemeral ECDH public key (JWK).
 *
 * @deprecated v9 mechanism — v10 manifests carry no `ephemeralPublicKey`;
 * key agreement is per-shard ML-KEM encapsulation (ADR 0024). Kept for legacy
 * reference code only.
 */
export async function importSenderEphemeralPublicKey(
  senderAgreementEphemeralPublicJwk: JsonWebKey,
): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'jwk',
    senderAgreementEphemeralPublicJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    [],
  );
}

export function getKeyManifestEntryForRecipient(
  payload: ManifestPayload,
  recipientKeyId: string,
): KeyManifestRecipientPayload {
  const entry = payload.keyManifest[recipientKeyId];
  if (!entry) {
    throw new Error(
      'No key manifest entry for the given recipientKeyId (wrong key pair?).',
    );
  }
  return entry;
}

/**
 * Sender-side `keyId` of a core/signable body (ADR 0027 context binding):
 * SHA-256 thumbprint of the carried ML-DSA-65 public key. Throws when the
 * field is malformed — derivation must never proceed with an unbound context.
 */
function senderKeyIdFromSignableBody(body: ManifestSignableBody): string {
  return mlDsaPublicKeyKeyId(
    mlDsaPublicKeyFromBase64(body.senderMlDsaPublicKey),
  );
}

/**
 * Recover the message DEK from an inline manifest payload (PoC / import flows).
 *
 * Signature change vs v9: the recipient's ECDH `CryptoKey` is replaced by the
 * ML-KEM-768 secret key raw bytes (selected by `recipientKeyId`); the
 * ephemeral agreement public key is gone — the shard's `kemCiphertext` is the
 * key-agreement material (ADR 0024).
 *
 * v10 (ADR 0027): the HKDF context is bound to the sender `keyId` recomputed
 * from the signed core's `senderMlDsaPublicKey`.
 */
export async function decryptDekFromManifestPayload(
  manifestPayloadJson: string,
  recipientKeyId: string,
  mlKemPrivateKey: MlKemPrivateKey,
): Promise<ArrayBuffer> {
  const payload = parseManifestPayload(manifestPayloadJson);
  const entry = getKeyManifestEntryForRecipient(payload, recipientKeyId);
  const { rawDek } = await decryptDekFromManifestEntry(
    entry,
    mlKemPrivateKey,
    senderKeyIdFromSignableBody(payload),
  );
  return rawDek;
}

/** AES-GCM: decrypt encrypted DEK bytes with the per-recipient KEK. */
export async function aesGcmDecryptEncryptedDek(
  kek: CryptoKey,
  iv: Uint8Array,
  encryptedDek: Uint8Array,
): Promise<ArrayBuffer> {
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.slice().buffer },
    kek,
    encryptedDek.slice().buffer,
  );
}

export async function importManifestDek(
  rawDek: ArrayBuffer,
): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    rawDek,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
}

export type ManifestEncryptedContentWire = {
  contentIv: Uint8Array;
  ciphertext: Uint8Array;
};

export function parseEncryptedContentWire(
  encryptedContent: ManifestEncryptedContentSignableBody,
): ManifestEncryptedContentWire {
  return {
    contentIv: base64ToBytes(encryptedContent.iv),
    ciphertext: base64ToBytes(encryptedContent.ciphertext),
  };
}

export function parseEncryptedContentFromPayload(
  payload: ManifestPayload,
): ManifestEncryptedContentWire {
  return parseEncryptedContentWire(payload.encryptedContent);
}

/** Decrypt UTF-8 message body with the recovered DEK. */
export async function aesGcmDecryptManifestBody(
  dek: CryptoKey,
  { contentIv, ciphertext }: ManifestEncryptedContentWire,
): Promise<string> {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: contentIv.slice().buffer },
    dek,
    ciphertext.slice().buffer,
  );
  return new TextDecoder().decode(plain);
}

/**
 * v10: ML-KEM decapsulation of the shard ciphertext → context-bound HKDF
 * (ADR 0027: `info` binds the wrap scheme + sender/recipient keyIds) →
 * AES-GCM decrypt of the encrypted DEK.
 *
 * `senderKeyId` is the wrapping party's address — the message sender for
 * manifest shards, the sharer for share shards (recomputed by callers from
 * the signed core, never taken from unsigned shard material alone).
 *
 * Signature change vs v9: `recipientPrivateKey` (ECDH `CryptoKey`) +
 * `senderAgreementEphemeralPublicJwk` are replaced by the recipient's
 * ML-KEM-768 secret key; the shared secret comes from
 * {@link kemDecapsulate} on the shard's `kemCiphertext` instead of ECDH
 * (ADR 0024). `sharedSecret` is now `Uint8Array` (noble raw bytes).
 *
 * Proposal: `decryptDekFromManifestEntryKem` would describe the v10 flow
 * better; name kept for call-site continuity during the migration.
 */
export async function decryptDekFromManifestEntry(
  entry: KeyManifestRecipientPayload,
  mlKemPrivateKey: MlKemPrivateKey,
  senderKeyId: string,
  extractableKek: boolean = false,
): Promise<{
  rawDek: ArrayBuffer;
  sharedSecret: MlKemSharedSecret;
  hkdfKeyMaterial: CryptoKey;
  kek: CryptoKey;
  hkdfSalt: Uint8Array;
}> {
  const kemCiphertext: MlKemCiphertext = base64ToBytes(entry.kemCiphertext);
  const sharedSecret = kemDecapsulate(kemCiphertext, mlKemPrivateKey);

  const hkdfKeyMaterial =
    await importSharedSecretAsHkdfKeyMaterial(sharedSecret);
  const hkdfSalt = new Uint8Array(base64ToBytes(entry.salt));
  const { kek } = await deriveAesGcmKekFromHkdfMaterial(hkdfKeyMaterial, {
    salt: hkdfSalt,
    info: manifestKekHkdfInfo(senderKeyId, entry.keyId),
    extractable: extractableKek,
    keyUsages: ['decrypt'],
  });

  const iv = base64ToBytes(entry.iv);
  const encryptedDek = base64ToBytes(entry.encryptedDek);
  const rawDek = await aesGcmDecryptEncryptedDek(kek, iv, encryptedDek);

  return {
    rawDek,
    sharedSecret,
    hkdfKeyMaterial,
    kek,
    hkdfSalt,
  };
}

/**
 * Unwrap a manifest shard DEK using a pre-derived shared secret
 * (feed-lab bridge path).
 *
 * v10: accepts the ML-KEM shared secret (`Uint8Array`) as well as a raw
 * `ArrayBuffer`; the derivation is algorithm-agnostic. `senderKeyId` binds
 * the HKDF `info` per ADR 0027 — callers must recompute it from the signed
 * core (sender / sharer), not from shard material.
 */
export async function unwrapRawDekFromManifestEntryWithSharedSecret(
  entry: KeyManifestRecipientPayload,
  sharedSecret: ArrayBuffer | Uint8Array,
  senderKeyId: string,
): Promise<ArrayBuffer> {
  const hkdfKeyMaterial =
    await importSharedSecretAsHkdfKeyMaterial(sharedSecret);
  const hkdfSalt = new Uint8Array(base64ToBytes(entry.salt));
  const { kek } = await deriveAesGcmKekFromHkdfMaterial(hkdfKeyMaterial, {
    salt: hkdfSalt,
    info: manifestKekHkdfInfo(senderKeyId, entry.keyId),
    extractable: false,
    keyUsages: ['decrypt'],
  });
  const iv = base64ToBytes(entry.iv);
  const encryptedDek = base64ToBytes(entry.encryptedDek);
  return aesGcmDecryptEncryptedDek(kek, iv, encryptedDek);
}

/**
 * Recover the DEK from a stored core payload + its key-manifest shard.
 *
 * Signature change vs v9: the recipient's ECDH `CryptoKey` is replaced by the
 * ML-KEM-768 secret key; the core no longer carries `ephemeralPublicKey` —
 * the shard's `kemCiphertext` supplies the key-agreement material.
 *
 * v10 (ADR 0027): the HKDF context is bound to the sender `keyId` recomputed
 * from the stored core's `senderMlDsaPublicKey`.
 */
export async function decryptMessageDekFromCore(
  messageCorePayload: string,
  entry: KeyManifestRecipientPayload,
  mlKemPrivateKey: MlKemPrivateKey,
): Promise<ArrayBuffer> {
  const core = parseManifestCorePayload(messageCorePayload);
  const { rawDek } = await decryptDekFromManifestEntry(
    entry,
    mlKemPrivateKey,
    senderKeyIdFromSignableBody(core),
  );
  return rawDek;
}

export function assembleStoredMessagePayloadFromEntry(
  corePayloadJson: string,
  recipientKeyId: string,
  entry: KeyManifestRecipientPayload,
): string {
  return assembleManifestForRecipient(corePayloadJson, recipientKeyId, entry);
}

/**
 * v10 sender address: SHA-256 thumbprint of the ML-DSA-65 public key carried
 * in the core. Synchronous (noble SHA-256), replacing the v9 async
 * `ecPublicJwkThumbprintSha256`.
 */
export function getSenderKeyIdFromCorePayload(payload: string): string | null {
  try {
    const parsed = parseManifestCorePayload(payload);
    return mlDsaPublicKeyKeyId(
      mlDsaPublicKeyFromBase64(parsed.senderMlDsaPublicKey),
    );
  } catch {
    return null;
  }
}

/**
 * Verify the sender signature, then decrypt the message body.
 *
 * Signature change vs v9: the recipient's ECDH `CryptoKey` is replaced by the
 * ML-KEM-768 secret key; the ephemeral agreement public key is gone (ADR
 * 0024). Parameter order `(payloadJson, mlKemPrivateKey, recipientKeyId)`
 * mirrors the old `(payloadJson, recipientPrivateKey, recipientKeyId)`.
 *
 * v10 (ADR 0027): the HKDF context is bound to the sender `keyId` recomputed
 * from the verified core's `senderMlDsaPublicKey`.
 */
export async function decryptWithManifest(
  payloadJson: string,
  mlKemPrivateKey: MlKemPrivateKey,
  recipientKeyId: string,
): Promise<string> {
  const payload = parseManifestPayload(payloadJson);

  verifyManifestSignature(payload);

  const entry = getKeyManifestEntryForRecipient(payload, recipientKeyId);
  const encryptedContent = parseEncryptedContentFromPayload(payload);

  try {
    const { rawDek } = await decryptDekFromManifestEntry(
      entry,
      mlKemPrivateKey,
      senderKeyIdFromSignableBody(payload),
    );

    const dek = await importManifestDek(rawDek);
    return aesGcmDecryptManifestBody(dek, encryptedContent);
  } catch (e) {
    logError('decryptWithManifest', e, {
      recipientKeyId,
      manifestVersion: payload.version,
      manifestWrap: payload.wrap,
      keyManifestEntryKeyId: entry.keyId,
      hasEncryptedDek: Boolean(entry.encryptedDek),
      keyManifestEntryKeys: Object.keys(entry),
      hasSalt: Boolean(entry.salt),
      hasIv: Boolean(entry.iv),
    });
    const message =
      e instanceof Error
        ? e.message
        : 'No matching manifest entry or wrong private key.';
    throw new Error(`Failed to decrypt: ${message}`, { cause: e });
  }
}
