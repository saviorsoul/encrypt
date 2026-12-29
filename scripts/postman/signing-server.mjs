#!/usr/bin/env node
/**
 * Local signing helper for the Postman collection — removes the manual
 * copy-paste of auth variables (and the ~30 s time-slot race).
 *
 * A pre-request script attached to the authenticated requests POSTs the
 * request's { url, method, body } here at send time. This server then:
 *   1. mints a fresh single-use nonce from the running API (/auth/challenge),
 *   2. computes the current auth time slot,
 *   3. signs with the fixture ML-DSA key using the repo's own core code,
 *   4. returns the five auth header values.
 * The script sets them as X-* headers, so the signature is always fresh.
 *
 * Usage:
 *   node scripts/postman/signing-server.mjs [--port 7788] [--api-url http://localhost:3000/api]
 *
 * Requires Node >= 24 (type stripping imports packages/core TypeScript sources).
 */

import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const environmentPath = join(here, 'encrypt-api-v10.postman_environment.json');

const {
  buildAuthRequestDescriptorFromParts,
  signAuthProof,
  computeAuthTimeSlot,
} = await import('../../packages/core/src/crypto/authProof.ts');
const { base64ToBytes } =
  await import('../../packages/core/src/utils/bytes.ts');
const { mlDsaPublicKeyKeyId } =
  await import('../../packages/core/src/crypto/pq/pqIdentity.ts');
const { verifySignedBindingCredential } =
  await import('../../packages/core/src/crypto/pq/pqBindingCredential.ts');

// --- args ----------------------------------------------------------------------

const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
}
const port = Number(arg('--port', process.env.SIGNING_PORT ?? '7788'));
const apiUrl = arg('--api-url', 'http://localhost:3000/api');

// --- fixtures (single source of truth: the generated environment file) -----------

let environment;
try {
  environment = JSON.parse(readFileSync(environmentPath, 'utf8'));
} catch {
  console.error(
    `environment file not found at ${environmentPath} — run: node scripts/postman/generate-postman-variables.mjs`,
  );
  process.exit(2);
}
const variables = Object.fromEntries(
  (environment.values ?? []).map((v) => [v.key, v.value]),
);

const mlDsaPublicKeyB64 = variables.mlDsaPublicKey;
const mlDsaPrivateKeyB64 = variables.mlDsaPrivateKey;
const senderKeyId = variables.senderKeyId;
if (!mlDsaPublicKeyB64 || !mlDsaPrivateKeyB64 || !senderKeyId) {
  console.error(
    'environment fixture variables are empty — run: node scripts/postman/generate-postman-variables.mjs',
  );
  process.exit(2);
}

const signingKey = base64ToBytes(mlDsaPrivateKeyB64);
const derivedKeyId = mlDsaPublicKeyKeyId(base64ToBytes(mlDsaPublicKeyB64));
if (derivedKeyId !== senderKeyId) {
  console.error(
    `fixture mismatch: senderKeyId (${senderKeyId}) != thumbprint of mlDsaPublicKey (${derivedKeyId})`,
  );
  process.exit(2);
}

// Optional second identity (friend) — folder 50 signs its registration and
// friendship requests as this key. Missing fixtures simply make
// identity:'friend' fail loudly instead of blocking startup.
const friendMlDsaPublicKeyB64 = variables.friendMlDsaPublicKey ?? '';
const friendMlDsaPrivateKeyB64 = variables.friendMlDsaPrivateKey ?? '';
const friendKeyId = variables.friendKeyId ?? '';
const friendEnabled = Boolean(
  friendMlDsaPublicKeyB64 && friendMlDsaPrivateKeyB64 && friendKeyId,
);
const friendSigningKey = friendEnabled
  ? base64ToBytes(friendMlDsaPrivateKeyB64)
  : null;
if (friendEnabled) {
  const derivedFriendKeyId = mlDsaPublicKeyKeyId(
    base64ToBytes(friendMlDsaPublicKeyB64),
  );
  if (derivedFriendKeyId !== friendKeyId) {
    console.error(
      `fixture mismatch: friendKeyId (${friendKeyId}) != thumbprint of friendMlDsaPublicKey (${derivedFriendKeyId})`,
    );
    process.exit(2);
  }
}

// --- server ----------------------------------------------------------------------

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

const server = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'POST' && req.url === '/verify') {
    let verifyPayload;
    try {
      verifyPayload = JSON.parse(await readBody(req));
    } catch {
      return sendJson(res, 400, { error: 'invalid JSON body' });
    }
    const { keyId, mlDsaPublicKey, mlKemPublicKey, bindingCredential } =
      verifyPayload ?? {};
    if (!keyId || !mlDsaPublicKey || !mlKemPublicKey || !bindingCredential) {
      return sendJson(res, 400, {
        error:
          'keyId, mlDsaPublicKey, mlKemPublicKey and bindingCredential are required',
      });
    }
    try {
      verifySignedBindingCredential(
        bindingCredential,
        { keyId, mlKemPublicKey },
        base64ToBytes(mlDsaPublicKey),
      );
      return sendJson(res, 200, { valid: true, keyId });
    } catch (error) {
      return sendJson(res, 400, {
        valid: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (req.method !== 'POST' || req.url !== '/sign') {
    return sendJson(res, 404, { error: 'not found' });
  }

  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch {
    return sendJson(res, 400, { error: 'invalid JSON body' });
  }

  const { url, method, body, identity } = payload ?? {};
  if (!url || !method) {
    return sendJson(res, 400, { error: 'url and method are required' });
  }
  if (
    identity !== undefined &&
    identity !== 'sender' &&
    identity !== 'friend'
  ) {
    return sendJson(res, 400, {
      error: "identity must be 'sender' or 'friend'",
    });
  }
  const useFriend = identity === 'friend';
  if (useFriend && !friendEnabled) {
    return sendJson(res, 400, {
      error:
        'friend fixture variables are empty — run: node scripts/postman/generate-postman-variables.mjs',
    });
  }
  const signKeyId = useFriend ? friendKeyId : senderKeyId;
  const signPublicKeyB64 = useFriend
    ? friendMlDsaPublicKeyB64
    : mlDsaPublicKeyB64;
  const signPrivateKey = useFriend ? friendSigningKey : signingKey;

  try {
    // Fresh single-use nonce from the running API.
    const challengeRes = await fetch(`${apiUrl}/auth/challenge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ keyId: signKeyId }),
    });
    if (!challengeRes.ok) {
      return sendJson(res, 502, {
        error: `challenge failed: HTTP ${challengeRes.status} — is the API running at ${apiUrl}?`,
      });
    }
    const { nonce } = await challengeRes.json();

    const timeSlot = computeAuthTimeSlot();
    const descriptor = buildAuthRequestDescriptorFromParts(
      method,
      url,
      body ?? undefined,
    );
    const signature = await signAuthProof(
      signPrivateKey,
      signKeyId,
      { timeSlot, nonce },
      descriptor,
    );

    sendJson(res, 200, {
      keyId: signKeyId,
      publicKey: signPublicKeyB64,
      timeSlot,
      nonce,
      signature,
    });
  } catch (error) {
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : String(error),
    });
  }
});

server.listen(port, () => {
  console.log(`signing helper listening on http://localhost:${port}`);
  console.log(`  POST /sign   — sender keyId: ${senderKeyId}`);
  console.log(
    friendEnabled
      ? `                friend keyId:  ${friendKeyId} (identity: 'friend')`
      : '                (no friend fixture — run generate-postman-variables.mjs for folder 50)',
  );
  console.log('  POST /verify — binding-credential verification');
  console.log(`  nonces from:   ${apiUrl}`);
  console.log(
    '  (pre-request scripts call POST /sign { url, method, body, identity? })',
  );
});
