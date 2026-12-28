import { mlDsaPublicKeyFromBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import { verifySignedBindingCredential } from '@encrypt/core/crypto/pq/pqBindingCredential';
import { badRequest } from '@/lib/httpError.js';
import { readConfig } from '@/config.js';
import { friendshipRepository } from '@/contexts/friendships/infrastructure/prismaFriendshipRepository.js';
import { userRepository } from '@/contexts/users/infrastructure/prismaUserRepository.js';

export type RegisterKeysCommand = {
  keyId: string;
  mlDsaPublicKey: string;
  mlKemPublicKey: string;
  bindingCredential: string;
};

export async function handleRegisterKeys(
  command: RegisterKeysCommand,
): Promise<void> {
  const { keyId, mlDsaPublicKey, mlKemPublicKey, bindingCredential } = command;

  try {
    verifySignedBindingCredential(
      bindingCredential,
      { keyId, mlKemPublicKey },
      mlDsaPublicKeyFromBase64(mlDsaPublicKey),
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Invalid binding credential.';
    throw badRequest(message);
  }

  const { feedInvitationalOnly } = readConfig();
  if (feedInvitationalOnly && !(await friendshipRepository.hasFriends(keyId))) {
    throw badRequest('Add or accept a friend before registering.');
  }

  await userRepository.registerKeys({
    keyId,
    mlDsaPublicKey,
    mlKemPublicKey,
    bindingCredential,
  });
}
