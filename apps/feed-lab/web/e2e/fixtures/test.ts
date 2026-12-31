import { test as base, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { API_BASE_URL, isApiHealthy } from './apiStack.ts';
import {
  E2E_KEYS_DIR,
  REGISTERED_IDENTITY_PRIVATE_KEY_PATH,
} from './e2eKeysPath.ts';
import { writePrivateKeyFileAt, type TestPrivateKeyFile } from './testKeys.ts';

export const test = base.extend<{
  apiReady: void;
  identityKey: TestPrivateKeyFile;
}>({
  apiReady: [
    async ({}, useFixture) => {
      if (!(await isApiHealthy())) {
        test.skip(true, `API not reachable at ${API_BASE_URL}`);
      }
      await useFixture(undefined);
    },
    { auto: true },
  ],
  identityKey: async ({}, useFixture) => {
    await mkdir(E2E_KEYS_DIR, { recursive: true });
    const identityKey = await writePrivateKeyFileAt(
      REGISTERED_IDENTITY_PRIVATE_KEY_PATH,
    );
    await useFixture(identityKey);
  },
});

export { expect };
