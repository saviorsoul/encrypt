import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  Friendship,
  FriendshipMuteScope,
  FriendshipRequestWithKeys,
  FriendInvitation,
} from '@encrypt/core/api/feedApi';
import { useFeedApi } from '@feednt/providers/FeedApiProvider.tsx';
import { friendshipRequestErrorMessage } from '@feednt/lib/friendshipRequestErrors.ts';
import { buildSentInvitationLabelByToken } from '@feednt/services/db/sentInvitations.ts';
import { saveFeedntUser } from '@feednt/services/db/storedUsers.ts';
import {
  USERS_DRAWER_LOADING_MIN_MS,
  waitForMinDuration,
} from '@feednt/lib/usersDrawerTiming.ts';
import {
  cacheFriendshipsNeedRefresh,
  cacheHasFriendships,
  cacheHasUsersData,
  getFriendshipsCache,
  setFriendshipsCache,
  type PendingInvitation,
} from '@feednt/services/friendshipsCache.ts';

export type FeedntFriend = {
  keyId: string;
  label: string;
  /** ML-DSA-65 public key (standard Base64). */
  mlDsaPublicKey: string;
  /** ML-KEM-768 public key (standard Base64). */
  mlKemPublicKey: string;
  messageHistorySharedAt: string | null;
  messagesMuted: boolean;
  sharesMuted: boolean;
};

export type RefreshFriendshipsOptions = {
  force?: boolean;
};

export type FeedntFriendshipsValue = {
  friends: FeedntFriend[];
  friendKeyIds: string[];
  friendLabels: string[];
  invitationLabelByToken: Record<string, string>;
  incomingRequests: FriendshipRequestWithKeys[];
  outgoingRequests: FriendshipRequestWithKeys[];
  pendingInvitations: PendingInvitation[];
  friendshipsLoading: boolean;
  friendshipsError: string | null;
  usersLoading: boolean;
  usersHasData: boolean;
  usersError: string | null;
  ensureFriendshipsLoaded: (
    refreshOptions?: RefreshFriendshipsOptions,
  ) => Promise<void>;
  ensureUsersLoaded: (
    refreshOptions?: RefreshFriendshipsOptions,
  ) => Promise<void>;
  refresh: (refreshOptions?: RefreshFriendshipsOptions) => Promise<void>;
  updateInvitationLabel: (token: string, label: string) => void;
  markMessageHistorySharedLocally: (friendKeyId: string) => void;
  getFriendMute: (
    friendKeyId: string,
  ) => { messagesMuted: boolean; sharesMuted: boolean } | undefined;
  toggleFriendDeliveryMute: (
    friendKeyId: string,
    scope: FriendshipMuteScope,
  ) => Promise<{ ok: boolean; error?: string }>;
};

function labelForFriend(
  friendKeyId: string,
  usernameByKeyId: Record<string, string>,
  invitationToken: string | null | undefined,
  invitationLabelByToken: Record<string, string>,
): string {
  const storedUsername = usernameByKeyId[friendKeyId];
  if (storedUsername) {
    return storedUsername;
  }

  if (invitationToken) {
    const invitationLabel = invitationLabelByToken[invitationToken]?.trim();
    if (invitationLabel) {
      return invitationLabel;
    }
  }

  return friendKeyId;
}

function mapFriendshipsToFriends(
  friendships: Friendship[],
  usernameByKeyId: Record<string, string>,
  invitationLabelByToken: Record<string, string>,
): FeedntFriend[] {
  return friendships.map((friendship) => ({
    keyId: friendship.friendKeyId,
    label: labelForFriend(
      friendship.friendKeyId,
      usernameByKeyId,
      friendship.invitationToken,
      invitationLabelByToken,
    ),
    mlDsaPublicKey: friendship.mlDsaPublicKey,
    mlKemPublicKey: friendship.mlKemPublicKey,
    messageHistorySharedAt: friendship.messageHistorySharedAt,
    messagesMuted: friendship.messagesMuted,
    sharesMuted: friendship.sharesMuted,
  }));
}

function buildPendingInvitations(
  pending: FriendInvitation[],
  labelByToken: Record<string, string>,
): PendingInvitation[] {
  return pending
    .filter((invitation) => invitation.status === 'pending')
    .map((invitation) => ({
      token: invitation.token,
      label: labelByToken[invitation.token]?.trim() || null,
      createdAt: invitation.createdAt,
    }));
}

function applyFriendshipsCache(
  cached: NonNullable<ReturnType<typeof getFriendshipsCache>>,
  setRawFriendships: (friendships: Friendship[]) => void,
  setInvitationLabelByToken: (labels: Record<string, string>) => void,
): void {
  setRawFriendships(cached.friendships);
  setInvitationLabelByToken(cached.invitationLabelByToken);
}

function applyUsersCache(
  cached: NonNullable<ReturnType<typeof getFriendshipsCache>>,
  setIncomingRequests: (requests: FriendshipRequestWithKeys[]) => void,
  setOutgoingRequests: (requests: FriendshipRequestWithKeys[]) => void,
  setPendingInvitations: (invitations: PendingInvitation[]) => void,
): void {
  setIncomingRequests(cached.incomingRequests);
  setOutgoingRequests(cached.outgoingRequests);
  setPendingInvitations(cached.pendingInvitations);
}

function applyFullCache(
  cached: NonNullable<ReturnType<typeof getFriendshipsCache>>,
  setRawFriendships: (friendships: Friendship[]) => void,
  setInvitationLabelByToken: (labels: Record<string, string>) => void,
  setIncomingRequests: (requests: FriendshipRequestWithKeys[]) => void,
  setOutgoingRequests: (requests: FriendshipRequestWithKeys[]) => void,
  setPendingInvitations: (invitations: PendingInvitation[]) => void,
): void {
  applyFriendshipsCache(cached, setRawFriendships, setInvitationLabelByToken);
  applyUsersCache(
    cached,
    setIncomingRequests,
    setOutgoingRequests,
    setPendingInvitations,
  );
}

export function useFeedntFriendshipsState(
  ownerKeyId: string | null,
  usernameByKeyId: Record<string, string>,
  addLocalUser?: (input: { keyId: string; username: string }) => void,
): FeedntFriendshipsValue {
  const api = useFeedApi();
  const [rawFriendships, setRawFriendships] = useState<Friendship[]>([]);
  const [invitationLabelByToken, setInvitationLabelByToken] = useState<
    Record<string, string>
  >({});
  const [incomingRequests, setIncomingRequests] = useState<
    FriendshipRequestWithKeys[]
  >([]);
  const [outgoingRequests, setOutgoingRequests] = useState<
    FriendshipRequestWithKeys[]
  >([]);
  const [pendingInvitations, setPendingInvitations] = useState<
    PendingInvitation[]
  >([]);
  const [friendshipsLoading, setFriendshipsLoading] = useState(false);
  const [friendshipsError, setFriendshipsError] = useState<string | null>(null);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersHasData, setUsersHasData] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const friendshipsInflightRef = useRef(false);
  const muteToggleInflightRef = useRef(new Set<string>());
  const usersInflightRef = useRef<Promise<void> | null>(null);

  const ensureFriendshipsLoaded = useCallback(
    async (refreshOptions?: RefreshFriendshipsOptions) => {
      if (!ownerKeyId) {
        setRawFriendships([]);
        setInvitationLabelByToken({});
        setFriendshipsError(null);
        return;
      }

      const force = refreshOptions?.force === true;
      const cached = getFriendshipsCache(ownerKeyId);
      if (!force) {
        if (cacheHasFriendships(cached)) {
          applyFriendshipsCache(
            cached,
            setRawFriendships,
            setInvitationLabelByToken,
          );
          setFriendshipsError(null);
          return;
        }
      }

      if (friendshipsInflightRef.current) {
        return;
      }

      friendshipsInflightRef.current = true;
      setFriendshipsLoading(true);
      setFriendshipsError(null);
      try {
        const [friendships, labels] = await Promise.all([
          api.getFriendships(),
          buildSentInvitationLabelByToken(ownerKeyId),
        ]);
        setFriendshipsCache(ownerKeyId, {
          friendships,
          invitationLabelByToken: labels,
          incomingRequests: cached?.incomingRequests ?? [],
          outgoingRequests: cached?.outgoingRequests ?? [],
          pendingInvitations: cached?.pendingInvitations ?? [],
          hasFriendships: true,
          hasUsersData: cached?.hasUsersData ?? false,
        });
        setRawFriendships(friendships);
        setInvitationLabelByToken(labels);
      } catch (e) {
        const message = friendshipRequestErrorMessage(e);
        if (cached && cacheHasFriendships(cached)) {
          applyFriendshipsCache(
            cached,
            setRawFriendships,
            setInvitationLabelByToken,
          );
        } else {
          setRawFriendships([]);
          setInvitationLabelByToken({});
        }
        setFriendshipsError(message);
      } finally {
        friendshipsInflightRef.current = false;
        setFriendshipsLoading(false);
      }
    },
    [api, ownerKeyId],
  );

  const ensureUsersLoaded = useCallback(
    async (refreshOptions?: RefreshFriendshipsOptions) => {
      if (!ownerKeyId) {
        setRawFriendships([]);
        setInvitationLabelByToken({});
        setIncomingRequests([]);
        setOutgoingRequests([]);
        setPendingInvitations([]);
        setFriendshipsError(null);
        setUsersError(null);
        setUsersHasData(false);
        return;
      }

      if (usersInflightRef.current) {
        return usersInflightRef.current;
      }

      const loadUsers = async () => {
        const force = refreshOptions?.force === true;
        const cached = getFriendshipsCache(ownerKeyId);
        if (!force) {
          if (cacheHasUsersData(cached)) {
            applyFullCache(
              cached,
              setRawFriendships,
              setInvitationLabelByToken,
              setIncomingRequests,
              setOutgoingRequests,
              setPendingInvitations,
            );
            setFriendshipsError(null);
            setUsersError(null);
            setUsersHasData(true);
            return;
          }
        }

        const startedAt = Date.now();
        setUsersLoading(true);
        setUsersError(null);
        try {
          const needsFriendships = force || !cacheHasFriendships(cached);
          const labels = needsFriendships
            ? await buildSentInvitationLabelByToken(ownerKeyId)
            : cached!.invitationLabelByToken;
          const friendships = needsFriendships
            ? await api.getFriendships()
            : cached!.friendships;
          const requests = await api.getFriendshipRequests();
          const pendingRaw = await api.getFriendInvitations();
          const pendingInvitations = buildPendingInvitations(
            pendingRaw,
            labels,
          );
          setFriendshipsCache(ownerKeyId, {
            friendships,
            invitationLabelByToken: labels,
            incomingRequests: requests.incoming,
            outgoingRequests: requests.outgoing,
            pendingInvitations: pendingInvitations,
            hasFriendships: true,
            hasUsersData: true,
          });
          setRawFriendships(friendships);
          setInvitationLabelByToken(labels);
          setIncomingRequests(requests.incoming);
          setOutgoingRequests(requests.outgoing);
          setPendingInvitations(pendingInvitations);
          setFriendshipsError(null);
          setUsersHasData(true);
        } catch (e) {
          const message = friendshipRequestErrorMessage(e);
          const cached = getFriendshipsCache(ownerKeyId);
          if (cached && cacheHasUsersData(cached)) {
            applyFullCache(
              cached,
              setRawFriendships,
              setInvitationLabelByToken,
              setIncomingRequests,
              setOutgoingRequests,
              setPendingInvitations,
            );
          } else if (cached && cacheHasFriendships(cached)) {
            applyFriendshipsCache(
              cached,
              setRawFriendships,
              setInvitationLabelByToken,
            );
            setIncomingRequests([]);
            setOutgoingRequests([]);
            setPendingInvitations([]);
          } else {
            setRawFriendships([]);
            setInvitationLabelByToken({});
            setIncomingRequests([]);
            setOutgoingRequests([]);
            setPendingInvitations([]);
          }
          setUsersError(message);
        } finally {
          await waitForMinDuration(startedAt, USERS_DRAWER_LOADING_MIN_MS);
          setUsersLoading(false);
        }
      };

      const inflight = loadUsers();
      usersInflightRef.current = inflight;
      try {
        await inflight;
      } finally {
        if (usersInflightRef.current === inflight) {
          usersInflightRef.current = null;
        }
      }
    },
    [api, ownerKeyId],
  );

  const refresh = useCallback(
    (refreshOptions?: RefreshFriendshipsOptions) =>
      ensureUsersLoaded(refreshOptions),
    [ensureUsersLoaded],
  );

  useEffect(() => {
    if (!ownerKeyId) {
      setRawFriendships([]);
      setInvitationLabelByToken({});
      setIncomingRequests([]);
      setOutgoingRequests([]);
      setPendingInvitations([]);
      setFriendshipsError(null);
      setUsersError(null);
      setUsersHasData(false);
      return;
    }

    const cached = getFriendshipsCache(ownerKeyId);
    setUsersHasData(cacheHasUsersData(cached));
    if (cached) {
      if (cacheHasUsersData(cached)) {
        applyFullCache(
          cached,
          setRawFriendships,
          setInvitationLabelByToken,
          setIncomingRequests,
          setOutgoingRequests,
          setPendingInvitations,
        );
      } else if (cacheHasFriendships(cached)) {
        applyFriendshipsCache(
          cached,
          setRawFriendships,
          setInvitationLabelByToken,
        );
      }
    }

    if (cacheFriendshipsNeedRefresh(cached)) {
      void ensureFriendshipsLoaded(
        cacheHasFriendships(cached) ? { force: true } : undefined,
      );
    }
  }, [ownerKeyId, ensureFriendshipsLoaded]);

  const updateInvitationLabel = useCallback(
    (token: string, label: string) => {
      const trimmed = label.trim();
      setPendingInvitations((current) => {
        const next = current.map((invitation) =>
          invitation.token === token
            ? { ...invitation, label: trimmed || null }
            : invitation,
        );
        if (ownerKeyId) {
          const cached = getFriendshipsCache(ownerKeyId);
          if (cached) {
            setFriendshipsCache(ownerKeyId, {
              ...cached,
              pendingInvitations: next,
            });
          }
        }
        return next;
      });
    },
    [ownerKeyId],
  );

  const markMessageHistorySharedLocally = useCallback(
    (friendKeyId: string) => {
      const sharedAt = new Date().toISOString();
      setRawFriendships((current) => {
        const next = current.map((friendship) =>
          friendship.friendKeyId === friendKeyId
            ? { ...friendship, messageHistorySharedAt: sharedAt }
            : friendship,
        );
        if (ownerKeyId) {
          const cached = getFriendshipsCache(ownerKeyId);
          if (cached) {
            setFriendshipsCache(ownerKeyId, {
              ...cached,
              friendships: next,
            });
          }
        }
        return next;
      });
    },
    [ownerKeyId],
  );

  const setFriendDeliveryMuteLocally = useCallback(
    (friendKeyId: string, scope: FriendshipMuteScope, muted: boolean) => {
      setRawFriendships((current) => {
        const next = current.map((friendship) =>
          friendship.friendKeyId === friendKeyId
            ? {
                ...friendship,
                ...(scope === 'messages'
                  ? { messagesMuted: muted }
                  : { sharesMuted: muted }),
              }
            : friendship,
        );
        if (ownerKeyId) {
          const cached = getFriendshipsCache(ownerKeyId);
          if (cached) {
            setFriendshipsCache(ownerKeyId, {
              ...cached,
              friendships: next,
            });
          }
        }
        return next;
      });
    },
    [ownerKeyId],
  );

  const getFriendMute = useCallback(
    (friendKeyId: string) => {
      const friendship = rawFriendships.find(
        (entry) => entry.friendKeyId === friendKeyId,
      );
      if (!friendship) {
        return undefined;
      }
      return {
        messagesMuted: friendship.messagesMuted,
        sharesMuted: friendship.sharesMuted,
      };
    },
    [rawFriendships],
  );

  const toggleFriendDeliveryMute = useCallback(
    async (friendKeyId: string, scope: FriendshipMuteScope) => {
      const friendship = rawFriendships.find(
        (entry) => entry.friendKeyId === friendKeyId,
      );
      if (!friendship) {
        return { ok: false, error: 'Friend not found.' };
      }

      const inflightKey = `${friendKeyId}:${scope}`;
      if (muteToggleInflightRef.current.has(inflightKey)) {
        return { ok: false, error: 'Update already in progress.' };
      }

      const isMuted =
        scope === 'messages'
          ? friendship.messagesMuted
          : friendship.sharesMuted;
      const nextMuted = !isMuted;

      muteToggleInflightRef.current.add(inflightKey);
      startTransition(() => {
        setFriendDeliveryMuteLocally(friendKeyId, scope, nextMuted);
      });

      try {
        if (isMuted) {
          await api.unmuteFriend({ friendKeyId, scope });
        } else {
          await api.muteFriend({ friendKeyId, scope });
        }
        return { ok: true };
      } catch (e) {
        startTransition(() => {
          setFriendDeliveryMuteLocally(friendKeyId, scope, isMuted);
        });
        return {
          ok: false,
          error: e instanceof Error ? e.message : 'Failed to update mute.',
        };
      } finally {
        muteToggleInflightRef.current.delete(inflightKey);
      }
    },
    [api, rawFriendships, setFriendDeliveryMuteLocally],
  );

  useEffect(() => {
    if (!ownerKeyId || !addLocalUser || rawFriendships.length === 0) {
      return;
    }

    void (async () => {
      for (const friendship of rawFriendships) {
        const token = friendship.invitationToken;
        if (!token) {
          continue;
        }

        const label = invitationLabelByToken[token]?.trim();
        if (!label) {
          continue;
        }
        if (usernameByKeyId[friendship.friendKeyId]) {
          continue;
        }

        try {
          await saveFeedntUser(ownerKeyId, label, {
            keyId: friendship.friendKeyId,
            mlDsaPublicKey: friendship.mlDsaPublicKey,
            mlKemPublicKey: friendship.mlKemPublicKey,
          });
          addLocalUser({ keyId: friendship.friendKeyId, username: label });
        } catch {
          /* username may already be taken by another key */
        }
      }
    })();
  }, [
    addLocalUser,
    invitationLabelByToken,
    ownerKeyId,
    rawFriendships,
    usernameByKeyId,
  ]);

  const friends = useMemo(
    () =>
      mapFriendshipsToFriends(
        rawFriendships,
        usernameByKeyId,
        invitationLabelByToken,
      ),
    [rawFriendships, usernameByKeyId, invitationLabelByToken],
  );

  const friendKeyIds = useMemo(
    () => friends.map((friend) => friend.keyId),
    [friends],
  );

  const friendLabels = useMemo(
    () => friends.map((friend) => friend.label),
    [friends],
  );

  return useMemo(
    () => ({
      friends,
      friendKeyIds,
      friendLabels,
      invitationLabelByToken,
      incomingRequests,
      outgoingRequests,
      pendingInvitations,
      friendshipsLoading,
      friendshipsError,
      usersLoading,
      usersHasData,
      usersError,
      ensureFriendshipsLoaded,
      ensureUsersLoaded,
      refresh,
      updateInvitationLabel,
      markMessageHistorySharedLocally,
      getFriendMute,
      toggleFriendDeliveryMute,
    }),
    [
      ensureFriendshipsLoaded,
      ensureUsersLoaded,
      friendKeyIds,
      friendLabels,
      friends,
      friendshipsError,
      friendshipsLoading,
      getFriendMute,
      incomingRequests,
      invitationLabelByToken,
      markMessageHistorySharedLocally,
      outgoingRequests,
      pendingInvitations,
      refresh,
      toggleFriendDeliveryMute,
      updateInvitationLabel,
      usersError,
      usersHasData,
      usersLoading,
    ],
  );
}
