import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleListFriendships } from '@/contexts/friendships/application/established/queries/listFriendships/listFriendships.handler.js';
import { handleListFriendshipRequests } from '@/contexts/friendships/application/requests/queries/listFriendshipRequests/listFriendshipRequests.handler.js';
import { handleGetFriendInvitation } from '@/contexts/friendships/application/invitations/queries/getFriendInvitation/getFriendInvitation.handler.js';

const friendshipRepoMocks = vi.hoisted(() => ({
  listFriendshipsWithKeys: vi.fn(),
  listPendingRequestsForUser: vi.fn(),
  serializeFriendshipRequests: vi.fn(),
}));

const invitationRepoMocks = vi.hoisted(() => ({
  findByToken: vi.fn(),
}));

const userRepoMocks = vi.hoisted(() => ({
  findKeyRecordsByKeyIds: vi.fn(),
}));

vi.mock(
  '@/contexts/friendships/infrastructure/prismaFriendshipRepository.js',
  () => ({ friendshipRepository: friendshipRepoMocks }),
);

vi.mock(
  '@/contexts/friendships/infrastructure/prismaFriendInvitationRepository.js',
  () => ({ friendInvitationRepository: invitationRepoMocks }),
);

vi.mock('@/contexts/users/index.js', () => ({
  userRepository: userRepoMocks,
}));

describe('friend key distribution', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('lists friendships with the friend full key record', async () => {
    friendshipRepoMocks.listFriendshipsWithKeys.mockResolvedValue([
      {
        friendKeyId: 'friend-key-id',
        mlDsaPublicKey: 'friend-ml-dsa-public-key',
        mlKemPublicKey: 'friend-ml-kem-public-key',
        bindingCredential: 'friend-binding-credential',
        createdAt: new Date('2026-12-28T10:00:00.000Z'),
        invitationToken: 'invitation-token',
        messageHistorySharedAt: null,
        messagesMuted: false,
        sharesMuted: true,
      },
    ]);

    await expect(
      handleListFriendships({ ownerKeyId: 'owner-key-id' }),
    ).resolves.toEqual([
      {
        friendKeyId: 'friend-key-id',
        mlDsaPublicKey: 'friend-ml-dsa-public-key',
        mlKemPublicKey: 'friend-ml-kem-public-key',
        bindingCredential: 'friend-binding-credential',
        invitationToken: 'invitation-token',
        createdAt: '2026-12-28T10:00:00.000Z',
        messageHistorySharedAt: null,
        messagesMuted: false,
        sharesMuted: true,
      },
    ]);
  });

  it('attaches counterparty key records and drops requests without one', async () => {
    const serializedIncoming = {
      requesterKeyId: 'requester-key-id',
      targetKeyId: 'owner-key-id',
      invitationToken: 'incoming-token',
      status: 'pending',
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
    };
    const serializedOutgoing = {
      requesterKeyId: 'owner-key-id',
      targetKeyId: 'unregistered-target-key-id',
      invitationToken: 'outgoing-token',
      status: 'pending',
      createdAt: '2026-12-28T09:00:00.000Z',
      updatedAt: '2026-12-28T09:00:00.000Z',
    };
    friendshipRepoMocks.listPendingRequestsForUser.mockResolvedValue({
      incoming: [{}],
      outgoing: [{}],
    });
    friendshipRepoMocks.serializeFriendshipRequests
      .mockReturnValueOnce([serializedIncoming])
      .mockReturnValueOnce([serializedOutgoing]);
    userRepoMocks.findKeyRecordsByKeyIds.mockResolvedValue(
      new Map([
        [
          'requester-key-id',
          {
            mlDsaPublicKey: 'requester-ml-dsa-public-key',
            mlKemPublicKey: 'requester-ml-kem-public-key',
            bindingCredential: 'requester-binding-credential',
          },
        ],
      ]),
    );

    const result = await handleListFriendshipRequests({
      keyId: 'owner-key-id',
    });

    expect(userRepoMocks.findKeyRecordsByKeyIds).toHaveBeenCalledWith([
      'requester-key-id',
      'unregistered-target-key-id',
    ]);
    expect(result.incoming).toEqual([
      {
        ...serializedIncoming,
        mlDsaPublicKey: 'requester-ml-dsa-public-key',
        mlKemPublicKey: 'requester-ml-kem-public-key',
        bindingCredential: 'requester-binding-credential',
      },
    ]);
    expect(result.outgoing).toEqual([]);
  });

  it('returns the inviter key record with a public invitation', async () => {
    invitationRepoMocks.findByToken.mockResolvedValue({
      token: 'invitation-token',
      inviterKeyId: 'inviter-key-id',
      status: 'pending',
      inviteeKeyId: null,
      createdAt: new Date('2026-12-28T08:00:00.000Z'),
      consumedAt: null,
    });
    userRepoMocks.findKeyRecordsByKeyIds.mockResolvedValue(
      new Map([
        [
          'inviter-key-id',
          {
            mlDsaPublicKey: 'inviter-ml-dsa-public-key',
            mlKemPublicKey: 'inviter-ml-kem-public-key',
            bindingCredential: 'inviter-binding-credential',
          },
        ],
      ]),
    );

    await expect(
      handleGetFriendInvitation({ token: 'invitation-token' }),
    ).resolves.toEqual({
      token: 'invitation-token',
      status: 'pending',
      inviterKeyId: 'inviter-key-id',
      inviterMlDsaPublicKey: 'inviter-ml-dsa-public-key',
      inviterMlKemPublicKey: 'inviter-ml-kem-public-key',
      inviterBindingCredential: 'inviter-binding-credential',
      createdAt: '2026-12-28T08:00:00.000Z',
    });
  });

  it('404s a public invitation whose inviter has no key record', async () => {
    invitationRepoMocks.findByToken.mockResolvedValue({
      token: 'invitation-token',
      inviterKeyId: 'inviter-key-id',
      status: 'pending',
      inviteeKeyId: null,
      createdAt: new Date('2026-12-28T08:00:00.000Z'),
      consumedAt: null,
    });
    userRepoMocks.findKeyRecordsByKeyIds.mockResolvedValue(new Map());

    await expect(
      handleGetFriendInvitation({ token: 'invitation-token' }),
    ).rejects.toMatchObject({ status: 404 });
  });
});
