'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ChangeEvent } from 'react';
import { adminFetch } from './api';
import { ConfirmDialog } from './ConfirmDialog';
import { useToasts } from './Toasts';

type Props = { csrfToken: string; id: string; name: string; status: string };

export function ProductActions({ csrfToken, id, name, status }: Props) {
  const router = useRouter();
  const { notify, region } = useToasts();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'delete' | 'archive' | null>(null);

  async function changeStatus(next: string) {
    setBusy(true);
    const r = await adminFetch<unknown>(csrfToken, 'PATCH', `/api/admin/products/${id}`, { status: next });
    setBusy(false);
    if (r.ok) { notify('success', `“${name}” is now ${next}.`); router.refresh(); }
    else notify('error', r.problems[0] ? `${r.problems[0].field}: ${r.problems[0].reason}` : r.message);
  }

  async function remove() {
    setBusy(true);
    const r = await adminFetch<unknown>(csrfToken, 'DELETE', `/api/admin/products/${id}`);
    setBusy(false);
    setConfirm(null);
    if (r.ok) { notify('success', `“${name}” was deleted.`); router.refresh(); }
    else notify('error', r.message);
  }

  async function archive() {
    setConfirm(null);
    await changeStatus('archived');
  }

  return (
    <div className="adm-actions">
      <label className="adm-visually-hidden" htmlFor={`status-${id}`}>Status for {name}</label>
      <select id={`status-${id}`} className="adm-select-sm" value={status} disabled={busy} onChange={(e: ChangeEvent<HTMLSelectElement>) => changeStatus(e.target.value)}>
        <option value="draft">Draft</option>
        <option value="published">Published</option>
        <option value="archived">Archived</option>
      </select>
      <Link className="adm-btn adm-btn--ghost adm-btn--sm" href={`/admin/products/${id}`} aria-label={`Edit ${name}`}>Edit</Link>
      <button type="button" className="adm-btn adm-btn--danger-ghost adm-btn--sm" disabled={busy} onClick={() => setConfirm(status === 'published' ? 'archive' : 'delete')} aria-label={`Delete ${name}`}>Delete</button>

      <ConfirmDialog open={confirm === 'delete'} title="Delete this product?" confirmLabel="Delete permanently" danger busy={busy} onConfirm={remove} onCancel={() => setConfirm(null)}>
        <p><strong>{name}</strong> will be permanently removed, along with its uploaded images. This cannot be undone.</p>
      </ConfirmDialog>
      <ConfirmDialog open={confirm === 'archive'} title="Archive instead?" confirmLabel="Archive product" busy={busy} onConfirm={archive} onCancel={() => setConfirm(null)}>
        <p><strong>{name}</strong> is published, and live products cannot be deleted. Archiving removes it from the store but keeps the record (safe for order history). You can delete it afterwards if you still want to.</p>
      </ConfirmDialog>
      {region}
    </div>
  );
}
