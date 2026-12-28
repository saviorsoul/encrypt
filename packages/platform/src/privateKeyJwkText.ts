import {
  privateKeyEnvelopeToText,
  tryParsePrivateKeyEnvelopeText,
  type PrivateKeyEnvelope,
} from '@encrypt/core/crypto/pq/pqKeyEnvelope';

export type ParsePrivateKeyEnvelopeResult = ReturnType<
  typeof tryParsePrivateKeyEnvelopeText
>;

/**
 * Parse private key file text into an ADR 0025 envelope.
 *
 * Proposal: `parsePrivateKeyEnvelopeText` — the file is now a multi-key
 * envelope, not a bare JWK; the legacy `parsePrivateKeyJwkText` name is gone.
 */
export function parsePrivateKeyEnvelopeText(
  text: string,
): ParsePrivateKeyEnvelopeResult {
  return tryParsePrivateKeyEnvelopeText(text);
}

/** Throwing parse helper for call sites that use exception-based control flow. */
export function readPrivateKeyEnvelopeFromText(
  text: string,
): PrivateKeyEnvelope {
  const parsed = parsePrivateKeyEnvelopeText(text);
  if (parsed.ok === false) {
    throw new Error(parsed.error);
  }
  return parsed.envelope;
}

/** Serialize an envelope for persistence (pretty-printed). */
export function privateKeyEnvelopeText(
  envelope: PrivateKeyEnvelope,
): string {
  return privateKeyEnvelopeToText(envelope);
}