import { expect, test } from '../fixtures/test.ts';
import {
  authorizedApiRequest,
  buildMinimalCommentBody,
  buildMinimalCreateMessageBody,
  buildMinimalShareBody,
} from '../fixtures/apiAuth.ts';
import { deleteUsers } from '../fixtures/e2eDbSeed.ts';
import { loginWithPrivateKeyFile } from '../fixtures/loginWithPrivateKey.ts';
import { generateTestKeyMaterial } from '../fixtures/testKeys.ts';

test.describe('USERS-2 — Authenticated but not registered', () => {
  test('unregistered key cannot post — the API rejects the send', async ({
    page,
  }) => {
    // Fresh temp key (loginWithPrivateKeyFile), not the shared
    // registered-identity file: USERS-11 seeds that file for later specs and
    // this spec must not overwrite it.
    const identityKey = await loginWithPrivateKeyFile(page);
    await expect(page.getByTestId('feed-create-message')).toBeEnabled({
      timeout: 15_000,
    });

    await deleteUsers([identityKey.keyId]);

    await page.getByTestId('feed-create-message').click();
    await expect(page.getByTestId('send-message-dialog')).toBeVisible();

    const dialog = page.getByRole('dialog', { name: /Create message/ });
    const messageField = dialog.getByRole('textbox', { name: 'Message' });
    await messageField.click();
    await messageField.pressSequentially('e2e unregistered post');
    await dialog.getByRole('button', { name: 'Send message' }).last().click();

    await expect(page.getByText(/Unknown user keyId/)).toBeVisible({
      timeout: 15_000,
    });
  });

  test('rejects a schema-valid create message from an unregistered key', async () => {
    const material = await generateTestKeyMaterial();
    const body = await buildMinimalCreateMessageBody(material);

    const response = await authorizedApiRequest({
      material,
      method: 'POST',
      path: '/api/messages',
      body,
    });

    expect(response.status).toBe(400);
    expect(response.body).toContain(`Unknown user keyId: ${material.keyId}`);
  });

  test('rejects a schema-valid comment from an unregistered key', async () => {
    const material = await generateTestKeyMaterial();
    const body = await buildMinimalCommentBody(material);

    const response = await authorizedApiRequest({
      material,
      method: 'POST',
      path: '/api/comments',
      body,
    });

    expect(response.status).toBe(400);
    expect(response.body).toContain(`Unknown user keyId: ${material.keyId}`);
  });

  test('rejects a schema-valid share from an unregistered key', async () => {
    const material = await generateTestKeyMaterial();
    const body = await buildMinimalShareBody(material);

    const response = await authorizedApiRequest({
      material,
      method: 'POST',
      path: '/api/shares',
      body,
    });

    expect(response.status).toBe(400);
    expect(response.body).toContain(`Unknown user keyId: ${material.keyId}`);
  });
});
