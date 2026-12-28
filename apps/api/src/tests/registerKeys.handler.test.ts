import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  generateMlDsa65KeyPair,
  mlDsaPublicKeyToBase64,
} from '@encrypt/core/crypto/pq/pqMlDsa';
import {
  generateMlKem768KeyPair,
  mlKemPublicKeyToBase64,
} from '@encrypt/core/crypto/pq/pqMlKem';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import { createSignedBindingCredential } from '@encrypt/core/crypto/pq/pqBindingCredential';
import { handleRegisterKeys } from '@/contexts/users/application/commands/registerKeys/registerKeys.handler.js';

const configMocks = vi.hoisted(() => ({
  feedInvitationalOnly: true,
}));

vi.mock('@/config.js', () => ({
  readConfig: () => ({
    feedInvitationalOnly: configMocks.feedInvitationalOnly,
  }),
}));

const userRepoMocks = vi.hoisted(() => ({
  registerKeys: vi.fn(),
}));

vi.mock('@/contexts/users/infrastructure/prismaUserRepository.js', () => ({
  userRepository: userRepoMocks,
}));

const friendshipRepoMocks = vi.hoisted(() => ({
  hasFriends: vi.fn(),
}));

vi.mock(
  '@/contexts/friendships/infrastructure/prismaFriendshipRepository.js',
  () => ({
    friendshipRepository: friendshipRepoMocks,
  }),
);

function createMaterial() {
  const dsaKeyPair = generateMlDsa65KeyPair();
  const kemKeyPair = generateMlKem768KeyPair();
  const keyId = mlDsaPublicKeyKeyId(dsaKeyPair.mlDsaPublicKey);
  const mlDsaPublicKey = mlDsaPublicKeyToBase64(dsaKeyPair.mlDsaPublicKey);
  const mlKemPublicKey = mlKemPublicKeyToBase64(kemKeyPair.mlKemPublicKey);
  const bindingCredential = createSignedBindingCredential(
    { keyId, mlKemPublicKey },
    dsaKeyPair.mlDsaPrivateKey,
  );
  return { keyId, mlDsaPublicKey, mlKemPublicKey, bindingCredential };
}

describe('handleRegisterKeys', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configMocks.feedInvitationalOnly = true;
    friendshipRepoMocks.hasFriends.mockResolvedValue(true);
    userRepoMocks.registerKeys.mockResolvedValue(undefined);
  });

  it('registers keys with a valid binding credential', async () => {
    const material = createMaterial();

    await handleRegisterKeys(material);

    expect(friendshipRepoMocks.hasFriends).toHaveBeenCalledWith(material.keyId);
    expect(userRepoMocks.registerKeys).toHaveBeenCalledWith(material);
  });

  it('rejects a credential signed by a different ML-DSA key', async () => {
    const material = createMaterial();
    const otherMaterial = createMaterial();

    await expect(
      handleRegisterKeys({
        keyId: material.keyId,
        mlDsaPublicKey: material.mlDsaPublicKey,
        mlKemPublicKey: material.mlKemPublicKey,
        bindingCredential: otherMaterial.bindingCredential,
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(userRepoMocks.registerKeys).not.toHaveBeenCalled();
  });

  it('rejects a credential whose keyId does not match the public key', async () => {
    const material = createMaterial();
    const otherMaterial = createMaterial();

    await expect(
      handleRegisterKeys({
        keyId: material.keyId,
        mlDsaPublicKey: otherMaterial.mlDsaPublicKey,
        mlKemPublicKey: material.mlKemPublicKey,
        bindingCredential: material.bindingCredential,
      }),
    ).rejects.toMatchObject({
      status: 400,
      message:
        'Binding credential keyId does not match the ML-DSA public key thumbprint.',
    });
    expect(userRepoMocks.registerKeys).not.toHaveBeenCalled();
  });

  it('rejects a substituted KEM public key', async () => {
    const material = createMaterial();
    const otherKemKeyPair = generateMlKem768KeyPair();
    const substitutedKemPublicKey = mlKemPublicKeyToBase64(
      otherKemKeyPair.mlKemPublicKey,
    );

    await expect(
      handleRegisterKeys({
        keyId: material.keyId,
        mlDsaPublicKey: material.mlDsaPublicKey,
        mlKemPublicKey: substitutedKemPublicKey,
        bindingCredential: material.bindingCredential,
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(userRepoMocks.registerKeys).not.toHaveBeenCalled();
  });

  it('requires a friend before registering in invitational-only mode', async () => {
    friendshipRepoMocks.hasFriends.mockResolvedValue(false);
    const material = createMaterial();

    await expect(handleRegisterKeys(material)).rejects.toThrow(
      'Add or accept a friend before registering.',
    );
    expect(userRepoMocks.registerKeys).not.toHaveBeenCalled();
  });

  it('registers without friends in open mode', async () => {
    configMocks.feedInvitationalOnly = false;
    const material = createMaterial();

    await handleRegisterKeys(material);

    expect(friendshipRepoMocks.hasFriends).not.toHaveBeenCalled();
    expect(userRepoMocks.registerKeys).toHaveBeenCalledWith(material);
  });
});
