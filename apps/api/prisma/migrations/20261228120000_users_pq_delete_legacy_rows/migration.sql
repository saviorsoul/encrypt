-- v10 PQ credentials replace the legacy P-256 publicKey Json. Legacy rows
-- cannot satisfy the new NOT NULL columns, so they are removed first
DELETE FROM "users";
