import { HKDF_INFO_VERSION, MANIFEST_WRAP } from '../constants/manifest.ts';

const utf8 = new TextEncoder();

/**
 * HKDF `info` for v10 DEK-wrap KEK derivation — context binding per
 * [ADR 0027] (NIST SP 800-56A Rev. 3 §5.8 / SP 800-56C Rev. 2 one-step KDF
 * alignment; closes the alignment plan's `hkdf-fixedinfo` item).
 *
 * The KEK binds the ML-KEM shared secret to the wrap scheme and both party
 * identities:
 *
 * ```
 * info = UTF-8("<wrap>|<infoVersion>|sender=<senderKeyId>|recipient=<recipientKeyId>")
 * ```
 *
 * - `<wrap>` — the wire wrap identifier (`mlkem768-hkdf-aes`), so the
 *   derivation is self-describing and stays algorithm-agile across wrap
 *   registries (a future `mlkem1024-…` wrap derives different keys).
 * - `<infoVersion>` — `HKDF_INFO_VERSION` (`manifest-v5`); bump on any change
 *   to this structure.
 * - `<senderKeyId>` / `<recipientKeyId>` — v10 addresses: base64url SHA-256
 *   thumbprints of the ML-DSA-65 public keys. For share shards these are the
 *   **sharer's** keyId and the new recipient's keyId.
 *
 * Deliberately **not** bound (ADR 0027, Decision 4): the KEM ciphertext
 * (K is already a function of it via the ikm), the recipient's ML-KEM public
 * key (not echoed on the wire per decision D2; binding it would break ADR 0026
 * rotation), and `messageId` (the AES-GCM tag on the DEK wrap already ties
 * shard ↔ body). The per-shard random 32-byte `salt` keeps its nonce-like
 * role; the context lives in `info`.
 *
 * `info` is never on the wire — encrypt and decrypt recompute it from the
 * signed core (sender key) + the shard's `keyId` (recipient) — so the binding
 * requires no wire-format change.
 */
export function manifestKekHkdfInfo(
  senderKeyId: string,
  recipientKeyId: string,
): Uint8Array<ArrayBuffer> {
  return utf8.encode(
    `${MANIFEST_WRAP}|${HKDF_INFO_VERSION}|sender=${senderKeyId}|recipient=${recipientKeyId}`,
  );
}
