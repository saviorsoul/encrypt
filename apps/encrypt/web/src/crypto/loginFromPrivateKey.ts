import { registerElectronPrivateKeyOnLogin } from '@/crypto/electronSafeStoragePrivateKey.ts';
import {
  privateKeyEnvelopeKeyId,
  type PrivateKeyEnvelope,
} from '@encrypt/core/crypto/pq/pqKeyEnvelope';
import { createSignedBindingCredential } from '@encrypt/core/crypto/pq/pqBindingCredential';
import { importUploadedPrivateKeyMaterial } from '@encrypt/core/crypto/privateKeyMaterial';
import { bytesToBase64 } from '@/utils/bytes.ts';
import {
  loadStoredPublicKeyMaterial,
  loadStoredPublicKeyMaterialByKeyId,
  saveStoredPublicKey,
} from '@/services/db/storedPublicKeys.ts';

export type PrivateKeyLoginResult = {
  username: string;
  existingUser: boolean;
};

export type PrivateKeyUserLookup =
  | { status: 'known'; username: string }
  | { status: 'needsUsername' };

/**
 * Look up a stored account for a private key envelope.
 *
 * Signature change vs v9: a P-256 `JsonWebKey` is replaced by the ADR 0025
 * envelope; the keyId is the envelope's ML-DSA-65 thumbprint.
 */
export async function lookupPrivateKeyUser(
  envelope: PrivateKeyEnvelope,
): Promise<PrivateKeyUserLookup> {
  const keyId = privateKeyEnvelopeKeyId(envelope);
  const existingByKey = await loadStoredPublicKeyMaterialByKeyId(keyId);

  if (existingByKey?.username) {
    return { status: 'known', username: existingByKey.username };
  }

  return { status: 'needsUsername' };
}

/**
 * Resolve the username for a private-key sign-in on this device.
 * Uses the derived keyId to find an existing account, or links the key to
 * `usernameHint` when this browser has not seen the key before.
 *
 * Proposal: `resolveUsernameFromPrivateKeyEnvelope` — replaces the v9
 * `resolveUsernameFromPrivateKeyJwk` name (the sign-in artifact is now an
 * envelope, not a JWK).
 */
export async function resolveUsernameFromPrivateKeyEnvelope(
  envelope: PrivateKeyEnvelope,
  usernameHint?: string,
): Promise<PrivateKeyLoginResult> {
  const keyId = privateKeyEnvelopeKeyId(envelope);
  const trimmedHint = usernameHint?.trim() ?? '';

  const existingByKey = await loadStoredPublicKeyMaterialByKeyId(keyId);
  if (existingByKey?.username) {
    return { username: existingByKey.username, existingUser: true };
  }

  if (existingByKey && !trimmedHint) {
    throw new Error(
      'Enter your username to link this private key on this device.',
    );
  }

  if (!existingByKey && !trimmedHint) {
    throw new Error(
      'Enter your username to sign in with this private key on this device.',
    );
  }

  const existingByUsername = await loadStoredPublicKeyMaterial(trimmedHint);
  if (existingByUsername && existingByUsername.keyId !== keyId) {
    throw new Error(
      'That username is already linked to a different public key on this device.',
    );
  }

  if (existingByUsername) {
    return { username: trimmedHint, existingUser: true };
  }

  await saveStoredPublicKeyFromEnvelope(keyId, envelope, trimmedHint);
  return { username: trimmedHint, existingUser: false };
}

async function saveStoredPublicKeyFromEnvelope(
  keyId: string,
  envelope: PrivateKeyEnvelope,
  username: string,
): Promise<void> {
  // The stored public record needs both public keys; derive them from the
  // envelope's secret keys (synchronous noble derivations).
  const material = importUploadedPrivateKeyMaterial(envelope);
  // Sign the binding credential at sign-in (the envelope carries the ML-DSA
  // secret key) so the stored record satisfies the offline binding guarantee
  // (ADR 0024 Decision) without a second key-generation step.
  const bindingCredential = createSignedBindingCredential(
    {
      keyId,
      mlKemPublicKey: bytesToBase64(material.senderMlKemPublicKey),
    },
    material.mlDsaSignPrivateKey,
  );
  await saveStoredPublicKey(
    keyId,
    material.senderPublicKey,
    material.senderMlKemPublicKey,
    bindingCredential,
    username,
    true,
  );
}

export type PrivateKeySignInOptions = {
  existingUser?: boolean;
};

/**
 * Resolve username, establish the session, and on Electron persist the private
 * key envelope to safeStorage immediately (no in-memory secret stash).
 *
 * Signature change vs v9: a P-256 `JsonWebKey` is replaced by the ADR 0025
 * envelope.
 */
export async function completePrivateKeySignIn(
  envelope: PrivateKeyEnvelope,
  login: (username: string, options?: PrivateKeySignInOptions) => void,
  usernameHint?: string,
): Promise<PrivateKeyLoginResult> {
  const result = await resolveUsernameFromPrivateKeyEnvelope(
    envelope,
    usernameHint,
  );
  await registerElectronPrivateKeyOnLogin(envelope);
  login(result.username, { existingUser: result.existingUser });
  return result;
}
