import { readPrivateKeyEnvelopeFromText } from './privateKeyJwkText.ts';

export const FILE_SELECTION_CANCELLED = 'No private key file selected.';

/** Desktop browsers without `<input type="file">` cancel need a focus fallback. */
const FILE_PICKER_FOCUS_CANCEL_MS = 500;

/**
 * Picked private key file: an ADR 0025 envelope (v10) rather than a bare JWK.
 *
 * Proposal: rename to `PickedPrivateKeyFile` — the `.jwk` payload became a
 * multi-key envelope (ADR 0025).
 */
export type PickedPrivateKeyJwkFile = {
  envelope: ReturnType<typeof readPrivateKeyEnvelopeFromText>;
  fileName: string;
};

function supportsFileInputCancelEvent(input: HTMLInputElement): boolean {
  return 'oncancel' in input;
}

function isMobileTouchFilePickerDevice(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }

  if (/iPad|iPhone|iPod|Android/i.test(navigator.userAgent)) {
    return true;
  }

  // iPadOS may report MacIntel while still using the mobile file picker.
  return navigator.maxTouchPoints > 1 && /MacIntel/.test(navigator.platform);
}

function shouldUseFilePickerFocusCancellationFallback(
  input: HTMLInputElement,
): boolean {
  if (supportsFileInputCancelEvent(input)) {
    return false;
  }

  // iOS/Android fire window focus before the change event; the fallback
  // rejects a successful pick as cancelled.
  if (isMobileTouchFilePickerDevice()) {
    return false;
  }

  return true;
}

export function pickPrivateKeyJwkFileWithName(): Promise<PickedPrivateKeyJwkFile> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.jwk,.json,application/json';
    input.style.display = 'none';

    let settled = false;
    let focusCancelTimer: number | undefined;

    const rejectCancelled = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(FILE_SELECTION_CANCELLED));
    };

    const cleanup = () => {
      if (focusCancelTimer !== undefined) {
        clearTimeout(focusCancelTimer);
        focusCancelTimer = undefined;
      }
      input.removeEventListener('change', onChange);
      input.removeEventListener('cancel', onCancel);
      window.removeEventListener('focus', onWindowFocus);
      input.remove();
    };

    const onChange = () => {
      const file = input.files?.[0];
      if (!file) {
        rejectCancelled();
        return;
      }
      if (settled) return;
      settled = true;
      cleanup();
      void file.text().then(
        (text) =>
          resolve({
            envelope: readPrivateKeyEnvelopeFromText(text),
            fileName: file.name,
          }),
        reject,
      );
    };

    const onCancel = () => {
      rejectCancelled();
    };

    const onWindowFocus = () => {
      focusCancelTimer = window.setTimeout(() => {
        if (!input.files?.length) {
          rejectCancelled();
        }
      }, FILE_PICKER_FOCUS_CANCEL_MS);
    };

    input.addEventListener('change', onChange);
    input.addEventListener('cancel', onCancel);
    if (shouldUseFilePickerFocusCancellationFallback(input)) {
      window.addEventListener('focus', onWindowFocus, { once: true });
    }

    document.body.appendChild(input);
    input.click();
  });
}

/**
 * Pick a private key file from the browser file input.
 *
 * Proposal: rename to `pickPrivateKeyEnvelopeFile` — the picked file is an
 * ADR 0025 envelope, not a bare JWK. Name kept for call-site continuity.
 */
export function pickPrivateKeyJwkFile(): Promise<
  ReturnType<typeof readPrivateKeyEnvelopeFromText>
> {
  return pickPrivateKeyJwkFileWithName().then((picked) => picked.envelope);
}

/**
 * Pick a private key file via the Electron native dialog.
 *
 * Proposal: rename to `pickPrivateKeyEnvelopeInElectronNativeDialog` — see
 * {@link pickPrivateKeyJwkFile}. Name kept for call-site continuity.
 */
export async function pickPrivateKeyJwkInElectronNativeDialog(): Promise<
  ReturnType<typeof readPrivateKeyEnvelopeFromText>
> {
  const pickPrivateKeyJwkText = (
    window as Window & {
      electron?: {
        pickPrivateKeyJwkText?: () => Promise<{
          cancelled?: boolean;
          error?: string;
          text?: string;
        }>;
      };
    }
  ).electron?.pickPrivateKeyJwkText;

  if (!pickPrivateKeyJwkText) {
    throw new Error('Native private key picker is not available.');
  }

  const result = await pickPrivateKeyJwkText();
  if (result.cancelled) {
    throw new Error(FILE_SELECTION_CANCELLED);
  }
  if (result.error) {
    throw new Error(result.error);
  }
  if (!result.text) {
    throw new Error('Private key file was empty.');
  }
  return readPrivateKeyEnvelopeFromText(result.text);
}
