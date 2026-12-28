import { validateBaseJsonText } from '@/utils/validateBaseJsonText.ts';

export const ONE_TO_ONE_LAST_RECIPIENT_STORAGE_KEY =
  'social-fe-one-to-one-last-recipient';

type LastRecipientByUser = Record<string, string>;

function readLastRecipientByUser(): LastRecipientByUser {
  try {
    const raw = localStorage.getItem(ONE_TO_ONE_LAST_RECIPIENT_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const base = validateBaseJsonText(raw);
    if (base.ok === false) {
      return {};
    }
    const result: LastRecipientByUser = {};
    for (const [loggedInUsername, recipientUsername] of Object.entries(
      base.parsed,
    )) {
      if (
        typeof loggedInUsername === 'string' &&
        typeof recipientUsername === 'string' &&
        loggedInUsername &&
        recipientUsername
      ) {
        result[loggedInUsername] = recipientUsername;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeLastRecipientByUser(map: LastRecipientByUser): void {
  try {
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(ONE_TO_ONE_LAST_RECIPIENT_STORAGE_KEY);
      return;
    }
    localStorage.setItem(
      ONE_TO_ONE_LAST_RECIPIENT_STORAGE_KEY,
      JSON.stringify(map),
    );
  } catch {
    /* ignore quota / privacy mode */
  }
}

export function loadLastOneToOneRecipientUsername(
  loggedInUsername: string,
): string | null {
  const trimmed = loggedInUsername.trim();
  if (!trimmed) {
    return null;
  }
  return readLastRecipientByUser()[trimmed] ?? null;
}

export function resolveInitialOneToOneRecipientUsername(
  loggedInUsername: string | undefined,
): string | null {
  if (!loggedInUsername) {
    return null;
  }
  return loadLastOneToOneRecipientUsername(loggedInUsername);
}

/** Shown in the 1:1 header when no recipient has been chosen yet. */
export const ONE_TO_ONE_DEFAULT_RECIPIENT_LABEL = 'Recipient';

export function resolveInitialOneToOneRecipientLabel(
  loggedInUsername: string | undefined,
): string {
  return (
    resolveInitialOneToOneRecipientUsername(loggedInUsername) ??
    ONE_TO_ONE_DEFAULT_RECIPIENT_LABEL
  );
}

/**
 * Drops the logged-in user's saved last-recipient when that recipient no
 * longer has a stored key on this device.
 *
 * The last-recipient map lives in localStorage and survives IndexedDB
 * migrations, so after the v11/v12 PQ archive moved a recipient's record out
 * of the active `users` store the map can still point at a name that no longer
 * resolves to a key. Rendering it as the conversation peer would show a ghost
 * recipient that cannot be messaged. Returns the removed recipient username
 * (so callers can reset any UI showing it), or `null` when nothing was stale.
 */
export function pruneStaleLastOneToOneRecipient(
  loggedInUsername: string,
  knownUsernames: Iterable<string>,
): string | null {
  const trimmed = loggedInUsername.trim();
  if (!trimmed) {
    return null;
  }

  const map = readLastRecipientByUser();
  const recipient = map[trimmed];
  if (!recipient) {
    return null;
  }

  const known = new Set(knownUsernames);
  if (known.has(recipient)) {
    return null;
  }

  delete map[trimmed];
  writeLastRecipientByUser(map);
  return recipient;
}

export function saveLastOneToOneRecipientUsername(
  loggedInUsername: string,
  recipientUsername: string,
): void {
  const trimmedLoggedIn = loggedInUsername.trim();
  const trimmedRecipient = recipientUsername.trim();
  if (!trimmedLoggedIn || !trimmedRecipient) {
    return;
  }

  const map = readLastRecipientByUser();
  map[trimmedLoggedIn] = trimmedRecipient;
  writeLastRecipientByUser(map);
}

export function clearLastOneToOneRecipientStorage(): void {
  try {
    localStorage.removeItem(ONE_TO_ONE_LAST_RECIPIENT_STORAGE_KEY);
  } catch {
    /* ignore quota / privacy mode */
  }
}
