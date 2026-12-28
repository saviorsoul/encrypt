import type { Middleware } from 'koa';
import { mlDsaPublicKeyFromBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import { forbidden, unauthorized } from '../lib/httpError.js';

function readBodyPath(body: unknown, path: string): unknown {
  if (!path) {
    return body;
  }

  let current: unknown = body;
  for (const segment of path.split('.')) {
    if (
      current === null ||
      typeof current !== 'object' ||
      !(segment in (current as Record<string, unknown>))
    ) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

type RequireAuthenticatedSignerOptions = {
  bodyPath?: string;
  /** Body field carrying the signer's ML-DSA-65 public key (standard base64). */
  publicKeyField: string;
};

/**
 * Bind encrypted-payload identity to API caller identity.
 *
 * Recomputes the sender keyId — the base64url SHA-256 thumbprint of the
 * ML-DSA-65 public key carried in `publicKeyField` (v10 identity addressing,
 * ADR 0024) — and compares it to ctx.state.authenticatedKeyId set by
 * authenticate().
 *
 * Does not verify senderSignature — use verifySignature for that.
 * Not used on plaintext routes (friendships, inbox reads, etc.).
 */
export function requireAuthenticatedSigner(
  options: RequireAuthenticatedSignerOptions,
): Middleware {
  const bodyPath = options.bodyPath ?? '';

  return async (ctx, next) => {
    const authenticatedKeyId = ctx.state.authenticatedKeyId;
    if (!authenticatedKeyId) {
      throw unauthorized('Authentication is required.');
    }

    const payload = readBodyPath(ctx.request.body, bodyPath);
    if (payload === null || typeof payload !== 'object') {
      throw forbidden('Missing signed payload for sender binding.');
    }

    const signerPublicKeyB64 = (payload as Record<string, unknown>)[
      options.publicKeyField
    ];
    if (typeof signerPublicKeyB64 !== 'string' || !signerPublicKeyB64) {
      throw forbidden(`Missing ${options.publicKeyField} for sender binding.`);
    }

    let signerKeyId: string;
    try {
      signerKeyId = mlDsaPublicKeyKeyId(
        mlDsaPublicKeyFromBase64(signerPublicKeyB64),
      );
    } catch {
      throw forbidden(`Invalid ${options.publicKeyField} for sender binding.`);
    }

    if (signerKeyId !== authenticatedKeyId) {
      throw forbidden('Payload signer does not match authenticated keyId.');
    }

    await next();
  };
}
