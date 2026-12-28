import type { COMMENT_WRAP } from '../constants/comment.ts';
import type { ManifestEncryptedContentSignableBody } from '../types/manifest.ts';

export type CommentSignableBody = {
  version: number;
  wrap: typeof COMMENT_WRAP;
  messageId: string;
  /**
   * Comment v2 (ADR 0024 / plan §6.3): the sender's ML-DSA-65 public key
   * (standard Base64) — replaces the v1 `senderPublicJwk` (P-256 JWK). The
   * comment key derivation (`HKDF(parent DEK, salt)`) is unchanged.
   */
  senderMlDsaPublicKey: string;
  salt: string;
  encryptedContent: ManifestEncryptedContentSignableBody;
};

export interface CommentPayload extends CommentSignableBody {
  /** ML-DSA-65 (FIPS 204) over the signable body, standard Base64. */
  senderSignature: string;
}

export type ParsedCommentImportPayload = CommentPayload;

export type ParseCommentImportPayloadResult =
  | { ok: true; payload: ParsedCommentImportPayload }
  | { ok: false; error: string };
