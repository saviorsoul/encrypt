import type {
  Friendship,
  FriendshipRequestWithKeys,
} from '@encrypt/core/api/feedApi';

export type PendingInvitation = {
  token: string;
  label: string | null;
  createdAt: string;
};

export type FriendshipsCacheEntry = {
  friendships: Friendship[];
  invitationLabelByToken: Record<string, string>;
  incomingRequests: FriendshipRequestWithKeys[];
  outgoingRequests: FriendshipRequestWithKeys[];
  pendingInvitations: PendingInvitation[];
  hasFriendships: boolean;
  hasUsersData: boolean;
};

const cacheByOwnerKeyId = new Map<string, FriendshipsCacheEntry>();

export function getFriendshipsCache(
  ownerKeyId: string,
): FriendshipsCacheEntry | null {
  return cacheByOwnerKeyId.get(ownerKeyId) ?? null;
}

export function setFriendshipsCache(
  ownerKeyId: string,
  entry: FriendshipsCacheEntry,
): void {
  cacheByOwnerKeyId.set(ownerKeyId, entry);
}

export function clearFriendshipsCache(ownerKeyId?: string): void {
  if (ownerKeyId) {
    cacheByOwnerKeyId.delete(ownerKeyId);
    return;
  }
  cacheByOwnerKeyId.clear();
}

export function cacheHasFriendships(
  cached: FriendshipsCacheEntry | null,
): cached is FriendshipsCacheEntry {
  return cached?.hasFriendships === true;
}

export function cacheHasUsersData(
  cached: FriendshipsCacheEntry | null,
): cached is FriendshipsCacheEntry {
  return cached?.hasUsersData === true;
}

export function cacheFriendshipsNeedRefresh(
  cached: FriendshipsCacheEntry | null,
): boolean {
  if (!cacheHasFriendships(cached)) {
    return true;
  }

  return cached.friendships.some(
    (friendship) =>
      typeof friendship.messagesMuted !== 'boolean' ||
      typeof friendship.sharesMuted !== 'boolean',
  );
}
