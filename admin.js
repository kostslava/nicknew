// Jersey Kingdom store manager. Every write goes to Supabase and is checked by row-level security:
// only emails in the `admins` table can change products, orders or settings.
(function () {
  const { sb, esc, money, shirtSVG, toast, CATEGORIES, SUPPORT_EMAIL, VERSIONS, VERSION_STATUSES, versionInfo, priceLabel } = window.JK;
  const app = document.getElementById('app');
  const bar = document.getElementById('barRight');
  let session = null, isAdmin = false;
  let products = [], orders = [], settings = null, requests = [], reviews = [];
  let orderFilter = 'open', requestFilter = 'pending';
  let dirtyCheck = null, lastHash = location.hash, lastScreen = null; // set by the product editor while it has unsaved changes

  const STATUSES = [['checkout', 'Unfinished checkout'], ['awaiting_payment', 'Awaiting payment'], ['paid', 'Paid'], ['shipped', 'Shipped'], ['completed', 'Completed'], ['cancelled', 'Cancelled']];
  const statusLabel = s => (STATUSES.find(x => x[0] === s) || [, s])[1];

  // ---------- auth ----------
  async function init() {
    const { data } = await sb.auth.getSession();
    session = data.session;
    sb.auth.onAuthStateChange((_e, s) => { const changed = !!s !== !!session; session = s; if (changed) boot(); });
    boot();
  }
  async function boot() {
    if (!session) { isAdmin = false; renderBar(); return loginView(); }
    const { data, error } = await sb.rpc('is_admin');
    isAdmin = !error && data === true;
    renderBar();
    if (!isAdmin) {
      app.innerHTML = `<div class="login panel"><h2>No store access</h2><p class="muted">${esc(session.user.email)} isn't on the admin list. Ask the store owner to add this email.</p><button class="btn ghost" id="so">Sign out</button></div>`;
      document.getElementById('so').onclick = () => sb.auth.signOut();
      return;
    }
    await loadAll();
    window.onhashchange = render;
    render();
  }
  function renderBar() {
    bar.innerHTML = session ? `<span class="who">${esc(session.user.email)}</span><a href="/" target="_blank" rel="noopener">View store ↗</a><button class="btn small" id="signOut">Sign out</button>` : `<a href="/">View store ↗</a>`;
    const so = document.getElementById('signOut'); if (so) so.onclick = () => sb.auth.signOut();
  }
  function loginView() {
    app.innerHTML = `<div class="login panel">
      <h2>Sign in</h2>
      <form id="lf" class="form" style="grid-template-columns:1fr">
        <div class="field"><label for="le">Email</label><input id="le" type="email" required autocomplete="email"></div>
        <div class="field"><label for="lp">Password</label><input id="lp" type="password" required autocomplete="current-password"></div>
        <p class="err" id="lerr"></p>
        <button class="btn" type="submit" id="lbtn">Sign in</button>
      </form>
    </div>`;
    document.getElementById('lf').onsubmit = async e => {
      e.preventDefault();
      const email = document.getElementById('le').value.trim(), password = document.getElementById('lp').value;
      const err = document.getElementById('lerr'), btn = document.getElementById('lbtn');
      err.textContent = ''; btn.disabled = true; btn.textContent = 'Signing in…';
      const res = await sb.auth.signInWithPassword({ email, password });
      if (res.error) { err.textContent = res.error.message; btn.disabled = false; btn.textContent = 'Sign in'; }
    };
  }

  // ---------- data ----------
  async function loadAll() {
    const [p, o, s, r, rv] = await Promise.all([
      sb.from('products').select('*').order('sort').order('created_at', { ascending: false }),
      sb.from('orders').select('*').order('created_at', { ascending: false }).limit(500),
      sb.from('settings').select('*').eq('id', 1).single(),
      sb.from('change_requests').select('*').order('created_at', { ascending: false }).limit(500),
      sb.from('reviews').select('*').order('review_date', { ascending: false }).limit(2000)
    ]);
    const bad = p.error || o.error || s.error || r.error || rv.error;
    if (bad) toast('Could not load everything: ' + bad.message);
    products = p.data || []; orders = o.data || []; settings = s.data; requests = r.data || []; reviews = rv.data || [];
  }

  // ---------- views ----------
  function tabs(active) {
    const open = orders.filter(o => o.status === 'awaiting_payment' || o.status === 'paid').length;
    const pendingReq = requests.filter(x => x.status === 'open' || x.status === 'in_progress').length;
    return `<nav class="tabs">${[['products', 'Products', products.length], ['orders', 'Orders', open], ['requests', 'Site changes', pendingReq], ['settings', 'Settings', null]]
      .map(([k, l, n]) => `<a class="tab ${active === k ? 'on' : ''}" href="#${k}">${l}${n !== null ? `<span class="n">${n}</span>` : ''}</a>`).join('')}</nav>`;
  }
  function render() {
    if (dirtyCheck && location.hash !== lastHash && dirtyCheck() && !confirm('You have unsaved changes. Leave without saving?')) {
      history.replaceState(null, '', lastHash || '#products'); return;
    }
    dirtyCheck = null; lastHash = location.hash;
    const [view, id] = location.hash.replace(/^#/, '').split('/');
    // Fade in only when moving to a different screen, not on every redraw.
    const screen = view + (id ? '/edit' : '');
    if (screen !== lastScreen) { lastScreen = screen; app.classList.remove('page-in'); void app.offsetWidth; app.classList.add('page-in'); clearTimeout(app._fade); app._fade = setTimeout(() => app.classList.remove('page-in'), 400); }
    if (view === 'orders') return ordersView();
    if (view === 'settings') return settingsView();
    if (view === 'requests') return requestsView();
    if (view === 'products' && id) return productEditor(id === 'new' ? null : id);
    return productsView();
  }
  function thumb(p) { return `<div class="thumb">${p.images && p.images.length ? `<img src="${esc(p.images[0])}" alt="">` : shirtSVG(p, 60)}</div>`; }
  const catLabel = k => (CATEGORIES.find(c => c[0] === k) || [, k])[1];
  function versionSummary(p) {
    const sold = versionInfo(p).filter(v => v.status !== 'off');
    if (!sold.length) return '<span class="warn">No version on sale</span>';
    return sold.map(v => `${v.key === 'fan' ? 'Fan' : 'Player'} ${v.price !== null ? money(v.price) : '—'}${v.status === 'out_of_stock' ? ' <span class="oos">out of stock</span>' : ''}`).join(' · ');
  }
  function productsView() {
    app.innerHTML = tabs('products') + `<div class="spread" style="margin-bottom:6px"><h1>Products</h1><a class="btn accent" href="#products/new">+ Add product</a></div>
      <p class="hint" style="margin:0 0 14px">The store shows products in this order. Use the arrows to move them.</p>
      <div class="list">${products.length ? products.map((p, i) => `<div class="prod ${p.active ? '' : 'off'}">
        <div class="order-btns"><button type="button" class="mv" data-mv="${p.id}" data-d="-1" aria-label="Move ${esc(p.name)} up" ${i === 0 ? 'disabled' : ''}>▲</button><button type="button" class="mv" data-mv="${p.id}" data-d="1" aria-label="Move ${esc(p.name)} down" ${i === products.length - 1 ? 'disabled' : ''}>▼</button></div>
        <a class="prod-link" href="#products/${p.id}">${thumb(p)}
        <div><strong>${esc(p.name)}${p.active ? '' : '<span class="badge hidden">Hidden</span>'}${p.featured ? '<span class="badge feat">Featured</span>' : ''}</strong>
        <small>${[p.subtitle, catLabel(p.category)].filter(Boolean).map(esc).join(' · ')}</small>
        <small>${versionSummary(p)}</small>
        <small>${(p.sizes || []).map(esc).join(' ') || 'no sizes'} · ${(p.images || []).length} photo${(p.images || []).length === 1 ? '' : 's'}${reviewLabel(p.id)}</small></div></a>
        <div class="row"><button class="btn small ghost" data-toggle="${p.id}">${p.active ? 'Hide' : 'Show'}</button><a class="btn small" href="#products/${p.id}">Edit</a></div>
      </div>`).join('') : '<div class="panel muted">No products yet. Add your first one.</div>'}</div>`;
    app.querySelectorAll('[data-toggle]').forEach(b => b.onclick = async () => {
      const p = products.find(x => x.id === b.dataset.toggle);
      b.disabled = true;
      const { data, error } = await sb.from('products').update({ active: !p.active, updated_at: new Date().toISOString() }).eq('id', p.id).select().single();
      if (error) { toast(error.message); b.disabled = false; return; }
      Object.assign(p, data); toast(p.active ? 'Now visible in the store' : 'Hidden from the store'); productsView();
    });
    app.querySelectorAll('[data-mv]').forEach(b => b.onclick = () => moveProduct(b.dataset.mv, +b.dataset.d));
  }
  // Swap a product with its neighbour, then renumber `sort` 0..n so the order is explicit and stable.
  async function moveProduct(id, dir) {
    const i = products.findIndex(p => p.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= products.length) return;
    const next = [...products];
    [next[i], next[j]] = [next[j], next[i]];
    const changed = next.map((p, k) => [p, k]).filter(([p, k]) => p.sort !== k);
    changed.forEach(([p, k]) => { p.sort = k; });
    products = next; productsView();
    const results = await Promise.all(changed.map(([p, k]) => sb.from('products').update({ sort: k }).eq('id', p.id)));
    const bad = results.find(r => r.error);
    if (bad) { toast('Could not save the new order: ' + bad.error.message); await loadAll(); productsView(); }
  }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
  }
  function slugify(s) { return String(s).toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 60) || 'shirt'; }
  function resizeImage(file, max = 1600) {
    return new Promise((resolve, reject) => {
      if (!file.type.startsWith('image/')) return reject(new Error(`${file.name} isn't an image`));
      if (file.size > 25 * 1024 * 1024) return reject(new Error(`${file.name} is over 25 MB`));
      const url = URL.createObjectURL(file); const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        c.toBlob(b => b ? resolve(b) : reject(new Error('Could not process ' + file.name)), 'image/jpeg', 0.86);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not open ' + file.name)); };
      img.src = url;
    });
  }

  // ---------- sizes ----------
  const SIZE_GROUPS = [
    ['Adult', ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL']],
    ['Kids', ['4Y', '6Y', '8Y', '10Y', '12Y', '14Y']]
  ];
  const KNOWN_SIZES = SIZE_GROUPS.flatMap(g => g[1]);
  // Order sizes the way a shopper reads them: the standard chips in chart order, then any custom ones.
  function sortSizes(list) {
    const known = KNOWN_SIZES.filter(s => list.includes(s));
    const custom = list.filter(s => !KNOWN_SIZES.includes(s));
    // TODO(human): decide how custom sizes are ordered. Right now they keep the order they were typed in.
    return known.concat(custom);
  }

  // Type a value and press Enter (or comma) to add it as a chip; ✕ or Backspace removes one.
  function chipInput(root, values, { placeholder = 'Type and press Enter', max = 20, normalize = s => s, onChange = () => {} } = {}) {
    let list = [...values];
    root.classList.add('chips');
    const emit = () => onChange(list);
    function add(raw) {
      raw.split(',').map(s => normalize(s.trim())).filter(Boolean).forEach(v => { if (!list.includes(v) && list.length < max) list.push(v); });
    }
    function draw(focus) {
      root.innerHTML = list.map((v, i) => `<span class="chip">${esc(v)}<button type="button" data-i="${i}" aria-label="Remove ${esc(v)}">✕</button></span>`).join('')
        + `<input type="text" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}">`;
      const inp = root.querySelector('input');
      root.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { list.splice(+b.dataset.i, 1); emit(); draw(true); });
      inp.onkeydown = e => {
        if (e.key === 'Enter' || e.key === ',') {
          e.preventDefault();
          if (inp.value.trim()) { add(inp.value); emit(); draw(true); }
        } else if (e.key === 'Backspace' && !inp.value && list.length) { list.pop(); emit(); draw(true); }
      };
      inp.onblur = () => { if (inp.value.trim()) { add(inp.value); emit(); draw(false); } };
      if (focus) inp.focus();
    }
    root.onclick = e => { if (e.target === root) root.querySelector('input').focus(); };
    draw(false);
    return { get: () => [...list], set(v) { list = [...v]; draw(false); } };
  }

  // ---------- product editor ----------
  function productEditor(id) {
    const existing = id ? products.find(p => p.id === id) : null;
    if (id && !existing) { location.hash = '#products'; return; }
    const p = existing ? { ...existing, images: [...(existing.images || [])], sizes: [...(existing.sizes || [])] } : {
      id: uuid(), name: '', subtitle: '', category: 'home', fit: 'fan', price: 65, description: '', images: [],
      fan_status: 'in_stock', fan_price: 65, player_status: 'off', player_price: null,
      sizes: ['S', 'M', 'L', 'XL', 'XXL'], color: '#1F4FA3', accent: '#FFFFFF', active: true, featured: false
    };
    const seg = (name, list, v) => `<div class="seg" role="radiogroup">${list.map(([k, l]) => `<label><input type="radio" name="${name}" value="${k}" ${k === v ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;
    const picked = new Set(p.sizes.filter(s => KNOWN_SIZES.includes(s)));
    const sizeRows = () => SIZE_GROUPS.map(([label, list]) => `<div class="size-row"><span class="size-lbl">${label}</span><div class="size-chips">${list.map(s => `<button type="button" class="size ${picked.has(s) ? 'on' : ''}" data-size="${s}" aria-pressed="${picked.has(s)}">${s}</button>`).join('')}</div>
      <button type="button" class="linkbtn" data-all="${label}">${list.every(s => picked.has(s)) ? 'Clear' : 'All'}</button></div>`).join('');

    app.innerHTML = tabs('products') + `<div class="ed-head"><a class="back" href="#products">← Products</a><h1>${existing ? esc(existing.name) : 'New product'}</h1></div>
      <form id="pf" class="editor" novalidate>
        <div class="ed-main">
          <section class="panel">
            <h2>Details</h2>
            <div class="field"><label for="f_name">Name</label><input id="f_name" maxlength="80" value="${esc(p.name)}" placeholder="e.g. Westbridge Home Shirt" autocomplete="off"></div>
            <div class="field"><label for="f_subtitle">Season or tagline <span class="hint">optional</span></label><input id="f_subtitle" maxlength="60" value="${esc(p.subtitle)}" placeholder="e.g. Home 25/26" autocomplete="off"></div>
            <div class="field"><label for="f_description">Description <span class="hint" id="descCount"></span></label><textarea id="f_description" maxlength="1500" rows="5" placeholder="Fabric, fit, badge, anything a buyer should know">${esc(p.description)}</textarea></div>
          </section>
          <section class="panel">
            <div class="spread"><h2>Photos</h2><span class="hint" id="phCount"></span></div>
            <p class="hint sub">Drag photos to reorder, or drop new ones here. The first photo is the cover.</p>
            <div class="photos" id="photos"></div>
            <input id="f_files" type="file" accept="image/*" multiple hidden>
          </section>
          <section class="panel" id="sizesPanel">
            <h2>Sizes</h2>
            <p class="hint sub">Tap the sizes this shirt comes in.</p>
            <div id="sizeRows">${sizeRows()}</div>
            <div class="size-row"><span class="size-lbl">Other</span><div id="f_other" class="grow"></div></div>
          </section>
          <section class="panel" id="reviewsPanel">
            <div class="spread"><h2>Reviews</h2>${existing ? '<button type="button" class="btn small" id="addReview">+ Add review</button>' : ''}</div>
            <p class="hint sub" id="reviewSummary"></p>
            <div id="reviewList" class="rv-list"></div>
          </section>
        </div>
        <aside class="ed-side">
          <section class="panel">
            <h2>In the store</h2>
            <div class="preview" id="preview"></div>
            <label class="switch"><input type="checkbox" id="f_active" ${p.active ? 'checked' : ''}><span class="track"></span><span><b>Visible</b><small>Shoppers can see and buy it</small></span></label>
            <label class="switch"><input type="checkbox" id="f_featured" ${p.featured ? 'checked' : ''}><span class="track"></span><span><b>Featured</b><small>Shown on the homepage</small></span></label>
          </section>
          <section class="panel" id="versionsPanel">
            <h2>Versions and prices</h2>
            <p class="hint sub">Sell the fan version, the player version, or both. Out of stock still shows, but can't be bought.</p>
            ${versionInfo(p).map(v => `<div class="ver" data-ver="${v.key}">
              <div class="ver-head"><b>${v.label}</b><small>${v.key === 'fan' ? 'Relaxed fit' : 'Slim, stretchy fit'}</small></div>
              ${seg('st_' + v.key, VERSION_STATUSES, v.status)}
              <div class="field ver-price"><label for="f_${v.key}_price">Price</label><div class="money"><span>$</span><input id="f_${v.key}_price" type="number" inputmode="decimal" min="0" step="0.01" value="${v.price !== null ? v.price : ''}" placeholder="0.00"><span class="cur">USD</span></div></div>
            </div>`).join('')}
          </section>
          <section class="panel">
            <h2>Collection</h2>
            ${seg('cat', CATEGORIES, p.category)}
          </section>
          <section class="panel" id="phPanel">
            <h2>Placeholder shirt</h2>
            <p class="hint sub" id="phNote"></p>
            <div class="swatches">
              <label class="swatch"><input id="f_color" type="color" value="${esc(p.color)}"><span>Shirt colour</span></label>
              <label class="swatch"><input id="f_accent" type="color" value="${esc(p.accent)}"><span>Trim colour</span></label>
            </div>
          </section>
          ${existing ? '<button class="btn danger block" type="button" id="del">Delete product</button>' : ''}
        </aside>
        <div class="savebar">
          <p class="err" id="perr" role="alert"></p>
          <span class="hint" id="dirty"></span>
          <a class="btn ghost" href="#products">Cancel</a>
          <button class="btn" type="submit" id="save">${existing ? 'Save changes' : 'Create product'}</button>
        </div>
      </form>`;

    const $ = id => document.getElementById(id);
    const form = $('pf'), photosEl = $('photos'), files = $('f_files');
    const other = chipInput($('f_other'), p.sizes.filter(s => !KNOWN_SIZES.includes(s)), {
      placeholder: 'Add a size, e.g. 5XL', max: 12, normalize: s => s.toUpperCase().slice(0, 8),
      onChange(list) {
        // Typing a standard size here just switches its chip on.
        const known = list.filter(s => KNOWN_SIZES.includes(s));
        if (known.length) { known.forEach(s => picked.add(s)); other.set(list.filter(s => !KNOWN_SIZES.includes(s))); drawSizes(); }
        changed();
      }
    });
    let uploading = 0, dragFrom = null;

    const numOrNull = id => { const raw = $(id).value.trim(); return raw === '' ? null : Number(raw); };
    // Versions: status + price for each, plus the derived lowest price and legacy fit for older code paths.
    function versionFields() {
      const f = {};
      VERSIONS.forEach(v => { f[v.key + '_status'] = form.querySelector(`[name=st_${v.key}]:checked`).value; f[v.key + '_price'] = numOrNull(`f_${v.key}_price`); });
      const sold = VERSIONS.filter(v => f[v.key + '_status'] !== 'off' && Number.isFinite(f[v.key + '_price']));
      f.price = sold.length ? Math.min(...sold.map(v => f[v.key + '_price'])) : NaN;
      f.fit = f.fan_status !== 'off' ? 'fan' : 'player';
      return f;
    }
    const collect = () => ({
      name: $('f_name').value.trim(), subtitle: $('f_subtitle').value.trim(), description: $('f_description').value.trim(),
      ...versionFields(),
      category: form.querySelector('[name=cat]:checked').value,
      sizes: sortSizes([...picked, ...other.get()]), images: [...p.images],
      color: $('f_color').value, accent: $('f_accent').value, active: $('f_active').checked, featured: $('f_featured').checked
    });
    const initial = JSON.stringify(collect());
    const isDirty = () => JSON.stringify(collect()) !== initial;
    dirtyCheck = isDirty;

    function drawPreview() {
      const d = collect();
      $('preview').innerHTML = `<div class="pv-img">${d.images.length ? `<img src="${esc(d.images[0])}" alt="">` : shirtSVG(d, 130)}${d.active ? '' : '<span class="badge hidden">Hidden</span>'}</div>
        <div class="pv-body"><small>${esc(d.subtitle) || '&nbsp;'}</small>
        <strong>${esc(d.name) || '<span class="muted">Product name</span>'}</strong><span>${Number.isFinite(d.price) ? priceLabel(d) : '—'}</span></div>`;
    }
    function changed() {
      drawPreview();
      $('descCount').textContent = `${$('f_description').value.length} / 1500`;
      $('dirty').textContent = isDirty() ? 'Unsaved changes' : '';
      $('phNote').textContent = p.images.length ? 'Not shown: this product has photos.' : 'Drawn in the store until you add photos.';
      $('phPanel').classList.toggle('dim', p.images.length > 0);
      $('versionsPanel').classList.remove('invalid');
      form.querySelectorAll('.ver').forEach(el => {
        const off = form.querySelector(`[name=st_${el.dataset.ver}]:checked`).value === 'off';
        el.classList.toggle('off', off);
      });
    }
    function drawSizes() {
      $('sizeRows').innerHTML = sizeRows();
      $('sizeRows').querySelectorAll('[data-size]').forEach(b => b.onclick = () => {
        const s = b.dataset.size; picked.has(s) ? picked.delete(s) : picked.add(s); drawSizes(); changed();
      });
      $('sizeRows').querySelectorAll('[data-all]').forEach(b => b.onclick = () => {
        const list = SIZE_GROUPS.find(g => g[0] === b.dataset.all)[1];
        const all = list.every(s => picked.has(s));
        list.forEach(s => all ? picked.delete(s) : picked.add(s)); drawSizes(); changed();
      });
      $('sizesPanel').classList.remove('invalid');
    }

    function movePhoto(from, to) {
      if (from === to) return;
      const [x] = p.images.splice(from, 1); p.images.splice(to, 0, x); drawPhotos(); changed();
    }
    function drawPhotos() {
      photosEl.innerHTML = p.images.map((src, i) => `<div class="photo ${i === 0 ? 'cover' : ''}" draggable="true" data-i="${i}">
          <img src="${esc(src)}" alt="Photo ${i + 1}" draggable="false">${i === 0 ? '<span class="cover-tag">Cover</span>' : ''}
          <div class="ctl">
            ${i > 0 ? `<button type="button" data-cover="${i}" title="Make cover" aria-label="Make photo ${i + 1} the cover">★</button>` : ''}
            <button type="button" data-l="${i}" aria-label="Move photo ${i + 1} left" ${i === 0 ? 'disabled' : ''}>←</button>
            <button type="button" data-r="${i}" aria-label="Move photo ${i + 1} right" ${i === p.images.length - 1 ? 'disabled' : ''}>→</button>
            <button type="button" data-x="${i}" aria-label="Remove photo ${i + 1}" class="rm">✕</button>
          </div></div>`).join('')
        + Array.from({ length: uploading }, () => '<div class="photo loading"><span class="spin"></span></div>').join('')
        + (p.images.length + uploading < 8 ? `<button type="button" class="upload" id="addPh"><b>+</b>Add photos<small>or drop them here</small></button>` : '');
      $('phCount').textContent = `${p.images.length} / 8`;
      photosEl.querySelectorAll('[data-x]').forEach(b => b.onclick = () => { p.images.splice(+b.dataset.x, 1); drawPhotos(); changed(); });
      photosEl.querySelectorAll('[data-l]').forEach(b => b.onclick = () => movePhoto(+b.dataset.l, +b.dataset.l - 1));
      photosEl.querySelectorAll('[data-r]').forEach(b => b.onclick = () => movePhoto(+b.dataset.r, +b.dataset.r + 1));
      photosEl.querySelectorAll('[data-cover]').forEach(b => b.onclick = () => movePhoto(+b.dataset.cover, 0));
      photosEl.querySelectorAll('.photo[data-i]').forEach(el => {
        const i = +el.dataset.i;
        el.ondragstart = e => { dragFrom = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); el.classList.add('dragging'); };
        el.ondragend = () => { dragFrom = null; el.classList.remove('dragging'); photosEl.querySelectorAll('.over').forEach(x => x.classList.remove('over')); };
        el.ondragover = e => { if (dragFrom === null) return; e.preventDefault(); el.classList.add('over'); };
        el.ondragleave = () => el.classList.remove('over');
        el.ondrop = e => { if (dragFrom === null) return; e.preventDefault(); e.stopPropagation(); const from = dragFrom; dragFrom = null; movePhoto(from, i); };
      });
      const add = $('addPh'); if (add) add.onclick = () => files.click();
    }
    const hasFiles = e => Array.from(e.dataTransfer?.types || []).includes('Files');
    photosEl.ondragover = e => { if (!hasFiles(e)) return; e.preventDefault(); photosEl.classList.add('drop'); };
    photosEl.ondragleave = e => { if (!photosEl.contains(e.relatedTarget)) photosEl.classList.remove('drop'); };
    photosEl.ondrop = e => { if (!hasFiles(e)) return; e.preventDefault(); photosEl.classList.remove('drop'); upload(e.dataTransfer.files); };
    files.onchange = () => { upload(files.files); files.value = ''; };
    async function upload(fileList) {
      const room = 8 - p.images.length - uploading;
      const list = Array.from(fileList || []).filter(f => f.type.startsWith('image/'));
      if (list.length > room) toast(`Only ${room} more photo${room === 1 ? '' : 's'} fit (8 max).`);
      const batch = list.slice(0, Math.max(0, room));
      if (!batch.length) return;
      uploading += batch.length; drawPhotos();
      for (const f of batch) {
        try {
          const blob = await resizeImage(f);
          const path = `${p.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
          const { error } = await sb.storage.from('product-images').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
          if (error) throw error;
          p.images.push(sb.storage.from('product-images').getPublicUrl(path).data.publicUrl);
        } catch (e) { toast(e.message || 'Upload failed'); }
        uploading--; drawPhotos(); changed();
      }
    }

    drawPhotos(); drawSizes(); changed(); bindReviews(p, existing);
    form.addEventListener('input', e => { e.target.closest('.field')?.classList.remove('invalid'); changed(); });
    form.addEventListener('change', changed);
    if (!existing) $('f_name').focus();

    function fail(msg, el) {
      $('perr').textContent = msg;
      if (el) { el.classList.add('invalid'); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.querySelector('input,textarea')?.focus({ preventScroll: true }); }
    }
    form.onsubmit = async e => {
      e.preventDefault();
      $('perr').textContent = '';
      if (uploading) return fail('Wait for the photos to finish uploading.');
      const d = collect();
      if (!d.name) return fail('Give the product a name.', $('f_name').closest('.field'));
      const selling = VERSIONS.filter(v => d[v.key + '_status'] !== 'off');
      if (!selling.length) return fail('Sell at least one version (fan or player). To take the product down, switch off Visible instead.', $('versionsPanel'));
      for (const v of selling) {
        const pr = d[v.key + '_price'];
        if (!Number.isFinite(pr) || pr < 0) return fail(`Enter a price for the ${v.label.toLowerCase()}.`, $(`f_${v.key}_price`).closest('.field'));
      }
      if (!d.sizes.length) return fail('Pick at least one size.', $('sizesPanel'));
      const row = { ...d, updated_at: new Date().toISOString() };
      VERSIONS.forEach(v => { if (!Number.isFinite(row[v.key + '_price']) || row[v.key + '_price'] < 0) row[v.key + '_price'] = null; });
      const btn = $('save'); btn.disabled = true; btn.textContent = 'Saving…';
      let res;
      if (existing) res = await sb.from('products').update(row).eq('id', p.id).select().single();
      else {
        let slug = slugify(d.name);
        if (products.some(x => x.slug === slug)) slug += '-' + Math.random().toString(36).slice(2, 6);
        const sort = products.length ? Math.min(...products.map(x => Number(x.sort) || 0)) - 1 : 0; // new products go to the top
        res = await sb.from('products').insert({ ...row, id: p.id, slug, sort }).select().single();
      }
      if (res.error) { fail(res.error.message); btn.disabled = false; btn.textContent = existing ? 'Save changes' : 'Create product'; return; }
      if (existing) Object.assign(existing, res.data); else products.unshift(res.data);
      products.sort((a, b) => a.sort - b.sort);
      dirtyCheck = null;
      toast(existing ? 'Saved. The store is updated.' : (d.active ? 'Product created and live in the store.' : 'Product created (hidden).'));
      location.hash = '#products';
    };
    const del = $('del');
    if (del) del.onclick = async () => {
      if (!confirm(`Delete “${p.name}”? Past orders keep their details. To take it down temporarily, switch off Visible instead.`)) return;
      const { error } = await sb.from('products').delete().eq('id', p.id);
      if (error) { toast(error.message); return; }
      products = products.filter(x => x.id !== p.id);
      dirtyCheck = null;
      toast('Product deleted'); location.hash = '#products';
    };
  }

  // ---------- reviews (added by hand from customer emails, saved straight away) ----------
  const starText = n => '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
  const reviewsOf = pid => reviews.filter(r => r.product_id === pid);
  const avgRating = list => list.length ? list.reduce((n, r) => n + r.rating, 0) / list.length : 0;
  const today = () => new Date().toISOString().slice(0, 10);
  function reviewLabel(pid) {
    const shown = reviewsOf(pid).filter(r => r.published);
    return shown.length ? ` · <span class="stars">★</span> ${avgRating(shown).toFixed(1)} (${shown.length} review${shown.length === 1 ? '' : 's'})` : '';
  }

  function bindReviews(p, existing) {
    const listEl = document.getElementById('reviewList');
    const addBtn = document.getElementById('addReview');
    function draw() {
      const list = reviewsOf(p.id).sort((a, b) => (b.review_date || '').localeCompare(a.review_date || ''));
      const shown = list.filter(r => r.published);
      document.getElementById('reviewSummary').innerHTML = list.length
        ? `<span class="stars">${starText(Math.round(avgRating(shown)))}</span> <b>${shown.length ? avgRating(shown).toFixed(1) : '–'}</b> · ${shown.length} on the site${list.length > shown.length ? ` · ${list.length - shown.length} hidden` : ''}`
        : '';
      if (!existing) { listEl.innerHTML = '<div class="empty-note">Create the product first, then you can add reviews to it.</div>'; return; }
      listEl.innerHTML = list.length ? list.map(r => `<article class="rv ${r.published ? '' : 'off'}">
          <div class="rv-top"><span class="stars" aria-label="${r.rating} out of 5 stars">${starText(r.rating)}</span>
            ${r.published ? '' : '<span class="badge hidden">Hidden</span>'}${r.verified ? '<span class="badge ok">Verified buyer</span>' : ''}</div>
          <div class="rv-who"><b>${esc(r.author_name)}</b>${r.location ? ' · ' + esc(r.location) : ''} · ${esc(fmtDate(r.review_date))}${r.size ? ' · size ' + esc(r.size) : ''}</div>
          ${r.title ? `<div class="rv-title">${esc(r.title)}</div>` : ''}
          ${r.body ? `<p class="rv-body">${esc(r.body)}</p>` : ''}
          ${(r.images || []).length ? `<div class="rv-pics">${r.images.map(src => `<img src="${esc(src)}" alt="">`).join('')}</div>` : ''}
          <div class="rv-actions"><button type="button" class="btn small ghost" data-rv-edit="${r.id}">Edit</button><button type="button" class="btn small danger" data-rv-del="${r.id}">Delete</button></div>
        </article>`).join('')
        : '<div class="empty-note">No reviews yet. When a customer emails you a review, add it here.</div>';
      listEl.querySelectorAll('[data-rv-edit]').forEach(b => b.onclick = () => reviewDialog(p, reviews.find(r => r.id === b.dataset.rvEdit), draw));
      listEl.querySelectorAll('[data-rv-del]').forEach(b => b.onclick = async () => {
        const r = reviews.find(x => x.id === b.dataset.rvDel);
        if (!confirm(`Delete the review from ${r.author_name}? This can't be undone. To keep it but take it off the site, edit it and switch off "Show on the site".`)) return;
        b.disabled = true;
        const { error } = await sb.from('reviews').delete().eq('id', r.id);
        if (error) { toast(error.message); b.disabled = false; return; }
        reviews = reviews.filter(x => x.id !== r.id); toast('Review deleted'); draw();
      });
    }
    if (addBtn) addBtn.onclick = () => reviewDialog(p, null, draw);
    draw();
  }
  function fmtDate(d) {
    if (!d) return '';
    const dt = new Date(d + 'T12:00:00');
    return isNaN(dt) ? d : dt.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function reviewDialog(p, existing, done) {
    const r = existing ? { ...existing, images: [...(existing.images || [])] }
      : { author_name: '', location: '', rating: 5, title: '', body: '', images: [], size: '', verified: true, published: true, review_date: today() };
    const dlg = document.createElement('dialog');
    dlg.className = 'modal';
    const sizes = [...new Set([...(p.sizes || []), ...(r.size ? [r.size] : [])])];
    dlg.innerHTML = `<form method="dialog" id="rvf" class="modal-in" novalidate>
      <div class="modal-head"><h2>${existing ? 'Edit review' : 'Add a review'}</h2><button type="button" class="x" data-close aria-label="Close">✕</button></div>
      <div class="modal-body">
        <div class="field"><span class="lbl">Rating</span>
          <div class="star-pick" role="radiogroup" aria-label="Rating">${[1, 2, 3, 4, 5].map(n => `<label><input type="radio" name="rating" value="${n}" ${n === r.rating ? 'checked' : ''}><span aria-label="${n} star${n > 1 ? 's' : ''}">★</span></label>`).join('')}<span class="hint" id="rvStarLbl"></span></div>
        </div>
        <div class="two">
          <div class="field"><label for="rv_name">Customer name</label><input id="rv_name" maxlength="60" value="${esc(r.author_name)}" placeholder="e.g. Marco R."></div>
          <div class="field"><label for="rv_loc">Location <span class="hint">optional</span></label><input id="rv_loc" maxlength="60" value="${esc(r.location)}" placeholder="e.g. Toronto, ON"></div>
        </div>
        <div class="field"><label for="rv_title">Headline <span class="hint">optional</span></label><input id="rv_title" maxlength="100" value="${esc(r.title)}" placeholder="e.g. Quality is unreal for the price"></div>
        <div class="field"><label for="rv_body">Review</label><textarea id="rv_body" rows="5" maxlength="2000" placeholder="Paste what the customer wrote">${esc(r.body)}</textarea></div>
        <div class="two">
          <div class="field"><label for="rv_size">Size they bought <span class="hint">optional</span></label><select id="rv_size"><option value="">Not given</option>${sizes.map(s => `<option ${s === r.size ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div>
          <div class="field"><label for="rv_date">Date</label><input id="rv_date" type="date" value="${esc(r.review_date)}" max="${today()}"></div>
        </div>
        <div class="field"><span class="lbl">Customer photos <span class="hint">· up to 4</span></span><div class="rv-photos" id="rvPhotos"></div><input type="file" id="rv_files" accept="image/*" multiple hidden></div>
        <label class="switch"><input type="checkbox" id="rv_verified" ${r.verified ? 'checked' : ''}><span class="track"></span><span><b>Verified buyer</b><small>They ordered from the store</small></span></label>
        <label class="switch"><input type="checkbox" id="rv_pub" ${r.published ? 'checked' : ''}><span class="track"></span><span><b>Show on the site</b><small>Switch off to keep it here but hide it from shoppers</small></span></label>
      </div>
      <div class="modal-foot"><p class="err" id="rverr" role="alert"></p><button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" class="btn" id="rvSave">${existing ? 'Save review' : 'Add review'}</button></div>
    </form>`;
    document.body.appendChild(dlg);
    const $ = id => dlg.querySelector('#' + id);
    let uploading = 0;
    const LABELS = ['', 'Terrible', 'Poor', 'Okay', 'Good', 'Excellent'];
    const starLbl = () => { $('rvStarLbl').textContent = LABELS[+dlg.querySelector('[name=rating]:checked').value]; };
    dlg.querySelectorAll('[name=rating]').forEach(i => i.onchange = starLbl); starLbl();
    function drawPics() {
      $('rvPhotos').innerHTML = r.images.map((src, i) => `<div class="rv-ph"><img src="${esc(src)}" alt="Photo ${i + 1}"><button type="button" data-rm="${i}" aria-label="Remove photo ${i + 1}">✕</button></div>`).join('')
        + Array.from({ length: uploading }, () => '<div class="rv-ph loading"><span class="spin"></span></div>').join('')
        + (r.images.length + uploading < 4 ? '<button type="button" class="rv-add" id="rvAdd"><b>+</b>Add photo</button>' : '');
      $('rvPhotos').querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { r.images.splice(+b.dataset.rm, 1); drawPics(); });
      const add = $('rvAdd'); if (add) add.onclick = () => $('rv_files').click();
    }
    $('rv_files').onchange = async () => {
      const list = Array.from($('rv_files').files || []).slice(0, 4 - r.images.length - uploading); $('rv_files').value = '';
      uploading += list.length; drawPics();
      for (const f of list) {
        try {
          const blob = await resizeImage(f, 1400);
          const path = `${p.id}/reviews/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
          const { error } = await sb.storage.from('product-images').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
          if (error) throw error;
          r.images.push(sb.storage.from('product-images').getPublicUrl(path).data.publicUrl);
        } catch (e) { toast(e.message || 'Upload failed'); }
        uploading--; drawPics();
      }
    };
    drawPics();
    const close = () => dlg.close();
    dlg.querySelectorAll('[data-close]').forEach(b => b.onclick = close);
    dlg.addEventListener('close', () => dlg.remove());
    dlg.addEventListener('click', e => { if (e.target === dlg) close(); }); // click on the backdrop
    $('rvf').onsubmit = async e => {
      e.preventDefault();
      const err = $('rverr'); err.textContent = '';
      if (uploading) { err.textContent = 'Wait for the photos to finish uploading.'; return; }
      const row = {
        product_id: p.id, author_name: $('rv_name').value.trim(), location: $('rv_loc').value.trim(),
        rating: +dlg.querySelector('[name=rating]:checked').value, title: $('rv_title').value.trim(), body: $('rv_body').value.trim(),
        size: $('rv_size').value, review_date: $('rv_date').value || today(), images: r.images,
        verified: $('rv_verified').checked, published: $('rv_pub').checked, updated_at: new Date().toISOString()
      };
      if (!row.author_name) { err.textContent = 'Add the customer’s name (first name and initial is fine).'; $('rv_name').focus(); return; }
      if (!row.body && !row.title && !row.images.length) { err.textContent = 'Add the review text, a headline or a photo.'; $('rv_body').focus(); return; }
      const btn = $('rvSave'); btn.disabled = true; btn.textContent = 'Saving…';
      const res = existing ? await sb.from('reviews').update(row).eq('id', existing.id).select().single()
        : await sb.from('reviews').insert(row).select().single();
      if (res.error) { err.textContent = res.error.message; btn.disabled = false; btn.textContent = existing ? 'Save review' : 'Add review'; return; }
      if (existing) Object.assign(existing, res.data); else reviews.unshift(res.data);
      toast(existing ? 'Review saved' : (row.published ? 'Review added. It’s on the site now.' : 'Review added (hidden).'));
      close(); done();
    };
    dlg.showModal();
    (existing ? $('rv_body') : $('rv_name')).focus();
  }

  function ordersView() {
    // "Unfinished" = someone pressed PayPal/Card but never paid. Kept out of every other list.
    const filters = [['open', 'To do'], ['awaiting_payment', 'Awaiting payment'], ['paid', 'Paid'], ['shipped', 'Shipped'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['all', 'All'], ['checkout', 'Unfinished']];
    const list = orders.filter(o => orderFilter === 'checkout' ? o.status === 'checkout' : o.status === 'checkout' ? false : orderFilter === 'all' ? true : orderFilter === 'open' ? (o.status === 'awaiting_payment' || o.status === 'paid') : o.status === orderFilter);
    app.innerHTML = tabs('orders') + `<div class="spread" style="margin-bottom:14px"><h1>Orders</h1><button class="btn ghost small" id="refresh">Refresh</button></div>
      <div class="filters">${filters.map(([k, l]) => `<button class="tab ${orderFilter === k ? 'on' : ''}" data-f="${k}">${l}</button>`).join('')}</div>
      <div class="list">${list.length ? list.map(orderCard).join('') : '<div class="panel muted">No orders here.</div>'}</div>`;
    app.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { orderFilter = b.dataset.f; ordersView(); });
    document.getElementById('refresh').onclick = async () => { await loadAll(); ordersView(); toast('Orders refreshed'); };
    app.querySelectorAll('[data-save]').forEach(b => b.onclick = () => saveOrder(b.dataset.save));
  }
  // How the order was paid, from the PayPal checkout (blank for PayPal.Me / manual payments).
  function paymentLine(o) {
    if (!o.paypal_capture_id && !o.paid_at) return o.paypal_order_id ? `<div class="pay-line wait">Started PayPal checkout, not paid yet</div>` : '';
    const how = o.payment_method === 'card' ? 'Card (through PayPal)' : 'PayPal';
    const mismatch = o.paid_amount != null && Number(o.paid_amount).toFixed(2) !== Number(o.total).toFixed(2);
    return `<div class="pay-line ${mismatch || !o.paid_at ? 'warn' : ''}">${mismatch ? '⚠ ' : '✓ '}Paid ${o.paid_amount != null ? money(o.paid_amount) : ''} by ${how}${o.paid_at ? ' · ' + new Date(o.paid_at).toLocaleString() : ' · pending at PayPal'}${mismatch ? ' · amount differs from order total, check PayPal' : ''}
      <span class="hint">PayPal transaction ${esc(o.paypal_capture_id || '')}. Refund it from the PayPal business account.</span></div>`;
  }
  function orderCard(o) {
    const a = o.address || {};
    return `<div class="order">
      <div class="order-head"><div><strong>${esc(o.ref)}</strong> · ${money(o.total)} <span class="st ${esc(o.status)}">${esc(statusLabel(o.status))}</span></div>
      <span class="hint">${new Date(o.created_at).toLocaleString()}</span></div>
      ${o.status === 'checkout' && !o.email ? `<div class="hint" style="margin-top:6px">Customer opened PayPal but didn't pay, so there are no contact or shipping details. Nothing to do.</div>` : `
      <div class="hint" style="margin-top:6px">${esc(o.customer_name)} · <a href="mailto:${esc(o.email)}">${esc(o.email)}</a>${o.phone ? ' · ' + esc(o.phone) : ''}</div>
      <div class="hint">Ship to: ${esc([a.street, a.city, a.region, a.postal, a.country].filter(Boolean).join(', ')) || '<b>No address</b>'}</div>`}
      <ul>${(o.items || []).map(i => `<li>${esc(i.name)}${i.version ? ` (${i.version === 'player' ? 'Player' : 'Fan'} version)` : ''} — size ${esc(i.size)} × ${i.qty}${i.patch ? ' · ' + esc(i.patch) + ' patch' : ''}${i.personalization ? ' · print “' + esc(i.personalization) + '”' : ''} · ${money(i.unit_price * i.qty)}</li>`).join('')}</ul>
      ${o.note ? `<div class="hint">Customer note: ${esc(o.note)}</div>` : ''}
      ${paymentLine(o)}
      <div class="order-edit">
        <div class="field"><label for="s_${o.id}">Status</label><select id="s_${o.id}">${STATUSES.map(([k, l]) => `<option value="${k}" ${k === o.status ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="field"><label for="t_${o.id}">Tracking number</label><input id="t_${o.id}" value="${esc(o.tracking)}"></div>
        <div class="field"><label for="n_${o.id}">Private note</label><input id="n_${o.id}" value="${esc(o.admin_note)}"></div>
        <button class="btn" data-save="${o.id}">Save</button>
      </div>
    </div>`;
  }
  async function saveOrder(id) {
    const o = orders.find(x => x.id === id);
    const row = { status: document.getElementById('s_' + id).value, tracking: document.getElementById('t_' + id).value.trim(), admin_note: document.getElementById('n_' + id).value.trim(), updated_at: new Date().toISOString() };
    const { data, error } = await sb.from('orders').update(row).eq('id', id).select().single();
    if (error) { toast(error.message); return; }
    Object.assign(o, data); toast(`${o.ref} saved`); ordersView();
  }

  // ---------- site change requests ----------
  const REQ_STATUS = { open: 'Not started', in_progress: 'In progress', done: 'Done', wont_do: "Won't do" };
  function requestsView() {
    const filters = [['pending', 'To do'], ['done', 'Done'], ['wont_do', "Won't do"], ['all', 'All']];
    const order = { high: 0, normal: 1, low: 2 };
    let list = requests.filter(x => requestFilter === 'all' ? true : requestFilter === 'pending' ? (x.status === 'open' || x.status === 'in_progress') : x.status === requestFilter);
    if (requestFilter === 'pending') list = [...list].sort((a, b) => (order[a.priority] - order[b.priority]) || (new Date(a.created_at) - new Date(b.created_at)));
    const me = (session.user.email || '').toLowerCase();
    app.innerHTML = tabs('requests') + `<div class="spread" style="margin-bottom:6px"><h1>Site changes</h1><button class="btn ghost small" id="rRefresh">Refresh</button></div>
      <p class="hint" style="margin:0 0 14px">Write down anything you want changed on the site. Claude works through the list when asked and replies on each one.</p>
      <form id="rf" class="panel form" style="margin-bottom:18px">
        <div class="field full"><label for="r_body">What should change?</label><textarea id="r_body" maxlength="4000" required placeholder="e.g. Make the product photos bigger on phones, and add a size chart image to every product page."></textarea></div>
        <div class="field"><label for="r_pri">Priority</label><select id="r_pri"><option value="normal">Normal</option><option value="high">High</option><option value="low">Low</option></select></div>
        <div class="field" style="justify-content:flex-end"><button class="btn" type="submit" id="r_add">Add request</button></div>
        <p class="err full" id="rerr" style="margin:0"></p>
      </form>
      <div class="filters">${filters.map(([k, l]) => `<button class="tab ${requestFilter === k ? 'on' : ''}" data-rf="${k}">${l}</button>`).join('')}</div>
      <div class="list">${list.length ? list.map(x => `<div class="order req ${esc(x.status)}">
        <div class="order-head"><div><span class="st r-${esc(x.status)}">${esc(REQ_STATUS[x.status] || x.status)}</span>${x.priority !== 'normal' ? ` <span class="badge pri-${esc(x.priority)}">${esc(x.priority)} priority</span>` : ''}</div>
        <span class="hint">${esc(x.author_email)} · ${new Date(x.created_at).toLocaleString()}</span></div>
        <p class="req-body">${esc(x.body)}</p>
        ${x.response ? `<div class="req-reply"><b>Claude${x.resolved_at ? ' · ' + new Date(x.resolved_at).toLocaleDateString() : ''}:</b> ${esc(x.response)}</div>` : ''}
        ${x.status === 'open' && x.author_email === me ? `<div class="row" style="justify-content:flex-end"><button class="btn small danger" data-rdel="${x.id}">Withdraw</button></div>` : ''}
      </div>`).join('') : `<div class="panel muted">${requestFilter === 'pending' ? 'Nothing waiting. Add a request above.' : 'Nothing here yet.'}</div>`}</div>`;
    app.querySelectorAll('[data-rf]').forEach(b => b.onclick = () => { requestFilter = b.dataset.rf; requestsView(); });
    document.getElementById('rRefresh').onclick = async () => { await loadAll(); requestsView(); toast('Refreshed'); };
    document.getElementById('rf').onsubmit = async e => {
      e.preventDefault();
      const body = document.getElementById('r_body').value.trim();
      const err = document.getElementById('rerr'); err.textContent = '';
      if (!body) { err.textContent = 'Describe the change first.'; return; }
      const btn = document.getElementById('r_add'); btn.disabled = true;
      const { data, error } = await sb.from('change_requests').insert({ body, priority: document.getElementById('r_pri').value, author_email: me }).select().single();
      btn.disabled = false;
      if (error) { err.textContent = error.message; return; }
      requests.unshift(data); requestFilter = 'pending'; toast('Request added'); requestsView();
    };
    app.querySelectorAll('[data-rdel]').forEach(b => b.onclick = async () => {
      if (!confirm('Withdraw this request?')) return;
      const { error } = await sb.from('change_requests').delete().eq('id', b.dataset.rdel);
      if (error) { toast(error.message); return; }
      requests = requests.filter(x => x.id !== b.dataset.rdel); toast('Request withdrawn'); requestsView();
    });
  }

  function settingsView() {
    const s = settings;
    sb.functions.invoke('paypal', { body: { action: 'config' } }).then(({ data }) => {
      const el = document.getElementById('ppStatus'); if (!el) return;
      el.innerHTML = data && data.client_id
        ? (data.env === 'live' ? '✓ Connected. Customers pay with PayPal or card.' : '✓ Connected in <b>test mode</b> (sandbox). No real money is taken. Add LIVE_PAYPAL_CLIENT_ID and LIVE_PAYPAL_CLIENT_SECRET in Supabase to go live.')
        : data && data.problem === 'rejected'
          ? `⚠ PayPal rejected the keys (${data.env}). Check the Client ID and Secret are from the same PayPal app (${data.env === 'live' ? 'LIVE_PAYPAL_CLIENT_ID / LIVE_PAYPAL_CLIENT_SECRET, from the Live tab' : 'PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET, from the Sandbox tab'}). Customers get the PayPal.Me link until this is fixed.`
          : 'Not set up. Customers get the PayPal.Me link instead. See README → PayPal checkout.';
    }).catch(() => { const el = document.getElementById('ppStatus'); if (el) el.textContent = 'Could not check.'; });
    app.innerHTML = tabs('settings') + `<h1 style="margin-bottom:14px">Settings</h1>
      <form id="sf" class="panel form">
        <div class="field full"><span class="lbl">PayPal checkout (PayPal and card buttons)</span><div class="static" id="ppStatus">Checking…</div></div>
        <div class="field"><label for="s_paypal">PayPal.Me username <span class="hint">· backup</span></label><input id="s_paypal" required value="${esc(s.paypal_handle)}"><span class="hint">Only used if PayPal checkout isn't set up.</span></div>
        <div class="field"><span class="lbl">Support email (shown to customers)</span><div class="static">${esc(SUPPORT_EMAIL)}</div><span class="hint">Set in the site code (shared.js).</span></div>
        <div class="field full"><label for="s_instr">Payment instructions (shown after checkout)</label><textarea id="s_instr" required>${esc(s.payment_instructions)}</textarea></div>
        <div class="field full"><label>Patch options <span class="hint">· type one and press Enter</span></label><div id="s_patches"></div></div>
        <div class="field"><label for="s_patch_price">Patch price (USD)</label><input id="s_patch_price" type="number" min="0" step="0.01" value="${Number(s.patch_price)}"></div>
        <div class="field"><label for="s_pers_price">Name + number price (USD)</label><input id="s_pers_price" type="number" min="0" step="0.01" value="${Number(s.personalization_price)}"></div>
        <div class="field"><label for="s_delivery">Delivery estimate</label><input id="s_delivery" value="${esc(s.delivery_estimate)}"></div>
        <div class="field"><label for="s_returns">Return window (days)</label><input id="s_returns" type="number" min="0" step="1" value="${Number(s.return_days)}"></div>
        <p class="err full" id="serr"></p>
        <div class="full"><button class="btn" type="submit">Save settings</button></div>
      </form>`;
    const patches = chipInput(document.getElementById('s_patches'), s.patch_options || [], { placeholder: 'e.g. Champions League', max: 10 });
    document.getElementById('sf').onsubmit = async e => {
      e.preventDefault();
      const v = id => document.getElementById(id).value;
      const row = {
        paypal_handle: v('s_paypal').trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?paypal\.me\//i, '').replace(/\/.*$/, ''),
        payment_instructions: v('s_instr').trim(),
        patch_options: patches.get(),
        patch_price: Number(v('s_patch_price')), personalization_price: Number(v('s_pers_price')),
        delivery_estimate: v('s_delivery').trim(), return_days: parseInt(v('s_returns'), 10) || 0, updated_at: new Date().toISOString()
      };
      if (!row.paypal_handle || !row.payment_instructions) { document.getElementById('serr').textContent = 'PayPal username and payment instructions are required.'; return; }
      if ([row.patch_price, row.personalization_price].some(n => !Number.isFinite(n) || n < 0)) { document.getElementById('serr').textContent = 'Prices must be 0 or more.'; return; }
      const { data, error } = await sb.from('settings').update(row).eq('id', 1).select().single();
      if (error) { document.getElementById('serr').textContent = error.message; return; }
      settings = data; toast('Settings saved. The store is updated.');
    };
  }

  window.addEventListener('beforeunload', e => { if (dirtyCheck && dirtyCheck()) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      const f = document.querySelector('dialog[open] form') || document.getElementById('pf') || document.getElementById('sf');
      if (f) { e.preventDefault(); f.requestSubmit(); }
    }
  });

  init();
})();
