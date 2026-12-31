import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { generateMlDsa65KeyPair } from '@encrypt/core/crypto/pq/pqMlDsa';
import { generateMlKem768KeyPair } from '@encrypt/core/crypto/pq/pqMlKem';
import {
  createPrivateKeyEnvelope,
  parsePrivateKeyEnvelopeText,
  privateKeyEnvelopeToText,
} from '@encrypt/core/crypto/pq/pqKeyEnvelope';
import {
  importUploadedPrivateKeyMaterial,
  type UploadedPrivateKeyMaterial,
} from '@encrypt/core/crypto/privateKeyMaterial';

export type TestKeyMaterial = UploadedPrivateKeyMaterial;

export type TestPrivateKeyFile = {
  filePath: string;
  keyId: string;
  material: TestKeyMaterial;
};

function generateTestKeyEnvelope() {
  const mlDsa = generateMlDsa65KeyPair();
  const mlKem = generateMlKem768KeyPair();
  return createPrivateKeyEnvelope({
    mlDsaPrivateKey: mlDsa.mlDsaPrivateKey,
    mlKemPrivateKey: mlKem.mlKemPrivateKey,
  });
}

export async function generateTestKeyMaterial(): Promise<TestKeyMaterial> {
  return importUploadedPrivateKeyMaterial(generateTestKeyEnvelope());
}

export async function loadTestKeyMaterialFromFile(
  filePath: string,
): Promise<TestKeyMaterial> {
  const raw = await readFile(filePath, 'utf8');
  return importUploadedPrivateKeyMaterial(parsePrivateKeyEnvelopeText(raw));
}

export async function writePrivateKeyFileAt(
  filePath: string,
): Promise<TestPrivateKeyFile> {
  const envelope = generateTestKeyEnvelope();
  const material = importUploadedPrivateKeyMaterial(envelope);
  await writeFile(filePath, `${privateKeyEnvelopeToText(envelope)}\n`, 'utf8');
  return { filePath, keyId: material.keyId, material };
}

export async function writeTestPrivateKeyFile(): Promise<TestPrivateKeyFile> {
  const dir = await mkdtemp(path.join(tmpdir(), 'feed-lab-e2e-'));
  const filePath = path.join(dir, 'test-private-key.json');
  return writePrivateKeyFileAt(filePath);
}
