const UL = window.UL;
const api = '/api/account/stock-alerts';
const e = UL.esc;
const active = (root, user) => root?.isConnected && UL.auth.user()?.id === user;

export async function offer(root, productId, user) {
  if (!active(root,user)) return;
  const result = await UL.net.get(api);
  if (!active(root,user)) return;
  if (!result.ok) { root.textContent = 'Stock alerts temporarily unavailable.'; return; }
  let watching = result.data.items.some(item=>item.id===productId);
  root.innerHTML = '<p class="muted">Check My Account for availability updates. No units are reserved.</p><button type="button" class="btn btn-soft"></button> <a href="#/account">My Account</a><p role="status"></p>';
  const button = root.querySelector('button');
  const label = () => { button.textContent = watching ? 'Stop stock alert' : 'Watch for restock'; };
  label();
  button.onclick = async () => {
    if (!active(root,user) || button.disabled) return;
    button.disabled = true;
    const r = await UL.net.post(api,{productId,watch:!watching});
    if (!active(root,user)) return;
    if (r.ok) watching = r.data.watch;
    root.querySelector('[role=status]').textContent = r.ok ? (watching ? 'Alert saved to My Account.' : 'Alert removed.') : r.error.message;
    label();
    button.disabled = false;
  };
}

export async function account(root,user) {
  if (!active(root,user)) return;
  const r = await UL.net.get(api);
  if (!active(root,user)) return;
  if (!r.ok || !Array.isArray(r.data?.items)) {
    root.innerHTML = '<p>Stock alerts unavailable. <button type="button" class="link-btn">Try again</button></p>';
    root.querySelector('button').onclick = () => account(root,user);
    return;
  }
  const items = r.data.items.sort((a,b)=>Number(!!b.available)-Number(!!a.available));
  root.innerHTML = items.length ? `<div class="customer-heading"><h2>Stock alerts</h2><button type="button" class="link-btn">Refresh</button></div>
    <p role="status">Checked just now · ${items.filter(i=>i.available).length} back in stock</p>
    ${items.map(item=>`<div class="note-box" style="overflow-wrap:anywhere">
      ${item.unavailable ? 'No longer listed' : `<a href="#/product/${e(encodeURIComponent(item.slug))}">${e(item.name)}</a>
        · <strong>${item.available ? 'Back in stock' : 'Still sold out'}</strong>`}
      · <button type="button" class="link-btn" data-stop="${e(item.id)}">Remove alert</button></div>`).join('')}` : '';
  if (!items.length) return;
  root.querySelector('button').onclick = () => account(root,user);
  root.querySelectorAll('[data-stop]').forEach(button => {
    button.onclick = async () => {
      if (!active(root,user)) return;
      root.querySelectorAll('button').forEach(b=>b.disabled=true);
      const result = await UL.net.post(api,{productId:button.dataset.stop,watch:false});
      if (!active(root,user)) return;
      if (result.ok) return account(root,user);
      root.querySelector('[role=status]').textContent = result.error.message;
      root.querySelectorAll('button').forEach(b=>b.disabled=false);
    };
  });
}
