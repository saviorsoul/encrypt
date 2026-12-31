import { expect, test } from '../fixtures/test.ts';
import { deleteUsers, isUserRegistered } from '../fixtures/e2eDbSeed.ts';
import { loginWithPrivateKeyFile } from '../fixtures/loginWithPrivateKey.ts';

test.describe('USERS-10 — Auto-register a generated or imported key', () => {
  test('loads a new private key, auto-registers it, and shows the no-friends guide', async ({
    page,
  }) => {
    const identityKey = await loginWithPrivateKeyFile(page);

    await expect(
      page.getByTestId('feed-no-friends-guide-loading'),
    ).not.toBeVisible({ timeout: 15_000 });

    await expect(
      page.getByTestId('feed-no-friends-guide-no-friends'),
    ).toBeVisible();
    await expect(page.getByTestId('feed-create-message')).toBeEnabled();

    expect(await isUserRegistered(identityKey.keyId)).toBe(true);

    await deleteUsers([identityKey.keyId]);
  });
});
