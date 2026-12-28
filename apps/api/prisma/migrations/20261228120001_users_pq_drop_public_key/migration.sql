-- Legacy P-256 key column, replaced by ml_dsa_public_key + ml_kem_public_key.
ALTER TABLE "users" DROP COLUMN "publicKey";