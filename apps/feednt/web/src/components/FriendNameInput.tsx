import React, { useCallback } from 'react';
import { LocalNameInput } from '@feednt/components/LocalNameInput.tsx';
import { saveFeedntUser } from '@feednt/services/db/storedUsers.ts';

type FriendNameInputProps = {
  friendKeyId: string;
  mlDsaPublicKey: string;
  mlKemPublicKey: string;
  ownerKeyId: string;
  existingUsernames: string[];
  currentUsername?: string;
  initialValue?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  onSaved: (input: { keyId: string; username: string }) => void;
  onEditEnd?: () => void;
};

export function FriendNameInput({
  friendKeyId,
  mlDsaPublicKey,
  mlKemPublicKey,
  ownerKeyId,
  existingUsernames,
  currentUsername = '',
  initialValue = '',
  autoFocus = false,
  disabled = false,
  onSaved,
  onEditEnd,
}: FriendNameInputProps) {
  const handleSave = useCallback(
    async (name: string) => {
      await saveFeedntUser(ownerKeyId, name, {
        keyId: friendKeyId,
        mlDsaPublicKey,
        mlKemPublicKey,
      });
      onSaved({ keyId: friendKeyId, username: name });
    },
    [friendKeyId, onSaved, ownerKeyId, mlDsaPublicKey, mlKemPublicKey],
  );

  return (
    <LocalNameInput
      existingNames={existingUsernames}
      currentName={currentUsername}
      initialValue={initialValue}
      autoFocus={autoFocus}
      disabled={disabled}
      onSave={handleSave}
      onEditEnd={onEditEnd}
    />
  );
}
