import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';

interface ModalDialogProps {
  open: boolean;
  kicker: string;
  labelledBy?: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * Accessible native `<dialog>` modal with backdrop click-to-close,
 * sticky header, and scroll reset on open.
 */
export default function ModalDialog({
  open,
  kicker,
  labelledBy = 'panel-title',
  onClose,
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
      if (bodyRef.current) {
        bodyRef.current.scrollTop = 0;
      }
      dialog.scrollTop = 0;
      closeButtonRef.current?.focus();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  function handleDialogClick(event: MouseEvent<HTMLDialogElement>) {
    const dialog = dialogRef.current;
    if (!dialog || event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const isOutside =
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom;
    if (isOutside) {
      dialog.close();
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="panel"
      id="info-panel"
      aria-labelledby={labelledBy}
      onClick={handleDialogClick}
      onClose={onClose}
    >
      <div className="panel-head">
        <span className="panel-kicker" id="panel-kicker">
          {kicker}
        </span>
        <button
          ref={closeButtonRef}
          className="panel-close"
          type="button"
          aria-label="Close panel"
          onClick={() => dialogRef.current?.close()}
        >
          ×
        </button>
      </div>
      <div ref={bodyRef} className="panel-body" id="panel-content">
        {children}
      </div>
    </dialog>
  );
}
