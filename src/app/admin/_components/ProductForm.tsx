'use client';
import { isStorePhoto } from '@/lib/catalogue/dto';
import { useRouter } from 'next/navigation';
import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { MAX_IMAGES, OCCASIONS, OCCASION_LABEL } from '@/lib/catalogue/constants';
import { MAX_UPLOAD_BYTES } from '@/lib/admin/constants';
import { paiseToRupeeString, rupeesToPaise } from '@/lib/admin/rupees';
import type { AdminProduct } from '@/lib/admin/types';
import { adminFetch, problemMap, slugify, uploadProductImage } from './api';
import { useToasts } from './Toasts';

type Img = { url: string; alt: string; publicId: string };
type Props = {
  csrfToken: string;
  categories: { id: string; name: string }[];
  cloudinaryConfigured: boolean;
  product?: AdminProduct;
};
type SaveResponse = { product: { id: string }; imageCleanup?: { pending: number } };

export function ProductForm({ csrfToken, categories, cloudinaryConfigured, product }: Props) {
  const router = useRouter();
  const { notify, region } = useToasts();
  const editing = !!product;
  const fileRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(product?.name ?? '');
  const [slug, setSlug] = useState(product?.slug ?? '');
  const [slugTouched, setSlugTouched] = useState(editing);
  const [sku, setSku] = useState(product?.sku ?? '');
  const [description, setDescription] = useState(product?.description ?? '');
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? categories[0]?.id ?? '');
  const [price, setPrice] = useState(product ? paiseToRupeeString(product.pricePaise) : '');
  const [compare, setCompare] = useState(product?.comparePricePaise ? paiseToRupeeString(product.comparePricePaise) : '');
  const [stock, setStock] = useState(product ? String(product.stock) : '0');
  const [status, setStatus] = useState<string>(product?.status ?? 'draft');
  const [occasions, setOccasions] = useState<string[]>(product?.occasions ?? []);
  const [featured, setFeatured] = useState(product?.featured ?? false);
  const [isNewArrival, setIsNewArrival] = useState(product?.isNewArrival ?? false);
  const [customizable, setCustomizable] = useState(product?.customizable ?? false);
  const [images, setImages] = useState<Img[]>((product?.images ?? []).map((i) => ({ url: i.url, alt: i.alt, publicId: i.publicId ?? '' })));
  const [removed, setRemoved] = useState<{ image: Img; index: number } | null>(null);
  const [uploading, setUploading] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const imageBusy = saving || uploading.length > 0;
  const err = (f: string) => errors[f];
  const fieldProps = (f: string) => ({ 'aria-invalid': err(f) ? true : undefined, 'aria-describedby': err(f) ? `err-${f}` : undefined });
  const Err = ({ f }: { f: string }) => (err(f) ? <p className="adm-error" id={`err-${f}`} role="alert">{err(f)}</p> : null);

  function onName(e: ChangeEvent<HTMLInputElement>) {
    setName(e.target.value);
    if (!slugTouched) setSlug(slugify(e.target.value));
  }

  async function onFiles(e: ChangeEvent<HTMLInputElement>) {
    if (imageBusy) return;
    let remaining = MAX_IMAGES - images.length;
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    for (const file of files) {
      if (remaining <= 0) { notify('error', `At most ${MAX_IMAGES} images per product.`); break; }
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { notify('error', `${file.name}: only JPEG, PNG or WebP images.`); continue; }
      if (file.size > MAX_UPLOAD_BYTES) { notify('error', `${file.name}: images must be 4 MB or smaller.`); continue; }
      setUploading((u) => [...u, file.name]);
      const r = await uploadProductImage(csrfToken, file); // the server re-checks size and the real file signature
      setUploading((u) => u.filter((n) => n !== file.name));
      if (r.ok) {
        remaining -= 1;
        setImages((list) => [...list, { url: r.data.image.url, publicId: r.data.image.publicId, alt: name.trim().slice(0, 200) }]);
        if (!remaining) setRemoved(null);
        clearImageErrors();
      } else notify('error', `${file.name}: ${r.message}`);
    }
  }

  const setAlt = (i: number, alt: string) => setImages((l) => l.map((x, k) => (k === i ? { ...x, alt } : x)));
  function clearImageErrors() {
    setErrors(previous => Object.fromEntries(Object.entries(previous).filter(([k]) => k !== 'images' && !k.startsWith('images.'))));
  }
  function removeImage(index: number) {
    setRemoved({ image: images[index], index });
    setImages(images.filter((_, i) => i !== index));
    clearImageErrors();
  }
  function undoRemove() {
    if (!removed || images.length >= MAX_IMAGES) return;
    const next = images.slice();
    next.splice(removed.index, 0, removed.image);
    setImages(next);
    setRemoved(null);
    clearImageErrors();
  }
  function moveImage(from: number, to: number) {
    const next = images.slice();
    next.splice(from, 1);
    next.splice(to, 0, images[from]);
    setImages(next);
    clearImageErrors();
  }
  const toggleOccasion = (o: string) => setOccasions((l) => (l.includes(o) ? l.filter((x) => x !== o) : [...l, o]));

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (imageBusy) return;
    const local: Record<string, string> = {};
    const p = rupeesToPaise(price);
    if (!p.ok) local.pricePaise = p.reason;
    let comparePaise: number | null = null;
    if (compare.trim() !== '') { const c = rupeesToPaise(compare); if (c.ok) comparePaise = c.paise; else local.comparePricePaise = c.reason; }
    if (!editing && !/^\d{1,4}$/.test(stock.trim())) local.stock = 'must be a whole number from 0 to 9999';
    if (!categoryId) local.categoryId = 'choose a category';
    if (Object.keys(local).length) { setErrors(local); notify('error', 'Please fix the highlighted fields.'); return; }

    const payload = {
      name, slug, sku, description, categoryId, occasions,
      pricePaise: p.ok ? p.paise : 0, comparePricePaise: comparePaise, ...(!editing ? { stock: Number(stock.trim()) } : {}), status,
      featured, isNewArrival, customizable,
      images: images.map((i) => ({ url: i.url, alt: i.alt, ...(i.publicId ? { publicId: i.publicId } : {}) })),
    };
    setSaving(true);
    setErrors({});
    const r = editing
      ? await adminFetch<SaveResponse>(csrfToken, 'PATCH', `/api/admin/products/${product!.id}`, payload)
      : await adminFetch<SaveResponse>(csrfToken, 'POST', '/api/admin/products', payload);
    if (!r.ok) {
      setSaving(false);
      setErrors(problemMap(r.problems));
      notify('error', r.problems.length ? 'Please fix the highlighted fields.' : r.message);
      return;
    }
    const pending = r.data.imageCleanup?.pending ?? 0;
    notify('success', editing ? 'Product saved.' : 'Product created.');
    if (pending > 0) notify('error', `${pending} removed image${pending === 1 ? '' : 's'} could not be deleted from Cloudinary and ${pending === 1 ? 'was' : 'were'} kept (cleanup pending).`);
    window.setTimeout(() => { router.push(`/admin/products?notice=${editing ? 'updated' : 'created'}`); router.refresh(); }, pending > 0 ? 2500 : 400);
  }

  const imageErrors = Object.entries(errors).filter(([k]) => k === 'images' || k.startsWith('images.'));

  return (
    <form onSubmit={submit} className="adm-form adm-productform" noValidate>
      <section className="adm-card">
        <h2>Basics</h2>
        <label className="adm-field"><span>Product name</span><input value={name} onChange={onName} maxLength={120} required {...fieldProps('name')} /><Err f="name" /></label>
        <div className="adm-grid2">
          <label className="adm-field"><span>Slug</span><input value={slug} onChange={(e) => { setSlug(e.target.value); setSlugTouched(true); }} maxLength={100} required {...fieldProps('slug')} /><small className="adm-hint">Used in the store link. Lowercase letters, numbers and dashes.</small><Err f="slug" /></label>
          <label className="adm-field"><span>SKU</span><input value={sku} onChange={(e) => setSku(e.target.value)} maxLength={30} required {...fieldProps('sku')} /><small className="adm-hint">Unique. Letters, numbers and dashes (saved in capitals).</small><Err f="sku" /></label>
        </div>
        <label className="adm-field"><span>Description</span><textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={5} maxLength={2000} required {...fieldProps('description')} /><Err f="description" /></label>
        <label className="adm-field"><span>Category</span>
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required {...fieldProps('categoryId')}>
            {categories.length === 0 ? <option value="">Create a category first</option> : null}
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select><Err f="categoryId" />
        </label>
        <fieldset className="adm-fieldset"><legend>Occasions</legend>
          <p className="adm-hint">Choose all that apply. The shop highlights seasonal occasions automatically.</p>
          <div className="adm-checks">{OCCASIONS.map((o) => (
            <label key={o} className="adm-check"><input type="checkbox" checked={occasions.includes(o)} onChange={() => toggleOccasion(o)} />{OCCASION_LABEL[o]}</label>
          ))}</div><Err f="occasions" />
        </fieldset>
      </section>

      <section className="adm-card">
        <h2 id="price-h" tabIndex={-1}>Price &amp; stock</h2>
        <div className="adm-grid3">
          <label className="adm-field"><span>Selling price (₹)</span><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="499" required {...fieldProps('pricePaise')} /><Err f="pricePaise" /></label>
          <label className="adm-field"><span>Compare-at price (₹)</span><input inputMode="decimal" value={compare} onChange={(e) => setCompare(e.target.value)} placeholder="Optional, higher than the selling price" {...fieldProps('comparePricePaise')} /><Err f="comparePricePaise" /></label>
          {editing ? <p className="adm-hint">Manage available stock on the <a href={`/admin/inventory?q=${encodeURIComponent(product.sku)}`}>Inventory page</a>.</p> : <label className="adm-field"><span>Stock</span><input inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} required {...fieldProps('stock')} /><Err f="stock" /></label>}
        </div>
        <p className="adm-hint">Prices are stored as whole paise (₹499.50 = 49950); no decimals are ever calculated with floating point.</p>
      </section>

      <section className="adm-card" aria-labelledby="img-h">
        <h2 id="img-h">Images · {images.length} / {MAX_IMAGES}</h2>
        {!cloudinaryConfigured ? (
          <p className="adm-alert adm-alert--warn">Image uploads are not configured on the server (see <code>.env.example</code>). You can save this product as a draft without images.</p>
        ) : (
          <div className="adm-upload">
            <input ref={fileRef} id="img-input" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={imageBusy || images.length >= MAX_IMAGES} onChange={onFiles} className="adm-visually-hidden" />
            <label htmlFor="img-input" className="adm-btn adm-btn--ghost">{images.length >= MAX_IMAGES ? 'Image limit reached' : 'Choose images…'}</label>
            <span className="adm-hint">JPEG, PNG or WebP · up to 4 MB each · up to {MAX_IMAGES} images. The first image visible to shoppers is the cover.</span>
          </div>
        )}
        {uploading.length ? <ul className="adm-uploading" aria-live="polite">{uploading.map((n) => <li key={n}>Uploading {n}…</li>)}</ul> : null}
        {images.length === 0 && uploading.length === 0 ? <p className="adm-muted">No images yet. A published product needs at least one.</p> : null}
        {removed && (
          <button type="button" className="adm-btn adm-btn--ghost" disabled={imageBusy} onClick={undoRemove}>Undo last removal</button>
        )}
        <ul className="adm-images">
          {images.map((img, i) => (
            <li key={img.url} className="adm-image">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={img.url} alt={img.alt || 'Product image preview'} loading="lazy" />
              <div className="adm-image__body">
                {!isStorePhoto(img) && <p className="adm-alert adm-alert--warn">Hidden from shoppers. Replace this photo or remove it from the gallery.</p>}
                <label className="adm-field"><span>Alt text {i === images.findIndex(isStorePhoto) ? '(cover)' : ''}</span><input disabled={saving} value={img.alt} onChange={(e) => setAlt(i, e.target.value)} maxLength={200} {...fieldProps(`images.${i}.alt`)} /><Err f={`images.${i}.alt`} /></label>
                <Err f={`images.${i}.url`} />
                <div role="group" aria-label={`Image ${i + 1} actions`} className="adm-image__actions">
                  {i > 0 && <button type="button" disabled={imageBusy} className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => moveImage(i, 0)}>Make cover</button>}
                  {i > 1 && <button type="button" disabled={imageBusy} className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => moveImage(i, i - 1)}>Move earlier</button>}
                  {i < images.length - 1 && <button type="button" disabled={imageBusy} className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => moveImage(i, i + 1)}>Move later</button>}
                  <button type="button" disabled={imageBusy} className="adm-btn adm-btn--danger-ghost adm-btn--sm" onClick={() => removeImage(i)}>Remove</button>
                </div>
              </div>
            </li>
          ))}
        </ul>
        {imageErrors.filter(([k]) => k === 'images').map(([k, v]) => <p key={k} className="adm-error" role="alert">{v}</p>)}
      </section>

      <section className="adm-card">
        <h2>Publishing</h2>
        <label className="adm-field adm-field--narrow"><span>Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)} {...fieldProps('status')}>
            <option value="draft">Draft (not visible in the store)</option>
            <option value="published">Published (visible in the store)</option>
            {editing ? <option value="archived">Archived (hidden, record kept)</option> : null}
          </select><Err f="status" />
        </label>
        <div className="adm-checks">
          <label className="adm-check"><input type="checkbox" checked={featured} onChange={(e) => setFeatured(e.target.checked)} />Featured</label>
          <label className="adm-check"><input type="checkbox" checked={isNewArrival} onChange={(e) => setIsNewArrival(e.target.checked)} />New arrival</label>
          <label className="adm-check"><input type="checkbox" checked={customizable} onChange={(e) => setCustomizable(e.target.checked)} />Customisable</label>
        </div>
      </section>

      <div className="adm-formbar">
        <button type="button" className="adm-btn adm-btn--ghost" onClick={() => router.push('/admin/products')} disabled={saving}>Cancel</button>
        <button type="submit" className="adm-btn adm-btn--primary" disabled={imageBusy} aria-busy={saving}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Create product'}</button>
      </div>
      {region}
    </form>
  );
}
