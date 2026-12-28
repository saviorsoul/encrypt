export const COMMENT_VERSION = 2 as const;
export const COMMENT_WRAP = 'message-bound-aes' as const;

/**
 * Comment key derivation is unchanged by the v10 migration (ADR 0024 / plan
 * §6.3): `commentKey = HKDF(parent DEK, salt)` never touched ECDH or ES256, so
 * the wrap and HKDF info stay — only the signature moves to ML-DSA-65.
 */
export const COMMENT_HKDF_INFO = new TextEncoder().encode('comment-v1:content');
