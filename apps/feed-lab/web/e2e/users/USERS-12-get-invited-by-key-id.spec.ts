import {
  E2E_INVITER_PRIVATE_KEY_PATH,
  isE2eInviterSeeded,
} from '../fixtures/e2eDbSeed.ts';
import { loginWithPrivateKeyAtPath } from '../fixtures/loginWithPrivateKey.ts';
import {
  isRegisteredIdentitySeeded,
  loadRegisteredIdentity,
} from '../fixtures/registeredIdentity.ts';
import { expect, test } from '../fixtures/test.ts';

test.describe('USERS-12 — Get invited by key ID', () => {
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
        'Registered identity missing — run USERS-11 first in this worker',
      );
    }
  });

  test('registered user sends request to registered target key ID', async ({
    browser,
  }) => {
    test.setTimeout(60_000);

    const registeredIdentity = await loadRegisteredIdentity();
    if (!registeredIdentity) {
      test.skip(
        true,
        'Registered identity key file missing — run USERS-11 first',
      );
      return;
    }

    await test.step('seeded friend sends request by key ID', async () => {
      const inviterPage = await browser.newPage();
      await loginWithPrivateKeyAtPath(
        inviterPage,
        E2E_INVITER_PRIVATE_KEY_PATH,
      );

      await inviterPage.getByTestId('nav-open-users').click();
      await expect(inviterPage.getByTestId('users-add-friend')).toBeEnabled({
        timeout: 15_000,
      });

      await inviterPage.getByTestId('users-add-friend').click();
      await inviterPage.getByRole('tab', { name: 'Key ID' }).click();
      await inviterPage
        .getByLabel('Name', { exact: true })
        .fill('e2e key-id invitee');
      await inviterPage
        .getByLabel('Key ID', { exact: true })
        .fill(registeredIdentity.keyId);
      await inviterPage.getByRole('button', { name: 'Send request' }).click();

      await expect(inviterPage.getByText('Friend request sent.')).toBeVisible({
        timeout: 15_000,
      });
      await inviterPage.close();
    });

    await test.step('registered identity accepts incoming request', async () => {
      const targetContext = await browser.newContext();
      const targetPage = await targetContext.newPage();
      await loginWithPrivateKeyAtPath(targetPage, registeredIdentity.filePath);

      await targetPage.getByTestId('nav-open-users').click();
      await expect(targetPage.getByText('Incoming requests')).toBeVisible({
        timeout: 15_000,
      });

      await targetPage.getByTestId('users-accept-friend-request').click();
      await expect(
        targetPage.getByRole('heading', { name: 'Accept friend request' }),
      ).toBeVisible();
      await targetPage
        .getByLabel('Name', { exact: true })
        .fill('e2e seeded inviter');
      await expect(
        targetPage.getByTestId('accept-friend-request-submit'),
      ).toBeEnabled();
      await targetPage.getByTestId('accept-friend-request-submit').click();

      await expect(
        targetPage.getByRole('heading', { name: 'Accept friend request' }),
      ).not.toBeVisible({ timeout: 15_000 });
      await expect(targetPage.getByText(/Your friends \(1\)/)).toBeVisible({
        timeout: 15_000,
      });

      await targetPage.getByRole('button', { name: 'Close users' }).click();
      await expect(
        targetPage.getByTestId('feed-no-friends-guide-loading'),
      ).not.toBeVisible({ timeout: 15_000 });
      await expect(targetPage.getByTestId('feed-create-message')).toBeEnabled();

      await targetContext.close();
    });
  });
});