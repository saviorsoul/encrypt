import type { KeyManifestMap } from '../types/manifest.ts';
import type {
  AuthoredMessagesPageResponse,
  InboxPageResponse,
  InboxOrder,
  InboxSort,
  StoredComment,
} from '../feed/types.ts';
import type {
  CreateShareResponse,
  CreateShareBatchResponse,
} from '../feed/shareAccess.ts';
import {
  type FeedApiAuthProvider,
  type FeedApiPerRequestAuth,
  type FeedApiAuthHeaderOptions,
  resolveAuthHeaderRecord,
  captureFeedApiNextNonce,
} from './feedApiAuth.ts';
import {
  buildAuthRequestDescriptorFromParts,
  parseAuthRequestUrl,
  type AuthRequestDescriptor,
} from '../crypto/authProof.ts';

export type {
  FeedApiAuthProvider,
  FeedApiPerRequestAuth,
  FeedApiAuthHeaderOptions,
} from './feedApiAuth.ts';
export {
  createFeedApiAuthProvider,
  clearFeedApiAuthState,
  releaseFeedApiAuthKeySwitch,
  captureFeedApiNextNonce,
  handleFeedApiAuthStorageEvent,
} from './feedApiAuth.ts';

export type FeedApiConfig = {
  baseUrl: string;
  fetch?: typeof fetch;
  auth?: FeedApiAuthProvider;
  beforeSign?: (
    request: AuthRequestDescriptor,
    options?: FeedApiAuthHeaderOptions,
  ) => Promise<void>;
};

export type FeedApiRequestOptions = {
  auth?: FeedApiPerRequestAuth;
};

export type { CreateShareResponse, CreateShareBatchResponse };

export type CreateShareRequest = {
  share: Record<string, unknown>;
  keyManifest: KeyManifestMap;
  messageId?: string;
  parentMessage?: Record<string, unknown>;
};

export type CreateShareBatchRequest = {
  shares: CreateShareRequest[];
};

export type CreateMessageRequest = {
  version: number;
  wrap: string;
  senderMlDsaPublicKey: string;
  encryptedContent: Record<string, unknown>;
  senderSignature: string;
  keyManifest: KeyManifestMap;
};

/**
 * Published key material for a registered user (ADR 0024): the ML-DSA-65
 * identity key, the ML-KEM-768 recipient key, and the ML-DSA binding
 * credential signing `{ keyId, mlKemPublicKey }`. Keys are standard Base64;
 * clients verify the credential before trusting `mlKemPublicKey`.
 */
export type UserKeyRecord = {
  mlDsaPublicKey: string;
  mlKemPublicKey: string;
  bindingCredential: string;
};

export type FriendshipRequest = {
  requesterKeyId: string;
  targetKeyId: string;
  invitationToken: string;
  status: 'pending' | 'rejected';
  createdAt: string;
  updatedAt: string;
};

/** List-endpoint shape: counterparty keys are always present (requests for
 * unregistered counterparties are filtered out server-side). */
export type FriendshipRequestWithKeys = FriendshipRequest & UserKeyRecord;

export type Friendship = {
  friendKeyId: string;
  invitationToken: string | null;
  messageHistorySharedAt: string | null;
  messagesMuted: boolean;
  sharesMuted: boolean;
  createdAt: string;
} & UserKeyRecord;

export type FriendshipMuteScope = 'messages' | 'shares';

export type CreateFriendshipRequestResult =
  | { status: 'pending'; request: FriendshipRequest }
  | { status: 'accepted' };

export type FriendshipRequests = {
  incoming: FriendshipRequestWithKeys[];
  outgoing: FriendshipRequestWithKeys[];
};

export type FriendInvitation = {
  token: string;
  inviterKeyId: string;
  status: 'pending' | 'consumed';
  inviteeKeyId: string | null;
  createdAt: string;
  consumedAt: string | null;
};

export type FriendInvitationPublic = {
  token: string;
  status: 'pending';
  inviterKeyId: string;
  inviterMlDsaPublicKey: string;
  inviterMlKemPublicKey: string;
  inviterBindingCredential: string;
  createdAt: string;
};

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/$/, '')}${path}`;
}

async function readApiError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    if (typeof body.error === 'string' && body.error) {
      return body.error;
    }
  } catch {
    // ignore JSON parse errors
  }
  return `Request failed (${response.status}).`;
}

export type GetInboxOptions = {
  limit?: number;
  cursorSortAt?: string | null;
  cursorThreadId?: string | null;
  sort?: InboxSort;
  order?: InboxOrder;
};

/** Authored-messages list uses opaque string cursors, not inbox composite cursors. */
export type GetAuthoredMessagesOptions = {
  limit?: number;
  cursor?: string;
  sort?: InboxSort;
  order?: InboxOrder;
  /** ISO timestamp — only messages created strictly before this time. */
  before?: string;
};

export type MarkMessageHistorySharedResult = {
  friendKeyId: string;
  messageHistorySharedAt: string;
};

export function createFeedApi(config: FeedApiConfig) {
  const http = config.fetch ?? fetch;
  const baseUrl = config.baseUrl;
  const auth = config.auth;
  const authConfig = {
    challengeUrl: joinUrl(baseUrl, '/api/auth/challenge'),
    fetch: http,
  };

  async function authHeaders(
    method: string,
    url: string,
    body?: BodyInit | null,
    options?: FeedApiRequestOptions & FeedApiAuthHeaderOptions,
  ): Promise<Record<string, string>> {
    const request = buildAuthRequestDescriptorFromParts(method, url, body);
    if (config.beforeSign && options?.bypassClientNonceCache !== true) {
      await config.beforeSign(request, options);
    }
    return resolveAuthHeaderRecord(
      authConfig,
      request,
      { auth, perRequest: options?.auth },
      { bypassClientNonceCache: options?.bypassClientNonceCache },
    );
  }

  async function sendAuthorized(
    url: string,
    init: RequestInit,
    options?: FeedApiRequestOptions,
  ): Promise<Response> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const method = (init.method ?? 'GET').toUpperCase();
      const proof = await authHeaders(method, url, init.body, {
        ...options,
        bypassClientNonceCache: attempt > 0,
      });
      const headers = new Headers(init.headers);
      for (const [name, value] of Object.entries(proof)) {
        headers.set(name, value);
      }
      const response = await http(url, { ...init, headers });
      const keyId = proof['X-Key-Id'];
      if (keyId) {
        if (auth) {
          auth.captureNextNonceFromResponse(keyId, response);
        } else {
          captureFeedApiNextNonce(keyId, response);
        }
      }
      if (response.status === 401 && attempt === 0) {
        continue;
      }
      return response;
    }
    throw new Error('Authentication failed after retry.');
  }

  async function authorizedFetch(
    path: string,
    init: RequestInit,
    options?: FeedApiRequestOptions,
  ): Promise<Response> {
    return sendAuthorized(joinUrl(baseUrl, path), init, options);
  }

  async function authorizedFetchUrl(
    url: string,
    init: RequestInit,
    options?: FeedApiRequestOptions,
  ): Promise<Response> {
    return sendAuthorized(url, init, options);
  }

  return {
    async getHealth(): Promise<{ status: string }> {
      const response = await http(joinUrl(baseUrl, '/api/health'));
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as { status: string };
    },

    async getInbox(options?: GetInboxOptions): Promise<InboxPageResponse> {
      const params = new URLSearchParams();
      if (options?.limit != null) {
        params.set('limit', String(options.limit));
      }
      if (options?.cursorSortAt) {
        params.set('cursorSortAt', options.cursorSortAt);
      }
      if (options?.cursorThreadId) {
        params.set('cursorThreadId', options.cursorThreadId);
      }
      if (options?.sort) {
        params.set('sort', options.sort);
      }
      if (options?.order) {
        params.set('order', options.order);
      }
      const query = params.toString();
      const response = await authorizedFetchUrl(
        joinUrl(baseUrl, `/api/inbox${query ? `?${query}` : ''}`),
        {},
      );
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as InboxPageResponse;
    },

    async getAuthoredMessages(
      options?: GetAuthoredMessagesOptions,
    ): Promise<AuthoredMessagesPageResponse> {
      const params = new URLSearchParams();
      if (options?.limit != null) {
        params.set('limit', String(options.limit));
      }
      if (options?.cursor) {
        params.set('cursor', options.cursor);
      }
      if (options?.sort) {
        params.set('sort', options.sort);
      }
      if (options?.order) {
        params.set('order', options.order);
      }
      if (options?.before) {
        params.set('before', options.before);
      }
      const query = params.toString();
      const response = await authorizedFetchUrl(
        joinUrl(baseUrl, `/api/messages/authored${query ? `?${query}` : ''}`),
        {},
      );
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as AuthoredMessagesPageResponse;
    },

    async postMessage(body: CreateMessageRequest): Promise<{ id: string }> {
      const response = await authorizedFetch('/api/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as { id: string };
    },

    async postShare(body: CreateShareRequest): Promise<CreateShareResponse> {
      const response = await authorizedFetch('/api/shares', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as CreateShareResponse;
    },

    async postShareBatch(
      body: CreateShareBatchRequest,
    ): Promise<CreateShareBatchResponse> {
      const response = await authorizedFetch('/api/shares/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as CreateShareBatchResponse;
    },

    /** POST raw JSON text without client-side parsing (feed-lab / API testing). */
    async postImportBody(
      path: '/api/messages' | '/api/shares' | '/api/comments',
      body: string,
    ): Promise<{ id: string }> {
      const response = await authorizedFetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as { id: string };
    },

    async getComments(messageId: string): Promise<StoredComment[]> {
      const url = parseAuthRequestUrl(joinUrl(baseUrl, '/api/comments'));
      url.searchParams.set('messageId', messageId);
      const response = await authorizedFetchUrl(url.toString(), {});
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      const rows = (await response.json()) as Array<{
        id: string;
        messageId: string;
        payload: string;
        createdAt: string;
      }>;
      return rows.map((row) => ({
        id: row.id,
        messageId: row.messageId,
        payload: row.payload,
        createdAt: Date.parse(row.createdAt) || Date.now(),
      }));
    },

    async postComment(
      payload: Record<string, unknown>,
    ): Promise<{ id: string }> {
      const response = await authorizedFetch('/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as { id: string };
    },

    async postFriendshipRequest(body: {
      targetKeyId: string;
      invitationToken: string;
    }): Promise<CreateFriendshipRequestResult> {
      const response = await authorizedFetch('/api/friendships/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as CreateFriendshipRequestResult;
    },

    async getFriendshipRequests(): Promise<FriendshipRequests> {
      const response = await authorizedFetchUrl(
        joinUrl(baseUrl, '/api/friendships/requests'),
        {},
      );
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as FriendshipRequests;
    },

    async acceptFriendshipRequest(body: {
      requesterKeyId: string;
    }): Promise<{ status: 'accepted' }> {
      const response = await authorizedFetch(
        '/api/friendships/requests/accept',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as { status: 'accepted' };
    },

    async rejectFriendshipRequest(body: {
      requesterKeyId: string;
    }): Promise<FriendshipRequest> {
      const response = await authorizedFetch(
        '/api/friendships/requests/reject',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as FriendshipRequest;
    },

    async getFriendships(): Promise<Friendship[]> {
      const response = await authorizedFetchUrl(
        joinUrl(baseUrl, '/api/friendships'),
        {},
      );
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      if (response.status === 204) {
        return [];
      }
      return (await response.json()) as Friendship[];
    },

    async deleteFriendship(body: { friendKeyId: string }): Promise<void> {
      const response = await authorizedFetch('/api/friendships', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
    },

    async markMessageHistoryShared(body: {
      friendKeyId: string;
    }): Promise<MarkMessageHistorySharedResult> {
      const response = await authorizedFetch(
        '/api/friendships/history-shared',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as MarkMessageHistorySharedResult;
    },

    async muteFriend(body: {
      friendKeyId: string;
      scope: FriendshipMuteScope;
    }): Promise<{ friendKeyId: string; scope: FriendshipMuteScope }> {
      const response = await authorizedFetch('/api/friendships/mute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as {
        friendKeyId: string;
        scope: FriendshipMuteScope;
      };
    },

    async unmuteFriend(body: {
      friendKeyId: string;
      scope: FriendshipMuteScope;
    }): Promise<void> {
      const response = await authorizedFetch('/api/friendships/mute', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
    },

    async deleteAccount(): Promise<void> {
      const response = await authorizedFetch('/api/account', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
    },

    /** Key upload (ADR 0028): registers or rotates this identity's keys. */
    async postAccountKeys(body: {
      mlKemPublicKey: string;
      bindingCredential: string;
    }): Promise<void> {
      const response = await authorizedFetch('/api/account/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
    },

    async postFriendInvitation(): Promise<FriendInvitation> {
      const response = await authorizedFetch('/api/friend-invitations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as FriendInvitation;
    },

    async getFriendInvitations(): Promise<FriendInvitation[]> {
      const response = await authorizedFetchUrl(
        joinUrl(baseUrl, '/api/friend-invitations'),
        {},
      );
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as FriendInvitation[];
    },

    async deleteFriendInvitation(
      token: string,
    ): Promise<{ status: 'removed' }> {
      const response = await authorizedFetch(
        `/api/friend-invitations/${encodeURIComponent(token)}`,
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        },
      );
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as { status: 'removed' };
    },

    async getFriendInvitation(token: string): Promise<FriendInvitationPublic> {
      const response = await http(
        joinUrl(
          baseUrl,
          `/api/friend-invitations/${encodeURIComponent(token)}`,
        ),
      );
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as FriendInvitationPublic;
    },

    async acceptFriendInvitation(
      token: string,
    ): Promise<{ status: 'accepted' | 'alreadyFriends' }> {
      const response = await authorizedFetch(
        `/api/friend-invitations/${encodeURIComponent(token)}/accept`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        },
      );
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      return (await response.json()) as {
        status: 'accepted' | 'alreadyFriends';
      };
    },
  };
}

export type FeedApi = ReturnType<typeof createFeedApi>;
