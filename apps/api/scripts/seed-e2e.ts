import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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
import { seedFriendship } from './seed-friendship.js';

const E2E_INVITER_KEY_FILENAME = 'e2e-inviter-private-key.json';
const E2E_ORPHAN_FRIEND_PUBLIC_FILENAME = 'e2e-orphan-friend-public.json';
const KEYS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../keys',
);

type OrphanFriendRecord = {
  keyId: string;
  mlDsaPublicKey: string;
  mlKemPublicKey: string;
  bindingCredential: string;
};

async function loadOrGenerateInviterMaterial(): Promise<UploadedPrivateKeyMaterial> {
  await mkdir(KEYS_DIR, { recursive: true });
  const keyPath = path.join(KEYS_DIR, E2E_INVITER_KEY_FILENAME);

  try {
    const raw = await readFile(keyPath, 'utf8');
    const parsed = tryParsePrivateKeyEnvelopeText(raw);
    if (parsed.ok) {
      console.log(`Reusing e2e inviter private key at ${keyPath}`);
      return importUploadedPrivateKeyMaterial(parsed.envelope);
    }
    console.log(
      `Regenerating e2e inviter private key at ${keyPath} (${parsed.error})`,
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
  console.log(`Wrote e2e inviter private key to ${keyPath}`);
  return importUploadedPrivateKeyMaterial(envelope);
}

async function upsertUser(record: {
  keyId: string;
  mlDsaPublicKey: string;
  mlKemPublicKey: string;
  bindingCredential: string;
}): Promise<void> {
  await prisma.user.upsert({
    where: { keyId: record.keyId },
    create: { ...record, status: 'active' },
    update: { ...record, status: 'active' },
  });
}

async function seedE2eOrphanFriend(): Promise<string> {
  await mkdir(KEYS_DIR, { recursive: true });
  const keyPath = path.join(KEYS_DIR, E2E_ORPHAN_FRIEND_PUBLIC_FILENAME);

  let record: OrphanFriendRecord | null = null;
  try {
    const parsed = JSON.parse(
      await readFile(keyPath, 'utf8'),
    ) as Partial<OrphanFriendRecord>;
    if (
      typeof parsed.keyId === 'string' &&
      typeof parsed.mlDsaPublicKey === 'string' &&
      typeof parsed.mlKemPublicKey === 'string' &&
      typeof parsed.bindingCredential === 'string'
    ) {
      record = parsed as OrphanFriendRecord;
      console.log(`Reusing e2e orphan friend public key at ${keyPath}`);
    } else {
      console.log(
        `Regenerating e2e orphan friend public key at ${keyPath} (unrecognized format)`,
      );
    }
  } catch {
    // Missing, unreadable, or stale (pre-v10) file — regenerate below.
  }
  if (!record) {
    const mlDsa = generateMlDsa65KeyPair();
    const mlKem = generateMlKem768KeyPair();
    const mlKemPublicKey = mlKemPublicKeyToBase64(mlKem.mlKemPublicKey);
    record = {
      keyId: mlDsaPublicKeyKeyId(mlDsa.mlDsaPublicKey),
      mlDsaPublicKey: mlDsaPublicKeyToBase64(mlDsa.mlDsaPublicKey),
      mlKemPublicKey,
      bindingCredential: createSignedBindingCredential(
        { keyId: mlDsaPublicKeyKeyId(mlDsa.mlDsaPublicKey), mlKemPublicKey },
        mlDsa.mlDsaPrivateKey,
      ),
    };
    await writeFile(keyPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    console.log(`Wrote e2e orphan friend public key to ${keyPath}`);
  }

  await upsertUser(record);
  console.log(`E2e orphan friend ready (keyId: ${record.keyId})`);
  return record.keyId;
}

export async function seedE2eInviter(): Promise<string> {
  const material = await loadOrGenerateInviterMaterial();
  const mlKemPublicKey = mlKemPublicKeyToBase64(material.senderMlKemPublicKey);
  await upsertUser({
    keyId: material.keyId,
    mlDsaPublicKey: mlDsaPublicKeyToBase64(material.senderPublicKey),
    mlKemPublicKey,
    bindingCredential: createSignedBindingCredential(
      { keyId: material.keyId, mlKemPublicKey },
      material.mlDsaSignPrivateKey,
    ),
  });

  const orphanFriendKeyId = await seedE2eOrphanFriend();
  await seedFriendship(material.keyId, orphanFriendKeyId);
  console.log(
    `E2e inviter ready (keyId: ${material.keyId}) with orphan friend ${orphanFriendKeyId}`,
  );
  return material.keyId;
}

async function main(): Promise<void> {
  await seedE2eInviter();
}

const isMainModule =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  main()
    .catch((error) => {
      console.error(error);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
