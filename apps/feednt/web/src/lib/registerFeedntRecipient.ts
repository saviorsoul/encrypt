import {
  loadFeedntUserByUsername,
  saveFeedntUser,
  type FeedntStoredUserKeys,
} from '@feednt/services/db/storedUsers.ts';

export type FeedntRegisteredUser = {
  keyId: string;
  username: string;
};

export type RegisterFeedntRecipientResult =
  | { status: 'registered'; keyId: string; user: FeedntRegisteredUser }
  | {
      status: 'already_saved';
      keyId: string;
      username: string;
    }
  | { status: 'error'; message: string };

function isUserAlreadyExistsError(message: string): boolean {
  return message.startsWith('User already exists');
}

export { isUserAlreadyExistsError };

export type RegisterFeedntRecipientOptions = {
  acceptedInvitationToken?: string;
};

export async function registerFeedntRecipient(
  ownerKeyId: string,
  username: string,
  user: FeedntStoredUserKeys,
  options?: RegisterFeedntRecipientOptions,
): Promise<RegisterFeedntRecipientResult> {
  const trimmedName = username.trim();

  const existing = await loadFeedntUserByUsername(ownerKeyId, trimmedName);
  if (existing) {
    if (existing.keyId === user.keyId) {
      return {
        status: 'already_saved',
        keyId: user.keyId,
        username: existing.username,
      };
    }
    return {
      status: 'error',
      message: `"${trimmedName}" already exists. Choose a unique name.`,
    };
  }

  await saveFeedntUser(ownerKeyId, trimmedName, user, {
    acceptedInvitationToken: options?.acceptedInvitationToken,
  });
  return {
    status: 'registered',
    keyId: user.keyId,
    user: { keyId: user.keyId, username: trimmedName },
  };
}
