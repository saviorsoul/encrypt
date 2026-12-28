/** Mirrors apps/encrypt/web MAX_IMPORT_JSON_FILE_BYTES — bodyParser jsonLimit. */
export const MAX_BODY_BYTES = 5 * 1024 * 1024;

export {
  MANIFEST_VERSION,
  MANIFEST_WRAP,
} from '@encrypt/core/constants/manifest';

export {
  MANIFEST_SHARE_VERSION,
  MANIFEST_SHARE_WRAP,
} from '@encrypt/core/constants/manifestShare';

export { COMMENT_VERSION, COMMENT_WRAP } from '@encrypt/core/constants/comment';

export {
  DEFAULT_INBOX_LIMIT,
  MAX_BASE64_FIELD_LENGTH,
  MAX_INBOX_LIMIT,
} from '@encrypt/schemas';

export {
  AES_GCM_IV_BASE64_LENGTH,
  MAX_CONTENT_CIPHERTEXT_BASE64_LENGTH,
  MAX_CONTENT_PLAINTEXT_LENGTH,
} from '@encrypt/core/constants/contentLimits';
