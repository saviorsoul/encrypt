import { unlink } from 'node:fs/promises';
import '@api/loadEnv.js';
import { prisma } from '@api/lib/prisma.ts';
import { deleteUsers } from './e2eDbSeed.ts';
import { REGISTERED_IDENTITY_PRIVATE_KEY_PATH } from './e2eKeysPath.ts';
import {
  loadTestKeyMaterialFromFile,
  type TestPrivateKeyFile,
} from './testKeys.ts';

export async function isRegisteredIdentitySeeded(): Promise<boolean> {
  try {
    const material = await loadTestKeyMaterialFromFile(
      REGISTERED_IDENTITY_PRIVATE_KEY_PATH,
    );
    const user = await prisma.user.findUnique({
      where: { keyId: material.keyId },
      select: { keyId: true },
    });
    return user != null;
  } catch {
    return false;
  }
}

export async function loadRegisteredIdentity(): Promise<TestPrivateKeyFile | null> {
  try {
    const material = await loadTestKeyMaterialFromFile(
      REGISTERED_IDENTITY_PRIVATE_KEY_PATH,
    );
    return {
      filePath: REGISTERED_IDENTITY_PRIVATE_KEY_PATH,
      keyId: material.keyId,
      material,
    };
  } catch {
    return null;
  }
}

export async function clearRegisteredIdentity(): Promise<void> {
  try {
    await unlink(REGISTERED_IDENTITY_PRIVATE_KEY_PATH);
  } catch {
    // Key file may not exist.
  }
}

/** Remove the registered identity row and key file after the USERS e2e chain. */
export async function clearRegisteredIdentityFixture(): Promise<void> {
  try {
    const material = await loadTestKeyMaterialFromFile(
      REGISTERED_IDENTITY_PRIVATE_KEY_PATH,
    );
    await deleteUsers([material.keyId]);
  } catch {
    // Key file missing or unreadable — nothing to delete from DB.
  }
  await clearRegisteredIdentity();
}
