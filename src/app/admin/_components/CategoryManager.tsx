'use client';
import { isStorePhoto } from '@/lib/catalogue/dto';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AdminCategory } from '@/lib/admin/types';
import { parseCategoryInput } from '@/lib/catalogue/schemas';
import { ALLOWED_IMAGE_TYPES, MAX_UPLOAD_BYTES } from '@/lib/admin/constants';
import { adminFetch, problemMap, slugify, uploadProductImage } from './api';
import { ConfirmDialog } from './ConfirmDialog';
import { useToasts } from './Toasts';

type Props = { cloudinaryConfigured: boolean; csrfToken: string; categories: AdminCategory[] };
type Draft = {
  image?: AdminCategory['image']; file?: File; alt: string; imageError?: string;
  name: string; slug: string; description: string; order: string; visible: boolean;
};
const blank: Draft = { alt: '', name: '', slug: '', description: '', order: '0', visible: true };

function CategoryFields({ value, onChange, errors, idp, busy, configured }: { busy: boolean; configured: boolean; value: Draft; onChange: (d: Draft) => void; errors: Record<string, string>; idp: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (!value.file) return;
    const url = URL.createObjectURL(value.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [value.file]);
  function choose(file: File) {
    if (!ALLOWED_IMAGE_TYPES.some((type) => type === file.type) || !file.size || file.size > MAX_UPLOAD_BYTES) {
      onChange({ ...value, imageError: 'Choose a JPEG, PNG or WebP image up to 4 MB.' });
      return;
    }
    onChange({ ...value, file, image: null, alt: '', imageError: undefined });
  }
  const src = value.file ? preview : value.image?.url;
  const problem = value.imageError || Object.entries(errors).find(([key]) => key === 'image' || key.startsWith('image.'))?.[1];
  const e = (f: string) => (errors[f] ? <p className="adm-error" id={`${idp}-err-${f}`} role="alert">{errors[f]}</p> : null);
  const a = (f: string) => ({ 'aria-invalid': errors[f] ? true : undefined, 'aria-describedby': errors[f] ? `${idp}-err-${f}` : undefined });
  return (
    <fieldset className="adm-catfields" disabled={busy}>
      <label className="adm-field"><span>Name</span><input value={value.name} maxLength={80} required {...a('name')} onChange={(ev) => onChange({ ...value, name: ev.target.value, slug: value.slug === slugify(value.name) ? slugify(ev.target.value) : value.slug })} />{e('name')}</label>
      <label className="adm-field"><span>Slug</span><input value={value.slug} maxLength={100} required {...a('slug')} onChange={(ev) => onChange({ ...value, slug: ev.target.value })} />{e('slug')}</label>
      <label className="adm-field"><span>Display order</span><input inputMode="numeric" value={value.order} {...a('order')} onChange={(ev) => onChange({ ...value, order: ev.target.value })} />{e('order')}</label>
      <label className="adm-field adm-field--wide"><span>Description (optional)</span><input value={value.description} maxLength={300} {...a('description')} onChange={(ev) => onChange({ ...value, description: ev.target.value })} />{e('description')}</label>
      <div className="adm-cover adm-field--wide" role="group" aria-labelledby={idp + '-cover'}>
        <div className="adm-cover__preview">
          {src ? <img src={src} alt="Category preview" /> : (
            <svg viewBox="0 0 24 24" width="31" height="31" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="10" r="2" />
              <path d="m4 18 5-5 3 3 4-5 5 5" />
            </svg>
          )}
        </div>
        <div className="adm-cover__body">
          <strong id={idp + '-cover'}>Category image <span className="adm-muted">(optional)</span></strong>
          <p className="adm-hint">{configured
            ? 'JPEG, PNG or WebP up to 4 MB. A square photo works best.'
            : 'Cloudinary uploads are unavailable. You can still save the category.'}</p>
          <input hidden ref={input} type="file" accept={ALLOWED_IMAGE_TYPES.join(',')} disabled={!configured}
            aria-label="Category image" onChange={(ev) => {
              const file = ev.currentTarget.files?.[0];
              ev.currentTarget.value = '';
              if (file) choose(file);
            }} />
          <div className="adm-actions">
            {configured && <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm"
              onClick={() => input.current?.click()}>{value.file || value.image ? 'Replace image' : 'Choose image'}</button>}
            {(value.file || value.image) && <button type="button" className="adm-btn adm-btn--danger-ghost adm-btn--sm"
              onClick={() => onChange({ ...value, file: undefined, image: null, alt: '', imageError: undefined })}>Remove image</button>}
          </div>
          {value.file && <p className="adm-hint" role="status">{value.file.name} · Uploads when you save</p>}
          {value.image && !isStorePhoto(value.image) && <p className="adm-alert adm-alert--warn">Hidden from shoppers. Choose a different cover or remove this image.</p>}
          {problem && <div className="adm-error" role="alert">{problem} {value.imageError &&
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm"
              onClick={() => onChange({ ...value, imageError: undefined })}>Dismiss</button>}</div>}
          {value.file || value.image ? (
            <label className="adm-field"><span>Alt text (optional)</span>
              <input value={value.alt} maxLength={200} placeholder="Defaults to the category name"
                onChange={(ev) => onChange({ ...value, alt: ev.target.value })} />
            </label>
          ) : <p className="adm-hint">Without a cover, the store uses a product photo or illustration.</p>}
        </div>
      </div>
      <label className="adm-check"><input type="checkbox" checked={value.visible} onChange={(ev) => onChange({ ...value, visible: ev.target.checked })} />Visible in the store</label>
    </fieldset>
  );
}

function toPayload(d: Draft): { ok: true; body: Record<string, unknown> } | { ok: false; errors: Record<string, string> } {
  if (d.imageError) return { ok: false, errors: {} };
  if (!/^\d{1,4}$/.test(d.order.trim())) return { ok: false, errors: { order: 'must be a whole number from 0 to 9999' } };
  const parsed = parseCategoryInput({
    name: d.name, slug: d.slug, description: d.description, visible: d.visible, order: Number(d.order.trim()),
  });
  if (!parsed.ok) return { ok: false, errors: problemMap(parsed.problems) };
  return { ok: true, body: parsed.value };
}

export function CategoryManager({ csrfToken, categories, cloudinaryConfigured }: Props) {
  const router = useRouter();
  const { notify, region } = useToasts();
  const [draft, setDraft] = useState<Draft>(blank);
  const [createErrors, setCreateErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [edit, setEdit] = useState<Draft>(blank);
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});
  const [toDelete, setToDelete] = useState<AdminCategory | null>(null);

  function startEdit(c: AdminCategory) {
    setEditId(c.id); setEditErrors({});
    setEdit({ name: c.name, slug: c.slug, description: c.description, order: String(c.order), visible: c.visible,
      image: c.image, alt: c.image?.alt ?? '' });
  }

  async function submit(ev: FormEvent<HTMLFormElement>, id: string | null) {
    ev.preventDefault();
    if (busy) return;
    const value = id ? edit : draft;
    const setErrors = id ? setEditErrors : setCreateErrors;
    const setValue = id ? setEdit : setDraft;
    const p = toPayload(value);
    if (!p.ok) { setErrors(p.errors); return; }
    setBusy(true); setErrors({});
    try {
      let image = value.image;
      if (value.file) {
        const upload = await uploadProductImage(csrfToken, value.file);
        if (!upload.ok) { setErrors({ image: upload.message }); return; }
        image = { ...upload.data.image, alt: value.alt.trim() };
        // Reuse a successful upload when a slug conflict or validation error needs fixing.
        setValue({ ...value, file: undefined, image });
      }
      if (image !== undefined) p.body.image = image ? { ...image, alt: value.alt.trim() } : null;
      const r = await adminFetch<unknown>(csrfToken, id ? 'PATCH' : 'POST',
        id ? `/api/admin/categories/${id}` : '/api/admin/categories', p.body);
      if (!r.ok) {
        setErrors(problemMap(r.problems));
        notify('error', r.problems.length ? 'Please fix the highlighted fields.' : r.message);
        return;
      }
      notify('success', id ? 'Category saved.' : 'Category created.');
      setValue(blank);
      if (id) setEditId(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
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
      <form onSubmit={(ev) => submit(ev, null)} className="adm-card adm-form" noValidate aria-labelledby="newcat-h">
        <h2 id="newcat-h">New category</h2>
        <CategoryFields busy={busy} configured={cloudinaryConfigured} value={draft} onChange={(d) => { setDraft(d); setCreateErrors({}); }} errors={createErrors} idp="new" />
        <div><button type="submit" className="adm-btn adm-btn--primary" disabled={busy} aria-busy={busy}>{busy && draft.file ? 'Saving…' : 'Create category'}</button></div>
      </form>

      {categories.length === 0 ? (
        <div className="adm-empty"><div className="adm-empty__art" aria-hidden="true">🗂️</div><h2>No categories yet</h2><p className="adm-muted">Create your first category above, then add products to it.</p></div>
      ) : (
        <ul className="adm-catlist">
          {categories.map((c) => (
            <li key={c.id} className="adm-card adm-cat">
              {editId === c.id ? (
                <form onSubmit={(ev) => submit(ev, c.id)} className="adm-form" noValidate>
                  <CategoryFields busy={busy} configured={cloudinaryConfigured} value={edit} onChange={(d) => { setEdit(d); setEditErrors({}); }} errors={editErrors} idp={`edit-${c.id}`} />
                  <div className="adm-actions"><button type="submit" className="adm-btn adm-btn--primary adm-btn--sm" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => { setEditId(null); setEdit(blank); }} disabled={busy}>Cancel</button></div>
                </form>
              ) : (
                <div className="adm-cat__row">
                  {c.image && <img className="adm-cat__thumb" src={c.image.url} alt="" loading="lazy" />}
                  <div className="adm-cat__info">
                    <strong className="adm-strong">{c.name}</strong> <code>{c.slug}</code>
                    {c.image && !isStorePhoto(c.image) && <p className="adm-error">Cover hidden from shoppers. Edit to replace it.</p>}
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
