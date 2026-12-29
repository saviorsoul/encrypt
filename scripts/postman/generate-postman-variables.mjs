#!/usr/bin/env node
/**
 * Regenerates the post-quantum fixtures as a Postman **environment** file
 * (encrypt-api-v10.postman_environment.json — gitignored, never committed:
 * it contains private keys).
 *
 * Generates fresh ML-DSA-65 / ML-KEM-768 key material, builds sample v10
 * request bodies (message, share+parent, comment), signs them with the repo's
 * own core signing code, self-verifies the signatures against core's verifiers,
 * and writes the environment file. Import it into Postman alongside the
 * collection (environment variables override same-named collection variables).
 *
 * Usage: node scripts/postman/generate-postman-variables.mjs
 *
 * Requires Node >= 24 (type stripping imports packages/core TypeScript sources
 * directly — the generator uses core's canonical signing logic, so fixtures
 * can never drift from server verification rules).
 */

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const environmentPath = join(here, 'encrypt-api-v10.postman_environment.json');
// Stable ID so re-importing after a regeneration updates the same Postman
// environment instead of creating a duplicate.
const ENVIRONMENT_ID = '47a5c4e3-3eb5-467d-919e-acf57aabb4e5';

// Core imports (TypeScript sources via Node type stripping).
const { generateMlDsa65KeyPair, mlDsaPublicKeyToBase64 } =
  await import('../../packages/core/src/crypto/pq/pqMlDsa.ts');
const { generateMlKem768KeyPair, kemEncapsulate, mlKemPublicKeyToBase64 } =
  await import('../../packages/core/src/crypto/pq/pqMlKem.ts');
const { mlDsaPublicKeyKeyId } =
  await import('../../packages/core/src/crypto/pq/pqIdentity.ts');
const { bytesToBase64 } =
  await import('../../packages/core/src/utils/bytes.ts');
const { signCanonicalBodyWithMlDsa, verifyManifestSignature } =
  await import('../../packages/core/src/crypto/manifestSign.ts');
const { verifyManifestShareSignature } =
  await import('../../packages/core/src/crypto/manifestShare.ts');
const { verifyCommentSignature } =
  await import('../../packages/core/src/crypto/commentCrypto.ts');
const { createSignedBindingCredential, verifySignedBindingCredential } =
  await import('../../packages/core/src/crypto/pq/pqBindingCredential.ts');

// Wire constants must match what the server schemas enforce.
const MANIFEST_VERSION = 10;
const MANIFEST_WRAP = 'mlkem768-hkdf-aes';
const MANIFEST_SHARE_VERSION = 2;
const MANIFEST_SHARE_WRAP = 'manifest-share-v2';
const COMMENT_VERSION = 2;
const COMMENT_WRAP = 'message-bound-aes';

// Fixed fake crypto material for the fixtures (valid base64 shapes only —
// the server stores these opaquely; nothing here is real key material).
const IV = 'AAAAAAAAAAAA';
const CIPHERTEXT = 'QWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo';
const PARENT_CIPHERTEXT = 'cGFyZW50LW1lc3NhZ2UtY2lwaGVydGV4dC1idGQ';
const COMMENT_CIPHERTEXT = 'Y29tbWVudC1jaXBoZXJ0ZXh0LWJ0ZA';
const SHARD_SALT = 'c2hhcmQtc2FsdA';
const ENCRYPTED_DEK = 'ZW5jcnlwdGVkLWRlaw';
const COMMENT_SALT = 'Y29tbWVudC1zYWx0';

// --- 1. Key material ---------------------------------------------------------

const mlDsaKeyPair = generateMlDsa65KeyPair();
const mlDsaPublicKeyB64 = mlDsaPublicKeyToBase64(mlDsaKeyPair.mlDsaPublicKey);
const mlDsaPrivateKeyB64 = bytesToBase64(mlDsaKeyPair.mlDsaPrivateKey);
const senderKeyId = mlDsaPublicKeyKeyId(mlDsaKeyPair.mlDsaPublicKey);

const mlKemKeyPair = generateMlKem768KeyPair();
const mlKemPublicKeyB64 = mlKemPublicKeyToBase64(mlKemKeyPair.mlKemPublicKey);
const mlKemPrivateKeyB64 = bytesToBase64(mlKemKeyPair.mlKemPrivateKey);
const { kemCiphertext: kemCiphertextBytes } = kemEncapsulate(
  mlKemKeyPair.mlKemPublicKey,
);
const kemCiphertextB64 = bytesToBase64(kemCiphertextBytes);

// Binding credential (ADR 0028): ML-DSA-65 signature over the canonical
// { keyId, mlKemPublicKey } payload — the registration body's proof of
// KEM-key ownership.
const bindingCredential = createSignedBindingCredential(
  { keyId: senderKeyId, mlKemPublicKey: mlKemPublicKeyB64 },
  mlDsaKeyPair.mlDsaPrivateKey,
);

const sign = (signableBody) =>
  signCanonicalBodyWithMlDsa(mlDsaKeyPair.mlDsaPrivateKey, signableBody);

// Second identity (friend) — the counterparty for the Phase 4 key-distribution
// surfaces: friendship / request / public-invitation responses must carry this
// key record, and folder 50 exercises the full B-registers → friendship flow.
const friendMlDsaKeyPair = generateMlDsa65KeyPair();
const friendMlDsaPublicKeyB64 = mlDsaPublicKeyToBase64(
  friendMlDsaKeyPair.mlDsaPublicKey,
);
const friendMlDsaPrivateKeyB64 = bytesToBase64(
  friendMlDsaKeyPair.mlDsaPrivateKey,
);
const friendKeyId = mlDsaPublicKeyKeyId(friendMlDsaKeyPair.mlDsaPublicKey);

const friendMlKemKeyPair = generateMlKem768KeyPair();
const friendMlKemPublicKeyB64 = mlKemPublicKeyToBase64(
  friendMlKemKeyPair.mlKemPublicKey,
);
const friendMlKemPrivateKeyB64 = bytesToBase64(
  friendMlKemKeyPair.mlKemPrivateKey,
);

const friendBindingCredential = createSignedBindingCredential(
  { keyId: friendKeyId, mlKemPublicKey: friendMlKemPublicKeyB64 },
  friendMlDsaKeyPair.mlDsaPrivateKey,
);

// --- 2. Sample bodies (signed with core's canonical signable builders) --------

const keyManifest = {
  [senderKeyId]: {
    keyId: senderKeyId,
    kemCiphertext: kemCiphertextB64,
    iv: IV,
    salt: SHARD_SALT,
    encryptedDek: ENCRYPTED_DEK,
  },
};

// Message: manifest core signable = {version, wrap, senderMlDsaPublicKey,
// encryptedContent} in that fixed order (manifestSignableBodyForSigning).
const messageSignable = {
  version: MANIFEST_VERSION,
  wrap: MANIFEST_WRAP,
  senderMlDsaPublicKey: mlDsaPublicKeyB64,
  encryptedContent: { iv: IV, ciphertext: CIPHERTEXT },
};
const sampleMessageBody = {
  ...messageSignable,
  senderSignature: sign(messageSignable),
  keyManifest,
};

// Share: share signable = {version, wrap, parentMessageId, sharerMlDsaPublicKey}.
// Includes a signed parentMessage core payload so the repository can self-host
// the parent on a fresh database.
const parentMessageId = randomUUID();
const shareSignable = {
  version: MANIFEST_SHARE_VERSION,
  wrap: MANIFEST_SHARE_WRAP,
  parentMessageId,
  sharerMlDsaPublicKey: mlDsaPublicKeyB64,
};
const parentSignable = {
  version: MANIFEST_VERSION,
  wrap: MANIFEST_WRAP,
  senderMlDsaPublicKey: mlDsaPublicKeyB64,
  encryptedContent: { iv: IV, ciphertext: PARENT_CIPHERTEXT },
};
const sampleShareBody = {
  share: { ...shareSignable, sharerSignature: sign(shareSignable) },
  keyManifest,
  parentMessage: { ...parentSignable, senderSignature: sign(parentSignable) },
};

// Comment: signable = entire payload minus senderSignature, serialized in the
// body's field order (the server spreads the received payload). Field order
// below is the canonical order (buildCommentSignableBody).
const commentMessageId = randomUUID();
const commentSignable = {
  version: COMMENT_VERSION,
  wrap: COMMENT_WRAP,
  messageId: commentMessageId,
  senderMlDsaPublicKey: mlDsaPublicKeyB64,
  salt: COMMENT_SALT,
  encryptedContent: { iv: IV, ciphertext: COMMENT_CIPHERTEXT },
};
const sampleCommentBody = {
  ...commentSignable,
  senderSignature: sign(commentSignable),
};

// --- 3. Self-verify against core's verifiers ----------------------------------

verifyManifestSignature(sampleMessageBody);
verifyManifestShareSignature(sampleShareBody.share);
verifyManifestSignature(sampleShareBody.parentMessage);
verifyCommentSignature(sampleCommentBody);
verifySignedBindingCredential(
  bindingCredential,
  { keyId: senderKeyId, mlKemPublicKey: mlKemPublicKeyB64 },
  mlDsaKeyPair.mlDsaPublicKey,
);
verifySignedBindingCredential(
  friendBindingCredential,
  { keyId: friendKeyId, mlKemPublicKey: friendMlKemPublicKeyB64 },
  friendMlDsaKeyPair.mlDsaPublicKey,
);
console.log('fixtures verified against core ML-DSA verifiers ✓');

// --- 4. Write the Postman environment file --------------------------------------

const values = {
  generatedAt: new Date().toISOString(),
  mlDsaPublicKey: mlDsaPublicKeyB64,
  mlDsaPrivateKey: mlDsaPrivateKeyB64,
  mlKemPublicKey: mlKemPublicKeyB64,
  mlKemPrivateKey: mlKemPrivateKeyB64,
  kemCiphertext: kemCiphertextB64,
  senderKeyId,
  bindingCredential,
  accountKeysBody: JSON.stringify({
    mlKemPublicKey: mlKemPublicKeyB64,
    bindingCredential,
  }),
  friendMlDsaPublicKey: friendMlDsaPublicKeyB64,
  friendMlDsaPrivateKey: friendMlDsaPrivateKeyB64,
  friendMlKemPublicKey: friendMlKemPublicKeyB64,
  friendMlKemPrivateKey: friendMlKemPrivateKeyB64,
  friendKeyId,
  friendBindingCredential,
  friendAccountKeysBody: JSON.stringify({
    mlKemPublicKey: friendMlKemPublicKeyB64,
    bindingCredential: friendBindingCredential,
  }),
  sampleMessageBody: JSON.stringify(sampleMessageBody),
  sampleShareBody: JSON.stringify(sampleShareBody),
  sampleCommentBody: JSON.stringify(sampleCommentBody),
};

// Private keys are typed "secret" so Postman masks them in the UI. The whole
// file is gitignored — fixture material never enters version control.
const SECRET_VARIABLES = new Set([
  'mlDsaPrivateKey',
  'mlKemPrivateKey',
  'friendMlDsaPrivateKey',
  'friendMlKemPrivateKey',
]);

const environment = {
  id: ENVIRONMENT_ID,
  name: 'Encrypt API v10 — local fixtures',
  values: Object.entries(values).map(([key, value]) => ({
    key,
    value,
    type: SECRET_VARIABLES.has(key) ? 'secret' : 'default',
    enabled: true,
  })),
  _postman_variable_scope: 'environment',
  _postman_exported_at: new Date().toISOString(),
  _postman_exported_using: 'scripts/postman/generate-postman-variables.mjs',
};

writeFileSync(
  environmentPath,
  `${JSON.stringify(environment, null, 2)}\n`,
  'utf8',
);

console.log(
  `wrote ${environment.values.length} variables to ${environmentPath.split('/').pop()} (gitignored — import into Postman)`,
);
console.log(`  senderKeyId=${senderKeyId}`);
console.log(`  friendKeyId=${friendKeyId}`);
console.log(
  `  mlDsaPublicKey length=${mlDsaPublicKeyB64.length} (expect 2604)`,
);
console.log(`  kemCiphertext length=${kemCiphertextB64.length} (expect 1452)`);
console.log(
  `  bindingCredential length=${bindingCredential.length} (expect 4412)`,
);
