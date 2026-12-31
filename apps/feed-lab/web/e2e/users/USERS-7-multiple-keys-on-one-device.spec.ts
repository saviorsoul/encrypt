import {
  deleteUsers,
  isE2eInviterSeeded,
  isUserRegistered,
} from '../fixtures/e2eDbSeed.ts';
import {
  loginWithPrivateKeyAtPath,
  logoutFromFeedLab,
} from '../fixtures/loginWithPrivateKey.ts';
import { writeTestPrivateKeyFile } from '../fixtures/testKeys.ts';
import {
  isRegisteredIdentitySeeded,
  loadRegisteredIdentity,
} from '../fixtures/registeredIdentity.ts';
import { expect, test } from '../fixtures/test.ts';

test.describe('USERS-7 — Multiple keys on one device', () => {
  test.beforeAll(async () => {
    if (!(await isE2eInviterSeeded())) {
      test.skip(
        true,
        'E2e inviter not seeded — run npm run db:seed:e2e in apps/api',
      );
    }

    if (!(await isRegisteredIdentitySeeded())) {
      test.skip(
        true,
        'Registered identity missing — run USERS-11 and USERS-12 first',
      );
    }
  });

  test('switching keys switches identities (each fresh key auto-registers)', async ({
    page,
  }) => {
    test.setTimeout(90_000);

    const registeredIdentity = await loadRegisteredIdentity();
    if (!registeredIdentity) {
      test.skip(
        true,
        'Registered identity key file missing — run USERS-11 first',
      );
      return;
    }

    await test.step('registered identity shows registered feed', async () => {
      await loginWithPrivateKeyAtPath(page, registeredIdentity.filePath);
      await expect(
        page.getByTestId('feed-no-friends-guide-loading'),
      ).not.toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('feed-create-message')).toBeEnabled({
        timeout: 15_000,
      });
      expect(await isUserRegistered(registeredIdentity.keyId)).toBe(true);
    });

    await test.step('fresh local key auto-registers on import', async () => {
      await logoutFromFeedLab(page);
      const freshKey = await writeTestPrivateKeyFile();
      await loginWithPrivateKeyAtPath(page, freshKey.filePath);
      await expect(
        page.getByTestId('feed-no-friends-guide-loading'),
      ).not.toBeVisible({ timeout: 15_000 });

      // v10 (ADR 0028): import registers fail-closed, so the fresh key is
      // registered on arrival — unlike the v9 unregistered-onboarding flow.
      expect(await isUserRegistered(freshKey.keyId)).toBe(true);
      await expect(page.getByTestId('feed-create-message')).toBeEnabled();

      await deleteUsers([freshKey.keyId]);
    });

    await test.step('switching back to the registered key restores its feed', async () => {
      await logoutFromFeedLab(page);
      await loginWithPrivateKeyAtPath(page, registeredIdentity.filePath);
      await expect(
        page.getByTestId('feed-no-friends-guide-loading'),
      ).not.toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('feed-create-message')).toBeEnabled({
        timeout: 15_000,
      });
    });
  });
});
