import Router from '@koa/router';
import { API_PATH } from '@/config.js';
import { unauthorized } from '@/lib/httpError.js';
import { validateBody } from '@/middleware/validateBody.js';
import type { AccountKeysBody } from '@/schemas/common.js';
import { handleClearAccount } from '@/contexts/users/application/commands/clearAccount/clearAccount.handler.js';
import { handleRegisterKeys } from '@/contexts/users/application/commands/registerKeys/registerKeys.handler.js';

export function createAccountRouter(): Router {
  const router = new Router({ prefix: API_PATH });

  router.delete('/account', async (ctx) => {
    const keyId = ctx.state.authenticatedKeyId;
    if (!keyId) {
      throw unauthorized('Authentication is required.');
    }
    await handleClearAccount({ keyId });
    ctx.status = 204;
  });

  router.post('/account/keys', validateBody('accountKeysBody'), async (ctx) => {
    const keyId = ctx.state.authenticatedKeyId;
    const mlDsaPublicKey = ctx.state.authenticatedPublicKey;
    if (!keyId || !mlDsaPublicKey) {
      throw unauthorized('Authentication is required.');
    }
    const { mlKemPublicKey, bindingCredential } = ctx.request
      .body as AccountKeysBody;
    await handleRegisterKeys({
      keyId,
      mlDsaPublicKey,
      mlKemPublicKey,
      bindingCredential,
    });
    ctx.status = 204;
  });

  return router;
}
