import {
  E2E_INVITER_PRIVATE_KEY_PATH,
  isE2eInviterSeeded,
  isUserRegistered,
  listFriendKeyIds,
} from '../fixtures/e2eDbSeed.ts';
import { authorizedApiRequest } from '../fixtures/apiAuth.ts';
import { loginWithPrivateKeyAtPath } from '../fixtures/loginWithPrivateKey.ts';
import { loadTestKeyMaterialFromFile } from '../fixtures/testKeys.ts';
import {
  isRegisteredIdentitySeeded,
  loadRegisteredIdentity,
} from '../fixtures/registeredIdentity.ts';
import { expect, test } from '../fixtures/test.ts';

test.describe('USERS-6 — Lose friends but stay registered', () => {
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

  test('unfriend keeps user registered for key-ID re-add', async ({
    browser,
    page,
  }) => {
    test.setTimeout(120_000);

    const registeredIdentity = await loadRegisteredIdentity();
    if (!registeredIdentity) {
      test.skip(
        true,
        'Registered identity key file missing — run USERS-11 first',
      );
      return;
    }

    await loginWithPrivateKeyAtPath(page, registeredIdentity.filePath);
    await expect(
      page.getByTestId('feed-no-friends-guide-loading'),
    ).not.toBeVisible({ timeout: 15_000 });

    await test.step('unfriend every friend via API', async () => {
      const material = await loadTestKeyMaterialFromFile(
        registeredIdentity.filePath,
      );
      const friendKeyIds = await listFriendKeyIds(registeredIdentity.keyId);
      expect(friendKeyIds.length).toBeGreaterThan(0);

      for (const friendKeyId of friendKeyIds) {
        const response = await authorizedApiRequest({
          material,
          method: 'DELETE',
          path: '/api/friendships',
          body: { friendKeyId },
        });
        expect(response.status, `DELETE /friendships: ${response.body}`).toBe(
          204,
        );
      }
    });

    await test.step('registered user with zero friends keeps feed access', async () => {
      await loginWithPrivateKeyAtPath(page, registeredIdentity.filePath);
      await expect(
        page.getByTestId('feed-no-friends-guide-loading'),
      ).not.toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('feed-create-message')).toBeEnabled();
      expect(await isUserRegistered(registeredIdentity.keyId)).toBe(true);

      await page.getByTestId('nav-open-users').click();
      await expect(page.getByText(/Your friends \(0\)/)).toBeVisible({
        timeout: 15_000,
      });
      await page.getByRole('button', { name: 'Close users' }).click();
    });

    await test.step('inviter re-adds registered identity by key ID', async () => {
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
        .fill('e2e re-added invitee');
      await inviterPage
        .getByLabel('Key ID', { exact: true })
        .fill(registeredIdentity.keyId);
      await inviterPage.getByRole('button', { name: 'Send request' }).click();

      await expect(inviterPage.getByText('Friend request sent.')).toBeVisible({
        timeout: 15_000,
      });
      await inviterPage.close();
    });

    await test.step('registered identity accepts and regains messaging access', async () => {
      await page.getByTestId('nav-open-users').click();
      // The drawer keeps UsersPage mounted once opened and ensureUsersLoaded()
      // serves the cache, so the request sent while the page sat on the feed
      // is only picked up by a forced refresh.
      await page.getByRole('button', { name: 'Refresh users' }).click();
      await expect(page.getByText('Incoming requests')).toBeVisible({
        timeout: 15_000,
      });
      await page.getByTestId('users-accept-friend-request').click();
      await expect(
        page.getByRole('heading', { name: 'Accept friend request' }),
      ).toBeVisible();
      await page.getByLabel('Name', { exact: true }).fill('e2e seeded inviter');
      await expect(
        page.getByTestId('accept-friend-request-submit'),
      ).toBeEnabled();
      await page.getByTestId('accept-friend-request-submit').click();

      await expect(
        page.getByRole('heading', { name: 'Accept friend request' }),
      ).not.toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(/Your friends \(1\)/)).toBeVisible({
        timeout: 15_000,
      });

      await page.getByRole('button', { name: 'Close users' }).click();
      await expect(
        page.getByTestId('feed-no-friends-guide-loading'),
      ).not.toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('feed-create-message')).toBeEnabled();
    });
  });
});
