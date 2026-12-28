-- Wipe the user-generated tree left dangling by the removed legacy users.
-- CASCADE covers the comments/shares -> messages foreign keys.
TRUNCATE "user_friendships", "friendship_requests", "friend_invitations", "message_key_manifest_shards", "messages", "shares", "comments" CASCADE;