import { useCallback, useRef, type SyntheticEvent } from 'react';
import './picker-dialog.css';

export function usePickerDialog(onClosed: () => void, onClosing?: (dialog: HTMLDialogElement) => void) {
  const ref = useRef<HTMLDialogElement>(null);
  const show = useCallback(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      if (document.documentElement.hasAttribute('data-pointer-input'))
        dialog.focus({ preventScroll: true });
    }
  }, []);

  function close() {
    const dialog = ref.current;
    if (!dialog?.open || dialog.inert) return false;
    dialog.inert = true;
    // A second Escape can trigger a non-cancelable native close during the fade.
    dialog.setAttribute('closedby', 'none');
    onClosing?.(dialog);
    const finish = () => {
      if (ref.current !== dialog) return;
      if (dialog.open) dialog.close();
      dialog.removeAttribute('closedby');
      dialog.inert = false;
    };
    // Wait only for the dialog itself. Cards inside it can animate indefinitely.
    const animations = dialog.getAnimations();
    if (animations.length) void Promise.allSettled(animations.map((a) => a.finished)).then(finish);
    else finish();
    return true;
  }

  const dialogProps = {
    ref,
    'data-picker-dialog': '',
    onCancel(event: SyntheticEvent<HTMLDialogElement>) {
      // The MV options dialog is a React ancestor of the character picker portal.
      event.stopPropagation();
      event.preventDefault();
      close();
    },
    onClose(event: SyntheticEvent<HTMLDialogElement>) {
      event.stopPropagation();
      if (!event.currentTarget.open) onClosed();
    },
    onClick(event: SyntheticEvent<HTMLDialogElement>) {
      if (event.target === event.currentTarget) close();
    },
  };
  return { dialogProps, show, close };
}
