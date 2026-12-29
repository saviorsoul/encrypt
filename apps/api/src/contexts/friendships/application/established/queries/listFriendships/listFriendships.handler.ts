import { friendshipRepository } from '@/contexts/friendships/infrastructure/prismaFriendshipRepository.js';

export type ListFriendshipsQuery = {
  ownerKeyId: string;
};

export async function handleListFriendships(query: ListFriendshipsQuery) {
  const { ownerKeyId } = query;
  const rows = await friendshipRepository.listFriendshipsWithKeys(ownerKeyId);
  return rows.map(
    ({
      friendKeyId,
      mlDsaPublicKey,
      mlKemPublicKey,
      bindingCredential,
      createdAt,
      invitationToken,
      messageHistorySharedAt,
      messagesMuted,
      sharesMuted,
    }) => ({
      friendKeyId,
      mlDsaPublicKey,
      mlKemPublicKey,
      bindingCredential,
      invitationToken,
      createdAt: createdAt.toISOString(),
      messageHistorySharedAt: messageHistorySharedAt?.toISOString() ?? null,
      messagesMuted,
      sharesMuted,
    }),
  );
}
