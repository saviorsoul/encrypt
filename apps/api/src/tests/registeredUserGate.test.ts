import { afterEach, describe, expect, it, vi } from 'vitest';
import Koa from 'koa';
import bodyParser from 'koa-bodyparser';
import {
  AUTH_HEADER_KEY_ID,
  AUTH_HEADER_NONCE,
  AUTH_HEADER_PUBLIC_KEY,
  AUTH_HEADER_SIGNATURE,
  AUTH_HEADER_TIME_SLOT,
} from '@encrypt/core/constants/auth';
import {
  authHeadersToRecord,
  computeAuthTimeSlot,
  formatAuthPublicKeyWire,
  signAuthProof,
} from '@encrypt/core/crypto/authProof';
import { generateMlDsa65KeyPair } from '@encrypt/core/crypto/pq/pqMlDsa';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import { errorHandler } from '../middleware/errorHandler.js';
import { authenticate } from '../middleware/authenticate.js';
import { registeredApiUnlessPublic } from '../middleware/registeredApiUnlessPublic.js';
import { requireRegisteredUser } from '../middleware/requireRegisteredUser.js';
import {
  createMemoryAuthNonceStore,
  setAuthNonceStoreForTests,
} from '@/contexts/auth/index.js';
import { requestApp } from './requestApp.js';

const userRepoMocks = vi.hoisted(() => ({
  findStatuses: vi.fn(),
}));

vi.mock('@/contexts/users/infrastructure/prismaUserRepository.js', () => ({
  userRepository: userRepoMocks,
}));

function createTestMaterial() {
  const keyPair = generateMlDsa65KeyPair();
  return {
    keyId: mlDsaPublicKeyKeyId(keyPair.mlDsaPublicKey),
    publicKey: keyPair.mlDsaPublicKey,
    signingKey: keyPair.mlDsaPrivateKey,
  };
}

function createRegisteredGateProbeApp(): Koa {
  const app = new Koa();
  app.use(errorHandler());
  app.use(bodyParser());
  app.use(authenticate());
  app.use(registeredApiUnlessPublic(requireRegisteredUser()));
  app.use((ctx) => {
    ctx.body = { ok: true };
  });
  return app;
}

async function mintNonce(keyId: string): Promise<string> {
  const nonceStore = createMemoryAuthNonceStore();
  setAuthNonceStoreForTests(nonceStore);
  const challenge = await nonceStore.getOrMint(keyId);
  return challenge.nonce;
}

type TestMaterial = Awaited<ReturnType<typeof createTestMaterial>>;

function authHeaders(
  material: TestMaterial,
  nonce: string,
  timeSlot: number,
  signature: string,
): Record<string, string> {
  const proof = authHeadersToRecord({
    keyId: material.keyId,
    publicKey: formatAuthPublicKeyWire(material.publicKey),
    timeSlot,
    nonce,
    signature,
  });
  return {
    [AUTH_HEADER_KEY_ID]: proof[AUTH_HEADER_KEY_ID]!,
    [AUTH_HEADER_PUBLIC_KEY]: proof[AUTH_HEADER_PUBLIC_KEY]!,
    [AUTH_HEADER_TIME_SLOT]: proof[AUTH_HEADER_TIME_SLOT]!,
    [AUTH_HEADER_NONCE]: proof[AUTH_HEADER_NONCE]!,
    [AUTH_HEADER_SIGNATURE]: proof[AUTH_HEADER_SIGNATURE]!,
  };
}

async function signedRequest(
  app: Koa,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  material: TestMaterial,
  nonce: string,
  body?: unknown,
) {
  const timeSlot = computeAuthTimeSlot();
  const signature = await signAuthProof(
    material.signingKey,
    material.keyId,
    { timeSlot, nonce },
    { method, path, query: null, body: body ?? null },
  );
  const headers = authHeaders(material, nonce, timeSlot, signature);
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  return requestApp(app, {
    method,
    path,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function authorizedGet(
  app: Koa,
  path: string,
  material: TestMaterial,
  nonce: string,
) {
  return signedRequest(app, 'GET', path, material, nonce);
}

describe('registered user gate middleware', () => {
  afterEach(() => {
    setAuthNonceStoreForTests(null);
    vi.clearAllMocks();
  });

  it('returns 400 for authenticated but unregistered key on protected routes', async () => {
    const app = createRegisteredGateProbeApp();
    const material = createTestMaterial();
    userRepoMocks.findStatuses.mockResolvedValue(new Map());
    const nonce = await mintNonce(material.keyId);

    const response = await authorizedGet(app, '/api/inbox', material, nonce);

    expect(response.status).toBe(400);
    expect(response.body).toContain(`Unknown user keyId: ${material.keyId}`);
  });

  it('returns 403 for authenticated but inactive key on protected routes', async () => {
    const app = createRegisteredGateProbeApp();
    const material = createTestMaterial();
    userRepoMocks.findStatuses.mockResolvedValue(
      new Map([[material.keyId, 'inactive']]),
    );
    const nonce = await mintNonce(material.keyId);

    const response = await authorizedGet(app, '/api/inbox', material, nonce);

    expect(response.status).toBe(403);
    expect(response.body).toContain('This account is inactive.');
  });

  it('allows registered key through protected routes', async () => {
    const app = createRegisteredGateProbeApp();
    const material = createTestMaterial();
    userRepoMocks.findStatuses.mockResolvedValue(
      new Map([[material.keyId, 'active']]),
    );
    const nonce = await mintNonce(material.keyId);

    const response = await authorizedGet(app, '/api/inbox', material, nonce);

    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true });
  });

  it('skips registration gate for invitation accept (auth-only)', async () => {
    const app = createRegisteredGateProbeApp();
    const material = createTestMaterial();
    userRepoMocks.findStatuses.mockResolvedValue(new Map());
    const nonce = await mintNonce(material.keyId);

    const response = await signedRequest(
      app,
      'POST',
      '/api/friend-invitations/test-token/accept',
      material,
      nonce,
      {},
    );

    expect(response.status).toBe(200);
    expect(userRepoMocks.findStatuses).not.toHaveBeenCalled();
  });

  it('skips registration gate for account keys upload (auth-only)', async () => {
    const app = createRegisteredGateProbeApp();
    const material = createTestMaterial();
    userRepoMocks.findStatuses.mockResolvedValue(new Map());
    const nonce = await mintNonce(material.keyId);

    const response = await signedRequest(
      app,
      'POST',
      '/api/account/keys',
      material,
      nonce,
      {},
    );

    expect(response.status).toBe(200);
    expect(userRepoMocks.findStatuses).not.toHaveBeenCalled();
  });

  it('requires a registered user for account erase', async () => {
    const app = createRegisteredGateProbeApp();
    const material = createTestMaterial();
    userRepoMocks.findStatuses.mockResolvedValue(new Map());
    const nonce = await mintNonce(material.keyId);

    const response = await signedRequest(
      app,
      'DELETE',
      '/api/account',
      material,
      nonce,
      {},
    );

    expect(response.status).toBe(400);
    expect(response.body).toContain(`Unknown user keyId: ${material.keyId}`);
    expect(userRepoMocks.findStatuses).toHaveBeenCalled();
  });
});
