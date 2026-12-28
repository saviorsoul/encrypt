import { beforeEach, describe, expect, it } from 'vitest';
import {
  ONE_TO_ONE_DEFAULT_RECIPIENT_LABEL,
  ONE_TO_ONE_LAST_RECIPIENT_STORAGE_KEY,
  loadLastOneToOneRecipientUsername,
  pruneStaleLastOneToOneRecipient,
  resolveInitialOneToOneRecipientLabel,
  saveLastOneToOneRecipientUsername,
} from './lastOneToOneRecipient.ts';

describe('lastOneToOneRecipient', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  describe('save / load', () => {
    it('round-trips the last recipient for a logged-in user', () => {
      saveLastOneToOneRecipientUsername('alice', 'bob');
      expect(loadLastOneToOneRecipientUsername('alice')).toBe('bob');
    });

    it('falls back to the default label when nothing is stored', () => {
      expect(resolveInitialOneToOneRecipientLabel('alice')).toBe(
        ONE_TO_ONE_DEFAULT_RECIPIENT_LABEL,
      );
      expect(resolveInitialOneToOneRecipientLabel(undefined)).toBe(
        ONE_TO_ONE_DEFAULT_RECIPIENT_LABEL,
      );
    });
  });

  describe('pruneStaleLastOneToOneRecipient', () => {
    it('returns null and keeps the entry when the recipient still has a key', () => {
      saveLastOneToOneRecipientUsername('alice', 'bob');

      const pruned = pruneStaleLastOneToOneRecipient('alice', ['alice', 'bob']);

      expect(pruned).toBeNull();
      expect(loadLastOneToOneRecipientUsername('alice')).toBe('bob');
    });

    it('removes and returns the recipient when it no longer has a key', () => {
      saveLastOneToOneRecipientUsername('alice', 'bob');

      const pruned = pruneStaleLastOneToOneRecipient('alice', ['alice']);

      expect(pruned).toBe('bob');
      expect(loadLastOneToOneRecipientUsername('alice')).toBeNull();
    });

    it('is a no-op when the logged-in user has no saved recipient', () => {
      const pruned = pruneStaleLastOneToOneRecipient('alice', ['bob']);

      expect(pruned).toBeNull();
      expect(
        localStorage.getItem(ONE_TO_ONE_LAST_RECIPIENT_STORAGE_KEY),
      ).toBeNull();
    });

    it('only prunes the logged-in user and leaves other users untouched', () => {
      saveLastOneToOneRecipientUsername('alice', 'bob');
      saveLastOneToOneRecipientUsername('carol', 'dave');

      const pruned = pruneStaleLastOneToOneRecipient('alice', [
        'carol',
        'dave',
      ]);

      expect(pruned).toBe('bob');
      // Carol's entry survives; only alice's stale entry was removed.
      expect(loadLastOneToOneRecipientUsername('carol')).toBe('dave');
      expect(loadLastOneToOneRecipientUsername('alice')).toBeNull();
    });

    it('clears the storage key entirely when it was the only entry', () => {
      saveLastOneToOneRecipientUsername('alice', 'bob');

      pruneStaleLastOneToOneRecipient('alice', []);

      expect(
        localStorage.getItem(ONE_TO_ONE_LAST_RECIPIENT_STORAGE_KEY),
      ).toBeNull();
    });
  });
});
