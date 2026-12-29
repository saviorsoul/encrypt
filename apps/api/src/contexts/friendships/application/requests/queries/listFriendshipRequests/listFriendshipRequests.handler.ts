import { userRepository, type UserKeyRecord } from '@/contexts/users/index.js';
import { friendshipRepository } from '@/contexts/friendships/infrastructure/prismaFriendshipRepository.js';
import type { SerializedFriendshipRequest } from '@/contexts/friendships/domain/ports/FriendshipRepository.js';

export type ListFriendshipRequestsQuery = {
  keyId: string;
};

function withCounterpartyKeys(
  requests: SerializedFriendshipRequest[],
  counterpartyKeys: Map<string, UserKeyRecord>,
  counterpartyKeyId: (request: SerializedFriendshipRequest) => string,
) {
  return requests.flatMap((request) => {
    const keyRecord = counterpartyKeys.get(counterpartyKeyId(request));
    if (!keyRecord) {
      return [];
    }
    return [{ ...request, ...keyRecord }];
  });
}

export async function handleListFriendshipRequests(
  query: ListFriendshipRequestsQuery,
) {
  const { keyId } = query;

  const { incoming: incomingRows, outgoing: outgoingRows } =
    await friendshipRepository.listPendingRequestsForUser(keyId);

  const incoming =
    friendshipRepository.serializeFriendshipRequests(incomingRows);
  const outgoing =
    friendshipRepository.serializeFriendshipRequests(outgoingRows);

  const counterpartyKeys = await userRepository.findKeyRecordsByKeyIds([
    ...incoming.map((request) => request.requesterKeyId),
    ...outgoing.map((request) => request.targetKeyId),
  ]);

  return {
    incoming: withCounterpartyKeys(
      incoming,
      counterpartyKeys,
      (request) => request.requesterKeyId,
    ),
    outgoing: withCounterpartyKeys(
      outgoing,
      counterpartyKeys,
      (request) => request.targetKeyId,
    ),
  };
}
