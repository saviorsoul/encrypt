import type { Middleware } from 'koa';
import { mlDsaPublicKeyFromBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import { verifyManifestShareSignature } from '@encrypt/core/crypto/manifestShare';
import type { CreateShareBatchRequest } from '@/schemas/common.js';
import { badRequest, forbidden, unauthorized } from '@/lib/httpError.js';

export function requireBatchShareSigner(): Middleware {
  return async (ctx, next) => {
    const authenticatedKeyId = ctx.state.authenticatedKeyId;
    if (!authenticatedKeyId) {
      throw unauthorized('Authentication is required.');
    }

    const body = ctx.request.body as CreateShareBatchRequest;
    if (!Array.isArray(body.shares) || body.shares.length === 0) {
      throw badRequest('shares must be a non-empty array.');
    }

    for (const item of body.shares) {
      const share = item.share as {
        sharerMlDsaPublicKey?: string;
      };
      if (!share?.sharerMlDsaPublicKey) {
        throw forbidden('Missing sharerMlDsaPublicKey for sender binding.');
      }

      let signerKeyId: string;
      try {
        signerKeyId = mlDsaPublicKeyKeyId(
          mlDsaPublicKeyFromBase64(share.sharerMlDsaPublicKey),
        );
      } catch {
        throw forbidden('Invalid sharerMlDsaPublicKey for sender binding.');
      }
      if (signerKeyId !== authenticatedKeyId) {
        throw forbidden('Payload signer does not match authenticated keyId.');
      }

      try {
        await verifyManifestShareSignature(
          share as Parameters<typeof verifyManifestShareSignature>[0],
        );
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : 'Signature verification failed.';
        throw badRequest(message);
      }
    }

    await next();
  };
}
