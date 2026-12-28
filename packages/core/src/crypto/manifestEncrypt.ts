import { bytesToBase64 } from '../utils/bytes.ts';
import { slimEcPublicJwk } from '../crypto/jwkThumbprint.ts';
import {
  HKDF_SALT_LENGTH,
  MANIFEST_VERSION,
  MANIFEST_WRAP,
} from '../constants/manifest.ts';
import { manifestKekHkdfInfo } from './kekBinding.ts';
import { signManifestBody } from '../crypto/manifestSign.ts';
import { kemEncapsulate } from './pq/pqMlKem.ts';
import { mlDsaPublicKeyToBase64, type MlDsaPrivateKey } from './pq/pqMlDsa.ts';
import type { MlKemCiphertext, MlKemSharedSecret } from './pq/pqMlKem.ts';
import type {
  KeyManifestMap,
  KeyManifestRecipientPayload,
  ManifestAssembly,
  ManifestRecipientKeys,
  ManifestSenderIdentity,
} from '../types/manifest.ts';

export type { ManifestRecipientKeys, ManifestSenderIdentity };

/**
 * ECDHE agreement key pair scoped to one manifest (discard `.privateKey` after encrypt completes).
 *
 * @deprecated v9 mechanism — retired by ML-KEM encapsulation (ADR 0024):
 * `ML-KEM.Encaps` is one-way and randomized, so there is no sender-side
 * private key to manage and per-message freshness is inherent. Use
 * {@link encapsulateMlKemForRecipients} instead.
 */
export async function generateManifestEphemeralAgreementKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits', 'deriveKey'],
  );
}

/** Step 1 (ECDH): raw shared secret — same bits the HKDF step imports as key material.
 *
 * @deprecated v9 mechanism — v10 shared secrets come from
 * {@link kemEncapsulate} (ML-KEM-768), not ECDH (ADR 0024).
 */
export async function deriveEcdhSharedSecretBits(
  recipientPublicKey: CryptoKey,
  senderPrivateKey: CryptoKey,
): Promise<ArrayBuffer> {
  return crypto.subtle.deriveBits(
    { name: 'ECDH', public: recipientPublicKey },
    senderPrivateKey,
    256,
  );
}

export type PerRecipientKek = {
  kek: CryptoKey;
  hkdfSalt: Uint8Array<ArrayBuffer>;
};

/**
 * v10 step 2 output: the ML-KEM encapsulation bound to one recipient —
 * ciphertext (goes in the shard) + shared secret (HKDF input).
 */
export type PerRecipientKemEncapsulation = {
  kemCiphertext: MlKemCiphertext;
  kemSharedSecret: MlKemSharedSecret;
};

/** One recipient bound to their ML-KEM ciphertext + KEK + HKDF salt (no parallel arrays). */
export type ManifestRecipientKeysWithKek = ManifestRecipientKeys &
  PerRecipientKek & {
    kemCiphertext: MlKemCiphertext;
  };

/** Import a KEM shared secret as Web Crypto HKDF key material (`deriveKey` base key). */
export async function importSharedSecretAsHkdfKeyMaterial(
  sharedSecret: ArrayBuffer | Uint8Array,
): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    sharedSecret as ArrayBuffer,
    'HKDF',
    false,
    ['deriveKey'],
  );
}

/**
 * HKDF-expand to an AES-GCM key. Caller must supply `salt` explicitly.
 * Use {@link deriveAesGcmKekFromHkdfMaterial} when a random per-operation salt
 * should be generated and returned (manifest DEK encryption path).
 *
 * `info` is **required** (ADR 0027): every derivation must be context-bound —
 * manifest wraps use `manifestKekHkdfInfo` (`crypto/kekBinding.ts`), the
 * comment path uses `COMMENT_HKDF_INFO`. There is no default: an unbound
 * derivation is a compile error, not a silent key-reuse hazard.
 */
export type DeriveAesGcmKeyFromHkdfOptions = {
  info: Uint8Array<ArrayBuffer>;
  extractable?: boolean;
  keyUsages?: KeyUsage[];
};

export async function deriveAesGcmKeyFromHkdfMaterial(
  hkdfKeyMaterial: CryptoKey,
  salt: Uint8Array<ArrayBuffer>,
  options: DeriveAesGcmKeyFromHkdfOptions,
): Promise<CryptoKey> {
  const extractable = options.extractable ?? false;
  const keyUsages = options.keyUsages ?? ['encrypt'];
  const info = options.info;
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: salt.slice().buffer,
      info,
    },
    hkdfKeyMaterial,
    { name: 'AES-GCM', length: 256 },
    extractable,
    keyUsages,
  );
}

/**
 * Random HKDF salt + HKDF-expand to an AES-GCM KEK with **context-bound**
 * `info` (ADR 0027 — manifest wraps use `manifestKekHkdfInfo`; the salt is
 * stored in the manifest on encrypt).
 * `extractable` is true in the step-by-step UI so raw key bytes can be shown; false in one-shot flow.
 */
export type DeriveAesGcmKekOptions = {
  /** Bound derivation context (ADR 0027). Required — no unbound default. */
  info: Uint8Array<ArrayBuffer>;
  /** Omit on encrypt (random salt); required on decrypt (salt from key manifest entry). */
  salt?: Uint8Array<ArrayBuffer>;
  extractable?: boolean;
  keyUsages?: KeyUsage[];
};

export async function deriveAesGcmKekFromHkdfMaterial(
  hkdfKeyMaterial: CryptoKey,
  options: DeriveAesGcmKekOptions,
): Promise<PerRecipientKek> {
  const hkdfSalt =
    options.salt ?? crypto.getRandomValues(new Uint8Array(HKDF_SALT_LENGTH));
  const kek = await deriveAesGcmKeyFromHkdfMaterial(hkdfKeyMaterial, hkdfSalt, {
    info: options.info,
    extractable: options.extractable,
    keyUsages: options.keyUsages,
  });
  return { kek, hkdfSalt };
}

/**
 * Step 2 (HKDF): random salt + context-bound AES-GCM KEK from shared secret
 * (salt matches what is stored in the manifest; `info` binds the wrap context
 * per ADR 0027). Composes `importSharedSecretAsHkdfKeyMaterial` →
 * `deriveAesGcmKekFromHkdfMaterial`.
 *
 * v10: the shared secret is an ML-KEM decapsulation result (one KEM secret —
 * no two-secret concatenation); the function is algorithm-agnostic.
 */
export async function deriveKekFromSharedSecret(
  sharedSecret: ArrayBuffer | Uint8Array,
  options: DeriveAesGcmKekOptions,
): Promise<PerRecipientKek> {
  const hkdfKeyMaterial =
    await importSharedSecretAsHkdfKeyMaterial(sharedSecret);
  return deriveAesGcmKekFromHkdfMaterial(hkdfKeyMaterial, options);
}

/**
 * Serialize a `CryptoKey` for JSON (EC public key: minimal JWK for transfer).
 *
 * @deprecated v9 mechanism — v10 carries raw PQ public-key bytes
 * (Base64 on the wire); recipient/sender keys are no longer exported as JWKs.
 * Kept for reference code and the legacy auth path.
 */
export async function exportCryptoKeyAsJwk(
  key: CryptoKey,
): Promise<JsonWebKey> {
  const jwk = await crypto.subtle.exportKey('jwk', key);
  return slimEcPublicJwk(jwk);
}

export function encryptedContentToSignableBody({
  plaintextIv,
  ciphertext,
}: ManifestEncryptedContent): {
  iv: string;
  ciphertext: string;
} {
  return {
    iv: bytesToBase64(plaintextIv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

/** AES-GCM: encrypt raw DEK bytes with the per-recipient KEK (random 12-byte IV). */
async function aesGcmEncryptDekBytes(
  kek: CryptoKey,
  dekBytes: ArrayBuffer,
): Promise<{ iv: Uint8Array<ArrayBuffer>; encryptedDek: ArrayBuffer }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encryptedDek = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    kek,
    dekBytes,
  );
  return { iv, encryptedDek };
}

async function buildKeyManifestEntryForRecipient(
  rawDek: ArrayBuffer,
  kek: CryptoKey,
  hkdfSalt: Uint8Array<ArrayBuffer>,
  keyId: string,
  kemCiphertext: MlKemCiphertext,
): Promise<KeyManifestRecipientPayload> {
  const { iv, encryptedDek } = await aesGcmEncryptDekBytes(kek, rawDek);

  return {
    keyId,
    kemCiphertext: bytesToBase64(kemCiphertext),
    iv: bytesToBase64(iv),
    salt: bytesToBase64(hkdfSalt),
    encryptedDek: bytesToBase64(new Uint8Array(encryptedDek)),
  };
}

export type ManifestDek = {
  dek: CryptoKey;
  rawDek: ArrayBuffer;
};

/** Random AES-GCM DEK — encrypts the UTF-8 message into `encryptedContent`; raw bytes are encrypted per recipient in `keyManifest`. */
export async function generateManifestDek(): Promise<ManifestDek> {
  const dek = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt'],
  );
  const rawDek = await crypto.subtle.exportKey('raw', dek);
  return { dek, rawDek };
}

export type ManifestEncryptedContent = {
  plaintextIv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
};

/** Random IV + AES-GCM ciphertext for the manifest message body (`encryptedContent`). */
export async function aesGcmEncryptManifestBody(
  dek: CryptoKey,
  plaintext: string,
): Promise<ManifestEncryptedContent> {
  const plaintextIv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: plaintextIv },
    dek,
    new TextEncoder().encode(plaintext),
  );
  return { plaintextIv, ciphertext };
}

/**
 * v10 step 2: ML-KEM-768 encapsulation per recipient — one
 * `Encaps(recipient.mlKemPublicKey)` each, yielding a fresh ciphertext +
 * shared secret (randomized, so per-message freshness is inherent).
 *
 * Replaces the v9 ephemeral-ECDH step: the sender holds no private key that
 * pairs with the recipient's public key, so recipient-only shard binding is
 * inherent (ADR 0024 / migration plan §6.2).
 *
 * Proposal: `kemEncapsulateForRecipients` — kept as-is for step-UI continuity.
 */
export function encapsulateMlKemForRecipients(
  recipients: ManifestRecipientKeys[],
): Array<ManifestRecipientKeys & PerRecipientKemEncapsulation> {
  return recipients.map((r) => ({
    ...r,
    ...kemEncapsulate(r.mlKemPublicKey),
  }));
}

/**
 * v10 step 2: ML-KEM encapsulation per recipient → context-bound HKDF →
 * AES-GCM KEK, carrying each recipient's `kemCiphertext` for the shard. Use
 * the encapsulated secrets from {@link encapsulateMlKemForRecipients} when the
 * step-by-step flow needs the ciphertext + secret separated (steps 2–4); this
 * one-shot composition is for {@link encryptWithManifest} and share re-wraps.
 *
 * `senderKeyId` binds every KEK's `info` to the wrapping party (ADR 0027):
 * the message sender for manifest wraps, the sharer for share re-wraps.
 *
 * Proposal: rename to `derivePerRecipientKekFromKem` — the v9 name implied an
 * ECDH agreement key pair parameter, which v10 no longer has.
 */
export async function derivePerRecipientKek(
  recipients: ManifestRecipientKeys[],
  senderKeyId: string,
): Promise<ManifestRecipientKeysWithKek[]> {
  const encapsulations = encapsulateMlKemForRecipients(recipients);
  return Promise.all(
    encapsulations.map(async (r) => {
      const perRecipientKek = await deriveKekFromSharedSecret(
        r.kemSharedSecret,
        { info: manifestKekHkdfInfo(senderKeyId, r.keyId) },
      );
      return {
        keyId: r.keyId,
        mlKemPublicKey: r.mlKemPublicKey,
        kemCiphertext: r.kemCiphertext,
        ...perRecipientKek,
      };
    }),
  );
}

/**
 * Encrypt the DEK for each recipient using pre-derived KEKs + HKDF salts +
 * ML-KEM ciphertexts (e.g. step-by-step UI).
 */
export async function encryptManifestWithPerRecipientKek(
  recipientsWithKek: ManifestRecipientKeysWithKek[],
  { rawDek }: Pick<ManifestDek, 'rawDek'>,
): Promise<KeyManifestMap> {
  return Object.fromEntries(
    await Promise.all(
      recipientsWithKek.map(async (r) => {
        const { kek, hkdfSalt, kemCiphertext, keyId } = r;
        const entry = await buildKeyManifestEntryForRecipient(
          rawDek,
          kek,
          hkdfSalt,
          keyId,
          kemCiphertext,
        );
        return [keyId, entry] as const;
      }),
    ),
  );
}

/**
 * Build the v10 manifest assembly (step-by-step step 6; signing starts in step 7).
 *
 * Signature change vs v9: the ephemeral agreement public key is gone (ML-KEM
 * replaces ephemeral ECDH); the sender key is the ML-DSA-65 public key raw
 * bytes carried as `senderMlDsaPublicKey` (Base64) on the wire.
 */
export async function buildManifestAssembly(
  senderMlDsaPublicKey: Uint8Array,
  encryptedContent: ManifestEncryptedContent,
  keyManifest: KeyManifestMap,
): Promise<ManifestAssembly> {
  return {
    version: MANIFEST_VERSION,
    wrap: MANIFEST_WRAP,
    senderMlDsaPublicKey: mlDsaPublicKeyToBase64(senderMlDsaPublicKey),
    encryptedContent: encryptedContentToSignableBody(encryptedContent),
    keyManifest,
  };
}

/**
 * Assemble wire-format manifest JSON from pre-derived crypto material.
 *
 * Signature change vs v9: ephemeral agreement public key removed; signing key
 * is the ML-DSA-65 secret key (raw bytes).
 */
export async function buildManifestPayload(
  senderMlDsaPublicKey: Uint8Array,
  senderSigningPrivateKey: MlDsaPrivateKey,
  encryptedContent: ManifestEncryptedContent,
  keyManifest: KeyManifestMap,
): Promise<string> {
  const assembly = await buildManifestAssembly(
    senderMlDsaPublicKey,
    encryptedContent,
    keyManifest,
  );

  const senderSignature = signManifestBody(senderSigningPrivateKey, assembly);

  return JSON.stringify({ senderSignature, ...assembly });
}

/**
 * Key manifest recipients including the sender (self-shard), so they can
 * decrypt their own copy later.
 *
 * Signature change vs v9: the sender is a full v10 identity
 * ({@link ManifestSenderIdentity} — ML-DSA + ML-KEM public keys + keyId)
 * instead of an ECDH `CryptoKey`.
 */
export async function recipientsIncludingSender(
  recipients: ManifestRecipientKeys[],
  sender: ManifestSenderIdentity,
): Promise<ManifestRecipientKeys[]> {
  if (recipients.some((recipient) => recipient.keyId === sender.keyId)) {
    return recipients;
  }
  return [
    ...recipients,
    {
      keyId: sender.keyId,
      mlKemPublicKey: sender.mlKemPublicKey,
    },
  ];
}

/**
 * Key manifest: one AES-GCM ciphertext of the message + per-recipient
 * ML-KEM encapsulation and encrypted DEK in the key manifest.
 * The sender is always included so they can decrypt their own copy later.
 *
 * Signature change vs v10/v9: `senderPublicKey` (ECDH CryptoKey) +
 * `senderSigningPrivateKey` (ES256 CryptoKey) are replaced by the sender's v10
 * identity ({@link ManifestSenderIdentity}) and ML-DSA-65 secret key bytes.
 */
export async function encryptWithManifest(
  plaintext: string,
  recipients: ManifestRecipientKeys[],
  sender: ManifestSenderIdentity,
  senderSigningPrivateKey: MlDsaPrivateKey,
): Promise<string> {
  const allRecipients = await recipientsIncludingSender(recipients, sender);
  const recipientsWithKek = await derivePerRecipientKek(
    allRecipients,
    sender.keyId,
  );
  const dekMaterial = await generateManifestDek();
  const encryptedContent = await aesGcmEncryptManifestBody(
    dekMaterial.dek,
    plaintext,
  );
  const keyManifest = await encryptManifestWithPerRecipientKek(
    recipientsWithKek,
    dekMaterial,
  );
  return buildManifestPayload(
    sender.mlDsaPublicKey,
    senderSigningPrivateKey,
    encryptedContent,
    keyManifest,
  );
}
