import { parsePrivateKeyEnvelopeText } from '@/crypto/privateKeyFile.ts';
import type { PrivateKeyEnvelope } from '@encrypt/core/crypto/pq/pqKeyEnvelope';
import {
  parsePublicKeyMaterialText,
  type PublicKeyMaterial,
} from '@encrypt/core/crypto/pq/pqPublicKeyMaterial';
import { parseManifestPayloadText } from '@/utils/parseManifestPayloadText.ts';
import { validateBaseJsonText } from '@/utils/validateBaseJsonText.ts';
import { validateImportJsonText } from '@/utils/readImportJsonFile.ts';

/**
 * External JSON classification for v10 artifacts (ADR 0024 / 0025):
 * - private key: ADR 0025 envelope (`version` + `keys.mlDsa65`/`mlKem768`)
 * - public key: `PublicKeyMaterial` (`keyId` + both public keys)
 * - message: import payload or manifest v10
 *
 * Proposal: rename to `classifyExternalV10Json` — the v9 classifier keyed on
 * EC JWK shapes (`kty`/`x`/`y`), which no longer occur in v10 files.
 */
export type ClassifiedExternalJson =
  | { kind: 'message'; text: string }
  | { kind: 'privateKey'; text: string; envelope: PrivateKeyEnvelope }
  | { kind: 'publicKey'; text: string; material: PublicKeyMaterial }
  | { kind: 'invalid'; error: string };

function isPrivateKeyEnvelopeRoot(parsed: Record<string, unknown>): boolean {
  return (
    typeof parsed.version === 'number' &&
    typeof parsed.keys === 'object' &&
    parsed.keys !== null
  );
}

function isPublicKeyMaterialRoot(parsed: Record<string, unknown>): boolean {
  return (
    typeof parsed.keyId === 'string' &&
    typeof parsed.mlDsaPublicKey === 'string' &&
    typeof parsed.mlKemPublicKey === 'string'
  );
}

function isLegacyEcJwkRoot(parsed: Record<string, unknown>): boolean {
  return (
    parsed.kty === 'EC' ||
    (typeof parsed.x === 'string' && typeof parsed.y === 'string')
  );
}

/**
 * Detect whether external JSON is an encrypted message, a private key
 * envelope, or public key material. All inputs must pass base JSON
 * validation first.
 */
export function classifyExternalJsonText(text: string): ClassifiedExternalJson {
  const base = validateBaseJsonText(text);
  if (base.ok === false) {
    return { kind: 'invalid', error: base.error };
  }

  const parsed = base.parsed as Record<string, unknown>;

  if (isPrivateKeyEnvelopeRoot(parsed)) {
    const envelope = parsePrivateKeyEnvelopeText(base.text);
    if (envelope.ok === false) {
      return { kind: 'invalid', error: envelope.error };
    }
    return { kind: 'privateKey', text: base.text, envelope: envelope.envelope };
  }

  if (isPublicKeyMaterialRoot(parsed)) {
    const material = parsePublicKeyMaterialText(base.text);
    if (material.ok === false) {
      return { kind: 'invalid', error: material.error };
    }
    return { kind: 'publicKey', text: base.text, material: material.material };
  }

  if (isLegacyEcJwkRoot(parsed)) {
    return {
      kind: 'invalid',
      error:
        'Legacy P-256 key files are not supported anymore. Use a v10 private key envelope or public key material file.',
    };
  }

  const message = validateImportJsonText(base.text);
  if (message.ok) {
    return { kind: 'message', text: message.text };
  }

  const manifest = parseManifestPayloadText(base.text);
  if (manifest.ok) {
    return { kind: 'message', text: base.text };
  }

  if (message.ok === false) {
    return { kind: 'invalid', error: message.error };
  }

  return { kind: 'invalid', error: 'Unrecognized JSON file.' };
}
