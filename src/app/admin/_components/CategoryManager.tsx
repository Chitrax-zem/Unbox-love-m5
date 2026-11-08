'use client';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { AdminCategory } from '@/lib/admin/types';
import { adminFetch, problemMap, slugify } from './api';
import { ConfirmDialog } from './ConfirmDialog';
import { useToasts } from './Toasts';

type Props = { csrfToken: string; categories: AdminCategory[] };
type Draft = { name: string; slug: string; description: string; order: string; visible: boolean };
const blank: Draft = { name: '', slug: '', description: '', order: '0', visible: true };

function CategoryFields({ value, onChange, errors, idp }: { value: Draft; onChange: (d: Draft) => void; errors: Record<string, string>; idp: string }) {
  const e = (f: string) => (errors[f] ? <p className="adm-error" id={`${idp}-err-${f}`} role="alert">{errors[f]}</p> : null);
  const a = (f: string) => ({ 'aria-invalid': errors[f] ? true : undefined, 'aria-describedby': errors[f] ? `${idp}-err-${f}` : undefined });
  return (
    <div className="adm-catfields">
      <label className="adm-field"><span>Name</span><input value={value.name} maxLength={80} required {...a('name')} onChange={(ev) => onChange({ ...value, name: ev.target.value, slug: value.slug === slugify(value.name) ? slugify(ev.target.value) : value.slug })} />{e('name')}</label>
      <label className="adm-field"><span>Slug</span><input value={value.slug} maxLength={100} required {...a('slug')} onChange={(ev) => onChange({ ...value, slug: ev.target.value })} />{e('slug')}</label>
      <label className="adm-field"><span>Display order</span><input inputMode="numeric" value={value.order} {...a('order')} onChange={(ev) => onChange({ ...value, order: ev.target.value })} />{e('order')}</label>
      <label className="adm-field adm-field--wide"><span>Description (optional)</span><input value={value.description} maxLength={300} {...a('description')} onChange={(ev) => onChange({ ...value, description: ev.target.value })} />{e('description')}</label>
      <label className="adm-check"><input type="checkbox" checked={value.visible} onChange={(ev) => onChange({ ...value, visible: ev.target.checked })} />Visible in the store</label>
    </div>
  );
}

function toPayload(d: Draft): { ok: true; body: Record<string, unknown> } | { ok: false; errors: Record<string, string> } {
  if (!/^\d{1,4}$/.test(d.order.trim())) return { ok: false, errors: { order: 'must be a whole number from 0 to 9999' } };
  return { ok: true, body: { name: d.name, slug: d.slug, description: d.description, visible: d.visible, order: Number(d.order.trim()) } };
}

export function CategoryManager({ csrfToken, categories }: Props) {
  const router = useRouter();
  const { notify, region } = useToasts();
  const [draft, setDraft] = useState<Draft>(blank);
  const [createErrors, setCreateErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [edit, setEdit] = useState<Draft>(blank);
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});
  const [toDelete, setToDelete] = useState<AdminCategory | null>(null);

  async function create(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const p = toPayload(draft);
    if (!p.ok) { setCreateErrors(p.errors); return; }
    setBusy(true); setCreateErrors({});
    const r = await adminFetch<unknown>(csrfToken, 'POST', '/api/admin/categories', p.body);
    setBusy(false);
    if (r.ok) { notify('success', 'Category created.'); setDraft(blank); router.refresh(); }
    else { setCreateErrors(problemMap(r.problems)); notify('error', r.problems.length ? 'Please fix the highlighted fields.' : r.message); }
  }

  function startEdit(c: AdminCategory) {
    setEditId(c.id); setEditErrors({});
    setEdit({ name: c.name, slug: c.slug, description: c.description, order: String(c.order), visible: c.visible });
  }

  async function save(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (!editId) return;
    const p = toPayload(edit);
    if (!p.ok) { setEditErrors(p.errors); return; }
    setBusy(true); setEditErrors({});
    const r = await adminFetch<unknown>(csrfToken, 'PATCH', `/api/admin/categories/${editId}`, p.body);
    setBusy(false);
    if (r.ok) { notify('success', 'Category saved.'); setEditId(null); router.refresh(); }
    else { setEditErrors(problemMap(r.problems)); notify('error', r.problems.length ? 'Please fix the highlighted fields.' : r.message); }
  }

  async function toggleVisible(c: AdminCategory) {
    setBusy(true);
    const r = await adminFetch<unknown>(csrfToken, 'PATCH', `/api/admin/categories/${c.id}`, { visible: !c.visible });
    setBusy(false);
    if (r.ok) { notify('success', `“${c.name}” is now ${c.visible ? 'hidden from' : 'visible in'} the store.`); router.refresh(); }
    else notify('error', r.message);
  }

  async function remove() {
    if (!toDelete) return;
    setBusy(true);
    const r = await adminFetch<unknown>(csrfToken, 'DELETE', `/api/admin/categories/${toDelete.id}`);
    setBusy(false);
    const name = toDelete.name;
    setToDelete(null);
    if (r.ok) { notify('success', `“${name}” was deleted.`); router.refresh(); }
    else notify('error', r.message); // e.g. 409: products still use it
  }

  return (
    <>
      <form onSubmit={create} className="adm-card adm-form" noValidate aria-labelledby="newcat-h">
        <h2 id="newcat-h">New category</h2>
        <CategoryFields value={draft} onChange={setDraft} errors={createErrors} idp="new" />
        <div><button type="submit" className="adm-btn adm-btn--primary" disabled={busy} aria-busy={busy}>Create category</button></div>
      </form>

      {categories.length === 0 ? (
        <div className="adm-empty"><div className="adm-empty__art" aria-hidden="true">🗂️</div><h2>No categories yet</h2><p className="adm-muted">Create your first category above, then add products to it.</p></div>
      ) : (
        <ul className="adm-catlist">
          {categories.map((c) => (
            <li key={c.id} className="adm-card adm-cat">
              {editId === c.id ? (
                <form onSubmit={save} className="adm-form" noValidate>
                  <CategoryFields value={edit} onChange={setEdit} errors={editErrors} idp={`edit-${c.id}`} />
                  <div className="adm-actions"><button type="submit" className="adm-btn adm-btn--primary adm-btn--sm" disabled={busy}>Save</button><button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => setEditId(null)} disabled={busy}>Cancel</button></div>
                </form>
              ) : (
                <div className="adm-cat__row">
                  <div>
                    <strong className="adm-strong">{c.name}</strong> <code>{c.slug}</code>
                    {c.description ? <p className="adm-muted adm-small">{c.description}</p> : null}
                    <p className="adm-muted adm-small">Order {c.order} · {c.productCount} product{c.productCount === 1 ? '' : 's'}</p>
                  </div>
                  <div className="adm-actions">
                    <span className={`adm-badge adm-badge--${c.visible ? 'published' : 'draft'}`}>{c.visible ? 'Visible' : 'Hidden'}</span>
                    <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy} onClick={() => toggleVisible(c)}>{c.visible ? 'Hide' : 'Show'}</button>
                    <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => startEdit(c)} aria-label={`Edit ${c.name}`}>Edit</button>
                    <button type="button" className="adm-btn adm-btn--danger-ghost adm-btn--sm" disabled={busy} onClick={() => setToDelete(c)} aria-label={`Delete ${c.name}`}>Delete</button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog open={!!toDelete} title="Delete this category?" confirmLabel="Delete category" danger busy={busy} onConfirm={remove} onCancel={() => setToDelete(null)}>
        {toDelete && toDelete.productCount > 0
          ? <p><strong>{toDelete.name}</strong> still has {toDelete.productCount} product{toDelete.productCount === 1 ? '' : 's'}, so it cannot be deleted. Move or delete them first, or hide the category instead.</p>
          : <p><strong>{toDelete?.name}</strong> will be permanently removed. This cannot be undone.</p>}
      </ConfirmDialog>
      {region}
    </>
  );
}
