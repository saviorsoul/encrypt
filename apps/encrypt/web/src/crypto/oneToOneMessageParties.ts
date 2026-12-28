import { mlDsaPublicKeyFromBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import type { PublicKeyMaterial } from '@encrypt/core/crypto/pq/pqPublicKeyMaterial';
import { parseManifestPayload } from '@/crypto/manifestDecrypt.ts';
import {
  loadStoredPublicKeyMaterialByKeyId,
  publicKeyMaterialFromStoredRecord,
} from '@/services/db/storedPublicKeys.ts';
import type { PartyKeyIds } from '@/types/oneToOne.ts';

export type MessagePartyKeyIds = {
  senderKeyId: string;
  recipientKeyId: string;
};

/**
 * Parse the two parties of a 1:1 manifest.
 *
 * Signature change vs v9: the sender address is the synchronous SHA-256
 * thumbprint of the manifest's ML-DSA-65 public key (v10 carries
 * `senderMlDsaPublicKey` instead of `senderPublicJwk`). Kept `async` for
 * call-site continuity even though parsing is now synchronous.
 */
export async function getMessagePartyKeyIdsFromPayload(
  payloadJson: string,
): Promise<MessagePartyKeyIds> {
  const manifest = parseManifestPayload(payloadJson);
  const senderKeyId = mlDsaPublicKeyKeyId(
    mlDsaPublicKeyFromBase64(manifest.senderMlDsaPublicKey),
  );
  const keyIds = Object.keys(manifest.keyManifest);

  if (keyIds.length !== 2) {
    throw new Error('Expected a 1-to-1 message with exactly two parties.');
  }

  const recipientKeyId = keyIds.find((keyId) => keyId !== senderKeyId);
  if (!recipientKeyId) {
    throw new Error('Could not resolve message parties from key manifest.');
  }

  return { senderKeyId, recipientKeyId };
}

export function messageBelongsToConversation(
  messageParties: MessagePartyKeyIds,
  partyKeyIds: PartyKeyIds,
): boolean {
  const { senderKeyId, recipientKeyId } = partyKeyIds;
  if (!senderKeyId || !recipientKeyId) {
    return false;
  }

  const messagePartySet = new Set([
    messageParties.senderKeyId,
    messageParties.recipientKeyId,
  ]);
  return (
    messagePartySet.has(senderKeyId) && messagePartySet.has(recipientKeyId)
  );
}

export function getPeerKeyIdForViewer(
  viewerKeyId: string,
  messageParties: MessagePartyKeyIds,
): string {
  if (viewerKeyId === messageParties.senderKeyId) {
    return messageParties.recipientKeyId;
  }
  if (viewerKeyId === messageParties.recipientKeyId) {
    return messageParties.senderKeyId;
  }

  throw new Error('Your public key is not a party to this message.');
}

/**
 * Resolve a peer's v10 public key material from the local user directory.
 *
 * Replaces the v9 `resolvePeerPublicJwk` /
 * `recoverPeerPublicJwkFromStoredThread` / `getPublicJwkFromManifestForKeyId`
 * JWK paths: v10 manifests no longer embed the peer's public key (decision
 * D2 — keys are exchanged out-of-band), so a peer that is not stored cannot
 * be recovered from a manifest and this returns null. The UI must direct the
 * user to add the peer via their public key material instead.
 *
 * Proposal: rename to `loadPeerPublicKeyMaterial` — kept the `resolve...`
 * prefix for call-site continuity.
 */
export async function resolvePeerPublicKeyMaterial(
  peerKeyId: string,
): Promise<PublicKeyMaterial | null> {
  const stored = await loadStoredPublicKeyMaterialByKeyId(peerKeyId);
  if (!stored) {
    return null;
  }

  return publicKeyMaterialFromStoredRecord(stored);
}
