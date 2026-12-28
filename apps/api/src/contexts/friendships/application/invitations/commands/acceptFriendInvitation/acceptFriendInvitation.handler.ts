import { userRepository } from '@/contexts/users/index.js';
import { badRequest, gone, notFound } from '@/lib/httpError.js';
import { FRIEND_INVITATION_CONSUMED } from '@/contexts/friendships/domain/constants.js';
import { friendInvitationRepository } from '@/contexts/friendships/infrastructure/prismaFriendInvitationRepository.js';
import { friendshipRepository } from '@/contexts/friendships/infrastructure/prismaFriendshipRepository.js';

export type AcceptFriendInvitationCommand = {
  token: string;
  inviteeKeyId: string;
};

export async function handleAcceptFriendInvitation(
  command: AcceptFriendInvitationCommand,
) {
  const { token, inviteeKeyId } = command;

  const row = await friendInvitationRepository.findByToken(token);
  if (!row) {
    throw notFound('Invitation not found.');
  }

  if (row.status === FRIEND_INVITATION_CONSUMED) {
    throw gone('Invitation already used.');
  }

  if (row.inviterKeyId === inviteeKeyId) {
    throw badRequest('Cannot accept your own invitation.');
  }

  if (!(await userRepository.exists(row.inviterKeyId))) {
    throw badRequest('Invitation inviter is not registered.');
  }

  const alreadyFriends = await friendshipRepository.areMutualFriends(
    row.inviterKeyId,
    inviteeKeyId,
  );

  await friendshipRepository.establishMutualFriendship(
    row.inviterKeyId,
    inviteeKeyId,
    token,
    inviteeKeyId,
  );

  if (alreadyFriends) {
    return { status: 'alreadyFriends' as const };
  }

  return { status: 'accepted' as const };
}
