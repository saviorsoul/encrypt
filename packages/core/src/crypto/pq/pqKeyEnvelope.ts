import { base64ToBytes, bytesToBase64 } from '../../utils/bytes.ts';
import { validateBaseJsonText } from '../../utils/validateBaseJsonText.ts';
import {
  ML_DSA_65_PRIVATE_KEY_BYTES,
  mlDsa65PublicKeyFromPrivateKey,
  type MlDsaPrivateKey,
} from './pqMlDsa.ts';
import {
  ML_KEM_768_PRIVATE_KEY_BYTES,
  mlKem768PublicKeyFromPrivateKey,
  type MlKemPrivateKey,
} from './pqMlKem.ts';
import { mlDsaPublicKeyKeyId } from './pqIdentity.ts';

/**
 * Private key envelope (ADR 0025): one versioned multi-key file holding the
 * ML-DSA-65 + ML-KEM-768 secret keys (no P-256). One artifact serves login and
 * encryption alike; entries are self-describing (`alg`) so future parameter
 * sets can be added without a format change.
 *
 * ```json
 * {
 *   "version": 1,
 *   "keys": {
 *     "mlDsa65": { "alg": "ML-DSA-65", "priv": "<base64 secret key>" },
 *     "mlKem768": { "alg": "ML-KEM-768", "priv": "<base64 secret key>" }
 *   }
 * }
 * ```
 */

export const PRIVATE_KEY_ENVELOPE_VERSION = 1;
export const ML_DSA_65_ENVELOPE_ALG = 'ML-DSA-65';
export const ML_KEM_768_ENVELOPE_ALG = 'ML-KEM-768';

export type PrivateKeyEnvelopeKeyEntry = {
  alg: string;
  /** Secret key, standard Base64. */
  priv: string;
};

export type PrivateKeyEnvelope = {
  version: number;
  keys: {
    mlDsa65: PrivateKeyEnvelopeKeyEntry;
    mlKem768: PrivateKeyEnvelopeKeyEntry;
  };
};

export type PrivateKeyEnvelopeSource = {
  mlDsaPrivateKey: MlDsaPrivateKey;
  mlKemPrivateKey: MlKemPrivateKey;
};

export type ParsePrivateKeyEnvelopeResult =
  | { ok: true; envelope: PrivateKeyEnvelope }
  | { ok: false; error: string };

/** Build the on-disk envelope from freshly generated (or imported) secret keys. */
export function createPrivateKeyEnvelope(
  source: PrivateKeyEnvelopeSource,
): PrivateKeyEnvelope {
  return {
    version: PRIVATE_KEY_ENVELOPE_VERSION,
    keys: {
      mlDsa65: {
        alg: ML_DSA_65_ENVELOPE_ALG,
        priv: bytesToBase64(source.mlDsaPrivateKey),
      },
      mlKem768: {
        alg: ML_KEM_768_ENVELOPE_ALG,
        priv: bytesToBase64(source.mlKemPrivateKey),
      },
    },
  };
}

/** Pretty-printed envelope text for download / safeStorage persistence. */
export function privateKeyEnvelopeToText(envelope: PrivateKeyEnvelope): string {
  return JSON.stringify(envelope, null, 2);
}

function parseEnvelopeKeyEntry(
  value: unknown,
  expectedAlg: string,
  expectedBytes: number,
  label: string,
): MlDsaPrivateKey | MlKemPrivateKey | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const entry = value as Record<string, unknown>;
  if (entry.alg !== expectedAlg) {
    return null;
  }
  if (typeof entry.priv !== 'string' || !entry.priv) {
    return null;
  }
  try {
    const bytes = base64ToBytes(entry.priv);
    if (bytes.length !== expectedBytes) {
      return null;
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Parse + validate envelope text. Detection is simply "top-level `version` +
 * `keys` present" (ADR 0025 §1 — no legacy bare-P-256 shape to dual-read).
 * Throws with a human-readable reason on malformed input.
 */
export function parsePrivateKeyEnvelopeText(text: string): PrivateKeyEnvelope {
  const parsed = tryParsePrivateKeyEnvelopeText(text);
  if (parsed.ok === false) {
    throw new Error(parsed.error);
  }
  return parsed.envelope;
}

export function tryParsePrivateKeyEnvelopeText(
  text: string,
): ParsePrivateKeyEnvelopeResult {
  const base = validateBaseJsonText(text);
  if (base.ok === false) {
    return { ok: false, error: base.error };
  }

  const parsed = base.parsed as Record<string, unknown>;
  if (parsed.version !== PRIVATE_KEY_ENVELOPE_VERSION) {
    return {
      ok: false,
      error: `Unsupported private key envelope version: ${String(parsed.version)} (expected ${PRIVATE_KEY_ENVELOPE_VERSION}).`,
    };
  }

  const keys = parsed.keys;
  if (typeof keys !== 'object' || keys === null || Array.isArray(keys)) {
    return { ok: false, error: 'Private key envelope is missing "keys".' };
  }
  const keyBag = keys as Record<string, unknown>;

  const mlDsaPrivateKey = parseEnvelopeKeyEntry(
    keyBag.mlDsa65,
    ML_DSA_65_ENVELOPE_ALG,
    ML_DSA_65_PRIVATE_KEY_BYTES,
    'mlDsa65',
  ) as MlDsaPrivateKey | null;
  const mlKemPrivateKey = parseEnvelopeKeyEntry(
    keyBag.mlKem768,
    ML_KEM_768_ENVELOPE_ALG,
    ML_KEM_768_PRIVATE_KEY_BYTES,
    'mlKem768',
  ) as MlKemPrivateKey | null;

  if (!mlDsaPrivateKey) {
    return {
      ok: false,
      error: `Private key envelope is missing a valid "${ML_DSA_65_ENVELOPE_ALG}" key (keys.mlDsa65).`,
    };
  }
  if (!mlKemPrivateKey) {
    return {
      ok: false,
      error: `Private key envelope is missing a valid "${ML_KEM_768_ENVELOPE_ALG}" key (keys.mlKem768).`,
    };
  }

  return {
    ok: true,
    envelope: {
      version: PRIVATE_KEY_ENVELOPE_VERSION,
      keys: {
        mlDsa65: {
          alg: ML_DSA_65_ENVELOPE_ALG,
          priv: bytesToBase64(mlDsaPrivateKey),
        },
        mlKem768: {
          alg: ML_KEM_768_ENVELOPE_ALG,
          priv: bytesToBase64(mlKemPrivateKey),
        },
      },
    },
  };
}

/** Envelope secret keys as raw bytes (throws on malformed envelope). */
export function privateKeyEnvelopeKeys(envelope: PrivateKeyEnvelope): {
  mlDsaPrivateKey: MlDsaPrivateKey;
  mlKemPrivateKey: MlKemPrivateKey;
} {
  const mlDsaPrivateKey = base64ToBytes(envelope.keys.mlDsa65.priv);
  const mlKemPrivateKey = base64ToBytes(envelope.keys.mlKem768.priv);
  if (mlDsaPrivateKey.length !== ML_DSA_65_PRIVATE_KEY_BYTES) {
    throw new Error(
      'Private key envelope has a malformed ML-DSA-65 secret key.',
    );
  }
  if (mlKemPrivateKey.length !== ML_KEM_768_PRIVATE_KEY_BYTES) {
    throw new Error(
      'Private key envelope has a malformed ML-KEM-768 secret key.',
    );
  }
  return { mlDsaPrivateKey, mlKemPrivateKey };
}

/**
 * Login keyId (ADR 0025 §3): the ML-DSA public key is recovered from the
 * envelope's secret key and thumbprinted — the envelope alone determines the
 * user's address.
 */
export function privateKeyEnvelopeKeyId(envelope: PrivateKeyEnvelope): string {
  const { mlDsaPrivateKey } = privateKeyEnvelopeKeys(envelope);
  return mlDsaPublicKeyKeyId(mlDsa65PublicKeyFromPrivateKey(mlDsaPrivateKey));
}
