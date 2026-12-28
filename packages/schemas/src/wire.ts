import { AUTH_NONCE_BYTES } from '@encrypt/core/constants/auth';
import { COMMENT_VERSION, COMMENT_WRAP } from '@encrypt/core/constants/comment';
import {
  AES_GCM_IV_BASE64_LENGTH,
  MAX_CONTENT_CIPHERTEXT_BASE64_LENGTH,
} from '@encrypt/core/constants/contentLimits';
import {
  MANIFEST_VERSION,
  MANIFEST_WRAP,
} from '@encrypt/core/constants/manifest';
import {
  MANIFEST_SHARE_VERSION,
  MANIFEST_SHARE_WRAP,
} from '@encrypt/core/constants/manifestShare';
import {
  EC_P256_COORD_BASE64URL_LENGTH,
  EC_P256_COORD_BASE64URL_PATTERN,
  EC_P256_COORDS_WIRE_TEXT_LENGTH,
  EC_P256_COORDS_WIRE_TEXT_PATTERN,
} from '@encrypt/core/crypto/ecPublicKey';
import { ML_DSA_KEY_ID_BASE64URL_LENGTH } from '@encrypt/core/crypto/pq/pqIdentity';
import {
  ML_DSA_65_PUBLIC_KEY_BYTES,
  ML_DSA_65_SIGNATURE_MAX_BYTES,
} from '@encrypt/core/crypto/pq/pqMlDsa';
import { ML_KEM_768_CIPHERTEXT_BYTES } from '@encrypt/core/crypto/pq/pqMlKem';
import {
  ES256_SIGNATURE_BASE64_LENGTH,
  ES256_SIGNATURE_BASE64_PATTERN,
} from '@encrypt/core/constants/es256';
import {
  DEFAULT_INBOX_LIMIT,
  MAX_BASE64_FIELD_LENGTH,
  MAX_INBOX_LIMIT,
  MAX_SHARE_BATCH_SIZE,
} from './constants.ts';

/** Standard base64 length for a 12-byte auth nonce (no padding). */
export const AUTH_NONCE_WIRE_LENGTH = Math.ceil((AUTH_NONCE_BYTES * 4) / 3);

/** Standard base64 alphabet for a fixed-width 12-byte auth nonce. */
export const AUTH_NONCE_WIRE_PATTERN = `^[A-Za-z0-9+/]{${AUTH_NONCE_WIRE_LENGTH}}$`;

/**
 * Standard base64 length for a fixed-width ML-DSA-65 public key (1952 B →
 * 2604 chars, exactly one '=' pad since 1952 mod 3 = 2).
 */
export const ML_DSA_PUBLIC_KEY_BASE64_LENGTH =
  4 * Math.ceil(ML_DSA_65_PUBLIC_KEY_BYTES / 3);

/** Standard base64 pattern for a fixed-width ML-DSA-65 public key. */
export const ML_DSA_PUBLIC_KEY_BASE64_PATTERN = `^[A-Za-z0-9+/]{${
  ML_DSA_PUBLIC_KEY_BASE64_LENGTH - 1
}}=$`;

/**
 * Max standard base64 length for an ML-DSA-65 signature (3309 B → 4412
 * chars). ML-DSA signatures are variable length (FIPS 204), so only the
 * upper bound is fixed on the wire.
 */
export const ML_DSA_SIGNATURE_BASE64_MAX_LENGTH =
  4 * Math.ceil(ML_DSA_65_SIGNATURE_MAX_BYTES / 3);

/** Base64 alphabet for a variable-length ML-DSA-65 signature (padding optional). */
export const ML_DSA_SIGNATURE_BASE64_PATTERN = '^[A-Za-z0-9+/]+={0,2}$';

/**
 * Standard base64 length for an ML-KEM-768 encapsulation ciphertext
 * (1088 B → 1452 chars, exactly one '=' pad since 1088 mod 3 = 2).
 */
export const ML_KEM_CIPHERTEXT_BASE64_LENGTH =
  4 * Math.ceil(ML_KEM_768_CIPHERTEXT_BYTES / 3);

/** Standard base64 pattern for an ML-KEM-768 encapsulation ciphertext. */
export const ML_KEM_CIPHERTEXT_BASE64_PATTERN = `^[A-Za-z0-9+/]{${
  ML_KEM_CIPHERTEXT_BASE64_LENGTH - 1
}}=$`;

/** `X-Public-Key` header: fixed-width P-256 `x;y` coordinates. */
export const authPublicKeyWireProperty = {
  type: 'string',
  minLength: EC_P256_COORDS_WIRE_TEXT_LENGTH,
  maxLength: EC_P256_COORDS_WIRE_TEXT_LENGTH,
  pattern: EC_P256_COORDS_WIRE_TEXT_PATTERN,
} as const;

export const authNonceWireProperty = {
  type: 'string',
  minLength: AUTH_NONCE_WIRE_LENGTH,
  maxLength: AUTH_NONCE_WIRE_LENGTH,
  pattern: AUTH_NONCE_WIRE_PATTERN,
} as const;

/**
 * Sender key id — base64url SHA-256 thumbprint of the ML-DSA-65 public key
 * (v10 identity addressing, ADR 0024; same 43-char base64url shape as the v9
 * P-256 JWK thumbprint it replaces).
 */
export const keyIdProperty = {
  type: 'string',
  minLength: ML_DSA_KEY_ID_BASE64URL_LENGTH,
  maxLength: ML_DSA_KEY_ID_BASE64URL_LENGTH,
  pattern: '^[A-Za-z0-9_-]+$',
} as const;

/** ES256 (ECDSA P-256 / SHA-256) signature as standard base64 IEEE P1363 (r || s). */
export const es256SignatureProperty = {
  type: 'string',
  minLength: ES256_SIGNATURE_BASE64_LENGTH,
  maxLength: ES256_SIGNATURE_BASE64_LENGTH,
  pattern: ES256_SIGNATURE_BASE64_PATTERN,
} as const;

/** ML-DSA-65 public key as standard base64 (fixed width, FIPS 204). */
export const mlDsaPublicKeyProperty = {
  type: 'string',
  minLength: ML_DSA_PUBLIC_KEY_BASE64_LENGTH,
  maxLength: ML_DSA_PUBLIC_KEY_BASE64_LENGTH,
  pattern: ML_DSA_PUBLIC_KEY_BASE64_PATTERN,
} as const;

/**
 * ML-DSA-65 signature as standard base64 — variable length, capped at the
 * FIPS 204 maximum (3309 B → 4412 chars).
 */
export const mlDsaSignatureProperty = {
  type: 'string',
  minLength: 1,
  maxLength: ML_DSA_SIGNATURE_BASE64_MAX_LENGTH,
  pattern: ML_DSA_SIGNATURE_BASE64_PATTERN,
} as const;

/** ML-KEM-768 encapsulation ciphertext as standard base64 (fixed width). */
export const kemCiphertextProperty = {
  type: 'string',
  minLength: ML_KEM_CIPHERTEXT_BASE64_LENGTH,
  maxLength: ML_KEM_CIPHERTEXT_BASE64_LENGTH,
  pattern: ML_KEM_CIPHERTEXT_BASE64_PATTERN,
} as const;

export const authHeadersWireSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['keyId', 'publicKey', 'timeSlot', 'nonce', 'signature'],
  properties: {
    keyId: keyIdProperty,
    publicKey: authPublicKeyWireProperty,
    timeSlot: { type: 'integer', minimum: 0 },
    nonce: authNonceWireProperty,
    signature: es256SignatureProperty,
  },
} as const;

const ecP256CoordProperty = {
  type: 'string',
  minLength: EC_P256_COORD_BASE64URL_LENGTH,
  maxLength: EC_P256_COORD_BASE64URL_LENGTH,
  pattern: EC_P256_COORD_BASE64URL_PATTERN,
} as const;

const ecPublicJwkProperties = {
  kty: { type: 'string', const: 'EC' },
  crv: { type: 'string', const: 'P-256' },
  x: ecP256CoordProperty,
  y: ecP256CoordProperty,
} as const;

export const ecPublicJwkSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['kty', 'crv', 'x', 'y'],
  properties: ecPublicJwkProperties,
} as const;

export const encryptedContentSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['iv', 'ciphertext'],
  properties: {
    iv: {
      type: 'string',
      minLength: 1,
      maxLength: AES_GCM_IV_BASE64_LENGTH,
    },
    ciphertext: {
      type: 'string',
      minLength: 1,
      maxLength: MAX_CONTENT_CIPHERTEXT_BASE64_LENGTH,
    },
  },
} as const;

export const manifestCoreSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'version',
    'wrap',
    'senderMlDsaPublicKey',
    'encryptedContent',
    'senderSignature',
  ],
  properties: {
    version: { type: 'integer', const: MANIFEST_VERSION },
    wrap: { type: 'string', const: MANIFEST_WRAP },
    senderMlDsaPublicKey: mlDsaPublicKeyProperty,
    encryptedContent: encryptedContentSchema,
    senderSignature: mlDsaSignatureProperty,
  },
} as const;

export const manifestShareWireSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'version',
    'wrap',
    'parentMessageId',
    'sharerMlDsaPublicKey',
    'sharerSignature',
  ],
  properties: {
    version: { type: 'integer', const: MANIFEST_SHARE_VERSION },
    wrap: { type: 'string', const: MANIFEST_SHARE_WRAP },
    parentMessageId: {
      type: 'string',
      minLength: 1,
      maxLength: 64,
    },
    sharerMlDsaPublicKey: mlDsaPublicKeyProperty,
    sharerSignature: mlDsaSignatureProperty,
  },
} as const;

export const keyManifestRecipientSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['keyId', 'kemCiphertext', 'iv', 'salt', 'encryptedDek'],
  properties: {
    keyId: keyIdProperty,
    kemCiphertext: kemCiphertextProperty,
    iv: {
      type: 'string',
      minLength: 1,
      maxLength: MAX_BASE64_FIELD_LENGTH,
    },
    salt: {
      type: 'string',
      minLength: 1,
      maxLength: MAX_BASE64_FIELD_LENGTH,
    },
    encryptedDek: {
      type: 'string',
      minLength: 1,
      maxLength: MAX_BASE64_FIELD_LENGTH,
    },
  },
} as const;

export const keyManifestSchema = {
  type: 'object',
  propertyNames: keyIdProperty,
  additionalProperties: keyManifestRecipientSchema,
  minProperties: 1,
} as const;

export const commentPayloadSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'version',
    'wrap',
    'messageId',
    'senderMlDsaPublicKey',
    'salt',
    'encryptedContent',
    'senderSignature',
  ],
  properties: {
    version: { type: 'integer', const: COMMENT_VERSION },
    wrap: { type: 'string', const: COMMENT_WRAP },
    messageId: { type: 'string', format: 'uuid' },
    senderMlDsaPublicKey: mlDsaPublicKeyProperty,
    salt: {
      type: 'string',
      minLength: 1,
      maxLength: MAX_BASE64_FIELD_LENGTH,
    },
    encryptedContent: encryptedContentSchema,
    senderSignature: mlDsaSignatureProperty,
  },
} as const;

export const createShareRequestSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['share', 'keyManifest'],
  properties: {
    share: manifestShareWireSchema,
    keyManifest: keyManifestSchema,
    messageId: { type: 'string', format: 'uuid' },
    parentMessage: manifestCoreSchema,
  },
} as const;

export const createShareBatchRequestSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['shares'],
  properties: {
    shares: {
      type: 'array',
      minItems: 1,
      maxItems: MAX_SHARE_BATCH_SIZE,
      items: createShareRequestSchema,
    },
  },
} as const;

export const registerUserRequestSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['publicKey'],
  properties: {
    publicKey: ecPublicJwkSchema,
  },
} as const;

export const authChallengeRequestSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['keyId'],
  properties: {
    keyId: keyIdProperty,
  },
} as const;

export const authChallengeResponseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['nonce', 'expiresAt'],
  properties: {
    nonce: {
      type: 'string',
      minLength: AUTH_NONCE_WIRE_LENGTH,
      maxLength: AUTH_NONCE_WIRE_LENGTH,
    },
    expiresAt: { type: 'integer', minimum: 1 },
  },
} as const;

export const createMessageRequestSchema = {
  type: 'object',
  additionalProperties: false,
  stripAfterValidation: ['messageId'],
  required: [
    'version',
    'wrap',
    'senderMlDsaPublicKey',
    'encryptedContent',
    'senderSignature',
    'keyManifest',
  ],
  properties: {
    version: { type: 'integer', const: MANIFEST_VERSION },
    wrap: { type: 'string', const: MANIFEST_WRAP },
    senderMlDsaPublicKey: mlDsaPublicKeyProperty,
    encryptedContent: encryptedContentSchema,
    senderSignature: mlDsaSignatureProperty,
    keyManifest: keyManifestSchema,
    /** Feed copy exports include the source row id; stripped before create. */
    messageId: { type: 'string', format: 'uuid' },
  },
} as const;

export const commentsQuerySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['messageId'],
  properties: {
    messageId: { type: 'string', format: 'uuid' },
  },
} as const;

/** Wire-format inbox query — query string values before coercion/defaults. */
export const inboxQueryWireSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    limit: {
      type: 'string',
      pattern: '^(?:100|[1-9]\\d?)$',
    },
    cursorSortAt: { type: 'string', format: 'date-time' },
    cursorThreadId: { type: 'string', format: 'uuid' },
    sort: {
      type: 'string',
      enum: ['shareTime', 'originalDate', 'lastComment', 'date'],
    },
    order: {
      type: 'string',
      enum: ['asc', 'desc', 'ascending', 'descending'],
    },
  },
  dependentRequired: {
    cursorSortAt: ['cursorThreadId'],
    cursorThreadId: ['cursorSortAt'],
  },
} as const;

export const inboxQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    limit: {
      type: 'integer',
      minimum: 1,
      maximum: MAX_INBOX_LIMIT,
      default: DEFAULT_INBOX_LIMIT,
    },
    cursorSortAt: { type: 'string', format: 'date-time' },
    cursorThreadId: { type: 'string', format: 'uuid' },
    sort: {
      type: 'string',
      enumAliases: { date: 'shareTime' },
      enum: ['shareTime', 'originalDate', 'lastComment'],
      default: 'shareTime',
    },
    order: {
      type: 'string',
      enumAliases: { ascending: 'asc', descending: 'desc' },
      enum: ['asc', 'desc'],
      default: 'desc',
    },
  },
  dependentRequired: {
    cursorSortAt: ['cursorThreadId'],
    cursorThreadId: ['cursorSortAt'],
  },
} as const;

export const authoredMessagesQueryWireSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    limit: {
      type: 'string',
      pattern: '^(?:100|[1-9]\\d?)$',
    },
    cursor: { type: 'string', format: 'uuid' },
    sort: { type: 'string', enum: ['date'] },
    order: {
      type: 'string',
      enum: ['asc', 'desc', 'ascending', 'descending'],
    },
    before: { type: 'string', format: 'date-time' },
  },
} as const;

export const authoredMessagesQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    limit: {
      type: 'integer',
      minimum: 1,
      maximum: MAX_INBOX_LIMIT,
      default: DEFAULT_INBOX_LIMIT,
    },
    cursor: { type: 'string', format: 'uuid' },
    sort: { type: 'string', enum: ['date'], default: 'date' },
    order: {
      type: 'string',
      enumAliases: { ascending: 'asc', descending: 'desc' },
      enum: ['asc', 'desc'],
      default: 'desc',
    },
    before: { type: 'string', format: 'date-time' },
  },
} as const;

export const markMessageHistorySharedBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['friendKeyId'],
  properties: {
    friendKeyId: keyIdProperty,
  },
} as const;

export const friendshipTargetBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['targetKeyId', 'invitationToken'],
  properties: {
    targetKeyId: keyIdProperty,
    invitationToken: { type: 'string', format: 'uuid' },
  },
} as const;

export const friendshipRequesterBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['requesterKeyId'],
  properties: {
    requesterKeyId: keyIdProperty,
  },
} as const;

export const deleteFriendshipBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['friendKeyId'],
  properties: {
    friendKeyId: keyIdProperty,
  },
} as const;

export const muteFriendBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['friendKeyId', 'scope'],
  properties: {
    friendKeyId: keyIdProperty,
    scope: { type: 'string', enum: ['messages', 'shares'] },
  },
} as const;

export const createFriendInvitationBodySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {},
} as const;

export const acceptFriendInvitationBodySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {},
} as const;
