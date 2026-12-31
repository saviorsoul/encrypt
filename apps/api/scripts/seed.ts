import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../src/loadEnv.js';
import {
  generateMlDsa65KeyPair,
  mlDsaPublicKeyToBase64,
} from '@encrypt/core/crypto/pq/pqMlDsa';
import {
  generateMlKem768KeyPair,
  mlKemPublicKeyToBase64,
} from '@encrypt/core/crypto/pq/pqMlKem';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import {
  createPrivateKeyEnvelope,
  privateKeyEnvelopeToText,
  tryParsePrivateKeyEnvelopeText,
} from '@encrypt/core/crypto/pq/pqKeyEnvelope';
import { createSignedBindingCredential } from '@encrypt/core/crypto/pq/pqBindingCredential';
import {
  importUploadedPrivateKeyMaterial,
  type UploadedPrivateKeyMaterial,
} from '@encrypt/core/crypto/privateKeyMaterial';
import { prisma } from '../src/lib/prisma.js';

const DEFAULT_SEED_COUNT = 2000;
const SEED_DEV_KEY_FILENAME = 'seed-user-private-key.json';
const KEYS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../keys',
);
const INSERT_BATCH_SIZE = 500;

type MockUserRecord = {
  keyId: string;
  mlDsaPublicKey: string;
  mlKemPublicKey: string;
  bindingCredential: string;
};

function seedCount(): number {
  const raw = process.env.SEED_USER_COUNT;
  if (!raw) {
    return DEFAULT_SEED_COUNT;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`Invalid SEED_USER_COUNT: ${raw}`);
  }
  return parsed;
}

function generateMockUserRecord(): MockUserRecord {
  const mlDsa = generateMlDsa65KeyPair();
  const mlKem = generateMlKem768KeyPair();
  const keyId = mlDsaPublicKeyKeyId(mlDsa.mlDsaPublicKey);
  const mlKemPublicKey = mlKemPublicKeyToBase64(mlKem.mlKemPublicKey);
  return {
    keyId,
    mlDsaPublicKey: mlDsaPublicKeyToBase64(mlDsa.mlDsaPublicKey),
    mlKemPublicKey,
    bindingCredential: createSignedBindingCredential(
      { keyId, mlKemPublicKey },
      mlDsa.mlDsaPrivateKey,
    ),
  };
}

function generateMockUsers(count: number): MockUserRecord[] {
  return Array.from({ length: count }, () => generateMockUserRecord());
}

async function loadOrGenerateDevMaterial(): Promise<UploadedPrivateKeyMaterial> {
  await mkdir(KEYS_DIR, { recursive: true });
  const keyPath = path.join(KEYS_DIR, SEED_DEV_KEY_FILENAME);

  try {
    const raw = await readFile(keyPath, 'utf8');
    const parsed = tryParsePrivateKeyEnvelopeText(raw);
    if (parsed.ok) {
      console.log(`Reusing dev user private key at ${keyPath}`);
      return importUploadedPrivateKeyMaterial(parsed.envelope);
    }
    console.log(
      `Regenerating dev user private key at ${keyPath} (${parsed.error})`,
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }

  const mlDsa = generateMlDsa65KeyPair();
  const mlKem = generateMlKem768KeyPair();
  const envelope = createPrivateKeyEnvelope({
    mlDsaPrivateKey: mlDsa.mlDsaPrivateKey,
    mlKemPrivateKey: mlKem.mlKemPrivateKey,
  });
  await writeFile(keyPath, `${privateKeyEnvelopeToText(envelope)}\n`, 'utf8');
  console.log(`Wrote dev user private key to ${keyPath}`);
  return importUploadedPrivateKeyMaterial(envelope);
}

async function seedDevUser(): Promise<void> {
  const material = await loadOrGenerateDevMaterial();
  const mlKemPublicKey = mlKemPublicKeyToBase64(material.senderMlKemPublicKey);
  const record = {
    keyId: material.keyId,
    mlDsaPublicKey: mlDsaPublicKeyToBase64(material.senderPublicKey),
    mlKemPublicKey,
    bindingCredential: createSignedBindingCredential(
      { keyId: material.keyId, mlKemPublicKey },
      material.mlDsaSignPrivateKey,
    ),
  };
  await prisma.user.upsert({
    where: { keyId: record.keyId },
    create: { ...record, status: 'active' },
    update: { ...record, status: 'active' },
  });
  console.log(`Dev user ready (keyId: ${record.keyId})`);
}

async function main(): Promise<void> {
  await seedDevUser();

  const total = seedCount();
  console.log(`Seeding ${total} mock users with random v10 PQ keys...`);

  const users = generateMockUsers(total);
  let inserted = 0;

  for (let offset = 0; offset < users.length; offset += INSERT_BATCH_SIZE) {
    const batch = users.slice(offset, offset + INSERT_BATCH_SIZE);
    const result = await prisma.user.createMany({
      data: batch.map((user) => ({ ...user, status: 'active' })),
      skipDuplicates: true,
    });
    inserted += result.count;
    console.log(
      `Inserted ${result.count} users (${Math.min(offset + batch.length, total)}/${total})`,
    );
  }

  console.log(
    `Done. ${inserted} new users inserted (${total - inserted} skipped as duplicates).`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
