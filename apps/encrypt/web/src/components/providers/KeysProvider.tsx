import React, { createContext, type ReactNode } from 'react';
import type { ManifestSenderIdentity } from '@encrypt/core/types/manifest';
import type { PublicKeyMaterial } from '@encrypt/core/crypto/pq/pqPublicKeyMaterial';
import type { PrivateKeyEnvelope } from '@encrypt/core/crypto/pq/pqKeyEnvelope';
import { useKeys } from '@/hooks/useKeys.ts';

export type KeysContextValue = {
  loading: boolean;
  /**
   * The signed-in user's v10 identity (keyId + ML-DSA-65 + ML-KEM-768 public
   * keys). Proposal: `senderIdentity` replaces the v9 `publicKey`/`publicKeyJwk`
   * pair — the identity is a PQ key pair, not a single ECDH key.
   */
  senderIdentity: ManifestSenderIdentity | null;
  /**
   * The signed-in user's full exchange artifact (public keys + signed binding
   * credential) for paste-ready export. Proposal: `senderPublicKeyMaterial`.
   */
  senderMaterial: PublicKeyMaterial | null;
  needsPrivateKeyDownload: boolean;
  privateKeySaved: boolean;
  /**
   * Private key envelope pending download during first-time setup.
   * Proposal: `pendingPrivateKeyEnvelope` replaces `pendingPrivateKeyJwk`.
   */
  pendingPrivateKeyEnvelope: PrivateKeyEnvelope | null;
  privateKeyDownloadFilename: string | null;
  ensurePendingPrivateKey: () => Promise<void>;
  downloadPendingPrivateKey: () => Promise<string>;
};

export const KeysContext = createContext<KeysContextValue | null>(null);

export function KeysProvider({ children }: { children: ReactNode }) {
  const keys = useKeys();

  return <KeysContext value={keys}>{children}</KeysContext>;
}
