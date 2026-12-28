import { badRequest, notFound } from '@/lib/httpError.js';
import { FRIENDSHIP_REQUEST_PENDING } from '@/contexts/friendships/domain/constants.js';
import { assertDistinctKeyIds } from '@/contexts/friendships/application/services/friendshipAssertions.js';
import { friendshipRepository } from '@/contexts/friendships/infrastructure/prismaFriendshipRepository.js';

export type AcceptFriendshipRequestCommand = {
  requesterKeyId: string;
  targetKeyId: string;
};

export async function handleAcceptFriendshipRequest(
  command: AcceptFriendshipRequestCommand,
) {
  const { requesterKeyId, targetKeyId } = command;
  assertDistinctKeyIds(requesterKeyId, targetKeyId);

  const pending = await friendshipRepository.findFriendshipRequest(
    requesterKeyId,
    targetKeyId,
  );
  if (!pending || pending.status !== FRIENDSHIP_REQUEST_PENDING) {
    throw notFound('Pending friendship request not found.');
  }

  const { invitationToken } = pending;
  if (!invitationToken) {
    throw badRequest(
      'Pending friendship request is missing an invitation. Send a new request.',
    );
  }

  await friendshipRepository.establishMutualFriendship(
    requesterKeyId,
    targetKeyId,
    invitationToken,
    targetKeyId,
  );

  return { status: 'accepted' as const };
}
