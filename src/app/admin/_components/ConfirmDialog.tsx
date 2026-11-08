'use client';
import { useEffect, useRef, type ReactNode } from 'react';

type Props = {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/** Accessible confirmation built on the native <dialog>: focus is trapped, Esc cancels, background is inert. */
export function ConfirmDialog({ open, title, children, confirmLabel, danger = false, busy = false, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog ref={ref} className="adm-dialog" aria-labelledby="adm-dialog-title" onCancel={(e) => { e.preventDefault(); if (!busy) onCancel(); }}>
      <div className="adm-dialog__body">
        <h2 id="adm-dialog-title">{title}</h2>
        <div className="adm-dialog__text">{children}</div>
        <div className="adm-dialog__actions">
          <button type="button" className="adm-btn adm-btn--ghost" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className={danger ? 'adm-btn adm-btn--danger' : 'adm-btn adm-btn--primary'} onClick={onConfirm} disabled={busy} aria-busy={busy}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
