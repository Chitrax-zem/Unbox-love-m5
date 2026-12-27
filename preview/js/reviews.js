const UL = window.UL;
const e = UL.esc;
const rating = row => '★ ' + row.average.toFixed(1) + ' / 5 · ' + row.count + (row.count === 1 ? ' review' : ' reviews');

export async function cards() {
  const nodes = [...document.querySelectorAll('[data-rating]:empty')].filter(el => !el.dataset.loading && /^[a-f0-9]{24}$/.test(el.dataset.rating));
  nodes.forEach(el => { el.dataset.loading = '1'; });
  const ids = [...new Set(nodes.map(el => el.dataset.rating))];
  while (ids.length) {
    const batch = ids.splice(0,48);
    const result = await UL.net.get('/api/reviews?ids=' + batch.join(','));
    const scores = new Map((result.data?.stats || []).map(row => [row._id,row]));
    for (const el of nodes) {
      if (!batch.includes(el.dataset.rating)) continue;
      const score = scores.get(el.dataset.rating);
      if (score) el.textContent = rating(score);
      if (!result.ok) delete el.dataset.loading;
    }
  }
}

async function photoData(file) {
  if (!file?.size) return undefined;
  if (file.size > 5242880 || !['image/jpeg','image/png','image/webp'].includes(file.type)) throw Error();
  const image = await createImageBitmap(file);
  const scale = Math.min(1,640/Math.max(image.width,image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1,Math.round(image.width*scale));
  canvas.height = Math.max(1,Math.round(image.height*scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  image.close();
  const data = canvas.toDataURL('image/jpeg',0.76);
  if (data.length > 300000) throw Error();
  return data;
}

export function detail(root, id) {
  if (!root.isConnected) return;
  const user = UL.auth.user();
  root.innerHTML = `<h2>Customer reviews</h2>
    <p class="review-score" role="status">Checking ratings…</p>
    <div class="review-filters">
      <label>Rating<select name="filterStars"><option value="">All ratings</option>
        ${[5,4,3,2,1].map(n => `<option value="${n}">${n} ${n===1?'star':'stars'}</option>`).join('')}
      </select></label>
      <label>Sort by<select name="sortReviews"><option value="newest">Newest</option>
        <option value="highest">Highest rated</option><option value="lowest">Lowest rated</option>
      </select></label>
    </div>
    <div class="review-list"></div>
    <button type="button" class="link-btn" hidden>Show more reviews</button>
    <p class="muted">Only customers who received this gift can review it.</p>
    ${!user ? '<a href="#/login">Log in to review</a>' : user.role === 'customer' ? `
    <details><summary>Write a review</summary>
      <form>
        <fieldset><legend>Your rating</legend>${[1,2,3,4,5].map(n =>
          `<label><input type="radio" name="stars" value="${n}" required><span>${n} ★</span></label>`).join('')}</fieldset>
        <label>How was your gift?<textarea name="comment" required maxlength="800" rows="3"></textarea></label>
        <label>Add a photo (optional, up to 5 MB)<input name="photo" type="file" accept="image/jpeg,image/png,image/webp"></label>
        <small>Approved reviews and photos are public. Leave out names, addresses and other personal details.</small>
        <button class="btn btn-primary">Submit review</button>
        <p role="status"></p>
      </form>
    </details>` : ''}`;
  const summary = root.querySelector('.review-score');
  const more = root.querySelector('button');
  const list = root.querySelector('.review-list');
  const stars = root.querySelector('[name=filterStars]');
  const sort = root.querySelector('[name=sortReviews]');
  let page = 0, sequence = 0;
  stars.onchange = sort.onchange = () => {
    page = 0;
    list.replaceChildren();
    more.hidden = true;
    summary.textContent = 'Loading reviews…';
    void load();
  };
  async function load() {
    more.disabled = true;
    const run = ++sequence;
    const query = new URLSearchParams({ids:id,page:String(page),sort:sort.value});
    if (stars.value) query.set('stars',stars.value);
    const r = await UL.net.get('/api/reviews?'+query);
    if (run !== sequence || !root.isConnected) return;
    more.disabled = false;
    if (!r.ok || !Array.isArray(r.data?.rows)) {
      summary.textContent = 'Couldn’t load reviews.';
      more.textContent = 'Try again';
      more.hidden = false;
      return;
    }
    const score = r.data.stats[0];
    summary.textContent = score ? rating(score) : 'No reviews yet';
    if (!page && score && !r.data.rows.length) summary.textContent += ' · No matching reviews';
    for (const row of r.data.rows) {
      list.insertAdjacentHTML('beforeend', `<article><strong>${'★'.repeat(row.stars)} · Verified purchase</strong>
        <p>${e(row.comment)}</p>${row.photo ? `<img loading="lazy" src="${e(row.photo)}" alt="Customer photo of the gift">` : ''}</article>`);
    }
    page++;
    more.hidden = !r.data.more;
    more.textContent = 'Show more reviews';
  }
  more.onclick = load;
  void load();
  const form = root.querySelector('form');
  if (!form) return;
  const submit = form.querySelector('button');
  const editor = form.closest('details');
  let mine, reading = false;
  form.hidden = true;
  const hint = document.createElement('p');
  hint.setAttribute('role','status');
  form.before(hint);
  editor.querySelector('summary').textContent = 'Write or manage your review';
  editor.ontoggle = async () => {
    if (!editor.open || reading || !form.hidden) return;
    reading = true;
    hint.textContent = 'Checking for your review…';
    const result = await UL.net.get('/api/reviews?mine='+id);
    reading = false;
    if (!root.isConnected || user.id !== UL.auth.user()?.id) return;
    if (!result.ok) {
      hint.textContent = 'Could not check your review. Close and reopen to retry.';
      return;
    }
    mine = result.data.review;
    hint.textContent = '';
    if (mine) {
      form.elements.stars.value = String(mine.stars);
      form.elements.comment.value = mine.comment;
      hint.textContent = 'Your review is '+mine.state+'. Saving changes removes it from public ratings until approved again.';
      submit.textContent = 'Save changes';
      if (mine.hasPhoto) submit.insertAdjacentHTML('beforebegin',
        '<label><input type="checkbox" name="removePhoto"> Remove current photo unless replaced</label>');
    }
    form.hidden = false;
  };
  form.onsubmit = async ev => {
    ev.preventDefault();
    const button = submit;
    if (button.disabled || user.id !== UL.auth.user()?.id) return;
    const status = form.querySelector('[role=status]');
    const data = new FormData(form);
    const comment = data.get('comment').trim();
    if (!comment) { status.textContent = 'Please write a comment.'; return; }
    button.disabled = true;
    status.textContent = 'Submitting…';
    try {
      const photo = await photoData(data.get('photo'));
      if (user.id !== UL.auth.user()?.id) return;
      const payload = {productId:id,stars:Number(data.get('stars')),comment,photo};
      const r = mine ? await UL.net.patch('/api/reviews',{...payload,revision:mine.revision,removePhoto:data.has('removePhoto')})
        : await UL.net.post('/api/reviews',payload);
      if (r.ok && mine) { hint.textContent = ''; stars.onchange(); }
      if (r.ok) form.innerHTML = '<p role="status">Thank you! Your review is waiting for approval.</p>';
      else status.textContent = r.error.message;
    } catch { status.textContent = 'Choose a smaller JPEG, PNG or WebP image, or remove the attachment.'; }
    finally { button.disabled = false; }
  };
}
