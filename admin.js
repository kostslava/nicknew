// Jersey Kingdom store manager. Every write goes to Supabase and is checked by row-level security:
// only emails in the `admins` table can change products, orders or settings.
(function () {
  const { sb, esc, money, shirtSVG, toast, CATEGORIES, FITS } = window.JK;
  const app = document.getElementById('app');
  const bar = document.getElementById('barRight');
  let session = null, isAdmin = false;
  let products = [], orders = [], settings = null, requests = [];
  let orderFilter = 'open', requestFilter = 'pending';

  const STATUSES = [['awaiting_payment', 'Awaiting payment'], ['paid', 'Paid'], ['shipped', 'Shipped'], ['completed', 'Completed'], ['cancelled', 'Cancelled']];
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
    window.addEventListener('hashchange', render);
    render();
  }
  function renderBar() {
    bar.innerHTML = session ? `<span class="muted" style="color:#9a9a9a">${esc(session.user.email)}</span><a href="/" target="_blank" rel="noopener">View store ↗</a><button class="btn small ghost" id="signOut">Sign out</button>` : `<a href="/">View store ↗</a>`;
    const so = document.getElementById('signOut'); if (so) so.onclick = () => sb.auth.signOut();
  }
  function loginView(mode = 'in') {
    app.innerHTML = `<div class="login panel">
      <h2>${mode === 'in' ? 'Sign in' : 'Create your admin login'}</h2>
      <form id="lf" class="form" style="grid-template-columns:1fr">
        <div class="field"><label for="le">Email</label><input id="le" type="email" required autocomplete="email"></div>
        <div class="field"><label for="lp">Password</label><input id="lp" type="password" required minlength="8" autocomplete="${mode === 'in' ? 'current-password' : 'new-password'}"></div>
        <p class="err" id="lerr"></p>
        <button class="btn" type="submit">${mode === 'in' ? 'Sign in' : 'Create login'}</button>
      </form>
      <p class="hint" style="margin-top:14px">${mode === 'in' ? 'First time? <a href="#" id="sw">Create your login</a> with the email the owner added.' : 'Already set up? <a href="#" id="sw">Sign in</a>'}</p>
    </div>`;
    document.getElementById('sw').onclick = e => { e.preventDefault(); loginView(mode === 'in' ? 'up' : 'in'); };
    document.getElementById('lf').onsubmit = async e => {
      e.preventDefault();
      const email = document.getElementById('le').value.trim(), password = document.getElementById('lp').value;
      const err = document.getElementById('lerr'); err.textContent = '';
      if (password.length < 8) { err.textContent = 'Use at least 8 characters.'; return; }
      const res = mode === 'in' ? await sb.auth.signInWithPassword({ email, password }) : await sb.auth.signUp({ email, password });
      if (res.error) { err.textContent = res.error.message; return; }
      if (mode === 'up' && !res.data.session) { err.style.color = '#11602F'; err.textContent = 'Check your inbox to confirm the email, then sign in.'; }
    };
  }

  // ---------- data ----------
  async function loadAll() {
    const [p, o, s, r] = await Promise.all([
      sb.from('products').select('*').order('sort').order('created_at', { ascending: false }),
      sb.from('orders').select('*').order('created_at', { ascending: false }).limit(500),
      sb.from('settings').select('*').eq('id', 1).single(),
      sb.from('change_requests').select('*').order('created_at', { ascending: false }).limit(500)
    ]);
    const bad = p.error || o.error || s.error || r.error;
    if (bad) toast('Could not load everything: ' + bad.message);
    products = p.data || []; orders = o.data || []; settings = s.data; requests = r.data || [];
  }

  // ---------- views ----------
  function tabs(active) {
    const open = orders.filter(o => o.status === 'awaiting_payment' || o.status === 'paid').length;
    const pendingReq = requests.filter(x => x.status === 'open' || x.status === 'in_progress').length;
    return `<nav class="tabs">${[['products', 'Products', products.length], ['orders', 'Orders', open], ['requests', 'Site changes', pendingReq], ['settings', 'Settings', null]]
      .map(([k, l, n]) => `<a class="tab ${active === k ? 'on' : ''}" href="#${k}">${l}${n !== null ? `<span class="n">${n}</span>` : ''}</a>`).join('')}</nav>`;
  }
  function render() {
    const [view, id] = location.hash.replace(/^#/, '').split('/');
    if (view === 'orders') return ordersView();
    if (view === 'settings') return settingsView();
    if (view === 'requests') return requestsView();
    if (view === 'products' && id) return productEditor(id === 'new' ? null : id);
    return productsView();
  }
  function thumb(p) { return `<div class="thumb">${p.images && p.images.length ? `<img src="${esc(p.images[0])}" alt="">` : shirtSVG(p, 60)}</div>`; }
  function productsView() {
    app.innerHTML = tabs('products') + `<div class="spread" style="margin-bottom:14px"><h1>Products</h1><a class="btn" href="#products/new">+ Add product</a></div>
      <div class="list">${products.length ? products.map(p => `<div class="prod ${p.active ? '' : 'off'}">
        ${thumb(p)}
        <div><strong>${esc(p.name)}${p.active ? '' : '<span class="badge hidden">Hidden</span>'}${p.featured ? '<span class="badge feat">Featured</span>' : ''}</strong>
        <small>${esc(p.subtitle)} · ${esc((CATEGORIES.find(c => c[0] === p.category) || [, p.category])[1])} · ${p.fit === 'player' ? 'Player fit' : 'Fan fit'} · ${money(p.price)} · ${(p.images || []).length} photo(s)</small></div>
        <div class="row"><button class="btn small ghost" data-toggle="${p.id}">${p.active ? 'Hide' : 'Show'}</button><a class="btn small" href="#products/${p.id}">Edit</a></div>
      </div>`).join('') : '<div class="panel muted">No products yet. Add your first one.</div>'}</div>`;
    app.querySelectorAll('[data-toggle]').forEach(b => b.onclick = async () => {
      const p = products.find(x => x.id === b.dataset.toggle);
      b.disabled = true;
      const { data, error } = await sb.from('products').update({ active: !p.active, updated_at: new Date().toISOString() }).eq('id', p.id).select().single();
      if (error) { toast(error.message); b.disabled = false; return; }
      Object.assign(p, data); toast(p.active ? 'Now visible in the store' : 'Hidden from the store'); productsView();
    });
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

  function productEditor(id) {
    const existing = id ? products.find(p => p.id === id) : null;
    if (id && !existing) { location.hash = '#products'; return; }
    const p = existing ? { ...existing, images: [...(existing.images || [])] } : {
      id: uuid(), name: '', subtitle: '', category: 'home', fit: 'fan', price: 65, description: '', images: [],
      sizes: ['S', 'M', 'L', 'XL', 'XXL'], color: '#1F4FA3', accent: '#FFFFFF', active: true, featured: false, sort: 0
    };
    const opt = (list, v) => list.map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('');
    app.innerHTML = tabs('products') + `<div class="spread" style="margin-bottom:14px"><h1>${existing ? 'Edit product' : 'New product'}</h1><a class="btn ghost" href="#products">← Back</a></div>
      <form id="pf" class="panel form">
        <div class="field full"><label for="f_name">Name</label><input id="f_name" required maxlength="80" value="${esc(p.name)}" placeholder="Westbridge Home"></div>
        <div class="field"><label for="f_subtitle">Subtitle</label><input id="f_subtitle" maxlength="60" value="${esc(p.subtitle)}" placeholder="Home 25/26"></div>
        <div class="field"><label for="f_price">Price (USD)</label><input id="f_price" type="number" min="0" step="0.01" required value="${Number(p.price)}"></div>
        <div class="field"><label for="f_category">Collection</label><select id="f_category">${opt(CATEGORIES, p.category)}</select></div>
        <div class="field"><label for="f_fit">Fit</label><select id="f_fit">${opt(FITS, p.fit)}</select></div>
        <div class="field full"><label for="f_description">Description</label><textarea id="f_description" maxlength="1500" placeholder="Fabric, fit, details">${esc(p.description)}</textarea></div>
        <div class="field"><label for="f_sizes">Sizes (comma separated)</label><input id="f_sizes" value="${esc((p.sizes || []).join(', '))}"></div>
        <div class="field"><label for="f_sort">Sort order (lower shows first)</label><input id="f_sort" type="number" step="1" value="${Number(p.sort) || 0}"></div>
        <div class="field full"><label>Photos <span class="hint">· first photo is the cover · up to 8</span></label>
          <div class="photos" id="photos"></div>
          <input id="f_files" type="file" accept="image/*" multiple hidden>
        </div>
        <div class="field"><label for="f_color">Placeholder colour <span class="hint">(used until photos are added)</span></label><input id="f_color" type="color" value="${esc(p.color)}"></div>
        <div class="field"><label for="f_accent">Placeholder trim</label><input id="f_accent" type="color" value="${esc(p.accent)}"></div>
        <label class="check"><input type="checkbox" id="f_active" ${p.active ? 'checked' : ''}> Visible in the store</label>
        <label class="check"><input type="checkbox" id="f_featured" ${p.featured ? 'checked' : ''}> Featured on the homepage</label>
        <p class="err full" id="perr"></p>
        <div class="row full" style="justify-content:space-between">
          ${existing ? '<button class="btn danger" type="button" id="del">Delete product</button>' : '<span></span>'}
          <button class="btn" type="submit" id="save">${existing ? 'Save changes' : 'Create product'}</button>
        </div>
      </form>`;

    const photosEl = document.getElementById('photos');
    const files = document.getElementById('f_files');
    let uploading = 0;
    function drawPhotos() {
      photosEl.innerHTML = p.images.map((src, i) => `<div class="photo ${i === 0 ? 'cover' : ''}"><img src="${esc(src)}" alt="Photo ${i + 1}">
        <div class="ctl"><button type="button" data-l="${i}" aria-label="Move left" ${i === 0 ? 'disabled' : ''}>←</button><button type="button" data-x="${i}" aria-label="Remove photo">✕</button><button type="button" data-r="${i}" aria-label="Move right" ${i === p.images.length - 1 ? 'disabled' : ''}>→</button></div></div>`).join('')
        + (p.images.length < 8 ? `<button type="button" class="upload" id="addPh">${uploading ? `Uploading ${uploading}…` : '+ Add photos'}</button>` : '');
      photosEl.querySelectorAll('[data-x]').forEach(b => b.onclick = () => { p.images.splice(+b.dataset.x, 1); drawPhotos(); });
      photosEl.querySelectorAll('[data-l]').forEach(b => b.onclick = () => { const i = +b.dataset.l; [p.images[i - 1], p.images[i]] = [p.images[i], p.images[i - 1]]; drawPhotos(); });
      photosEl.querySelectorAll('[data-r]').forEach(b => b.onclick = () => { const i = +b.dataset.r; [p.images[i + 1], p.images[i]] = [p.images[i], p.images[i + 1]]; drawPhotos(); });
      const add = document.getElementById('addPh'); if (add) add.onclick = () => files.click();
    }
    drawPhotos();
    files.onchange = async () => {
      const list = Array.from(files.files || []).slice(0, 8 - p.images.length); files.value = '';
      uploading = list.length; drawPhotos();
      for (const f of list) {
        try {
          const blob = await resizeImage(f);
          const path = `${p.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
          const { error } = await sb.storage.from('product-images').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
          if (error) throw error;
          p.images.push(sb.storage.from('product-images').getPublicUrl(path).data.publicUrl);
        } catch (e) { toast(e.message || 'Upload failed'); }
        uploading--; drawPhotos();
      }
    };

    document.getElementById('pf').onsubmit = async e => {
      e.preventDefault();
      const err = document.getElementById('perr'); err.textContent = '';
      if (uploading) { err.textContent = 'Wait for the photos to finish uploading.'; return; }
      const v = id => document.getElementById(id);
      const name = v('f_name').value.trim();
      const price = Number(v('f_price').value);
      const sizes = v('f_sizes').value.split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
      if (!name) { err.textContent = 'Give the product a name.'; return; }
      if (!Number.isFinite(price) || price < 0) { err.textContent = 'Enter a valid price.'; return; }
      if (!sizes.length) { err.textContent = 'Add at least one size.'; return; }
      const row = {
        name, subtitle: v('f_subtitle').value.trim(), price, category: v('f_category').value, fit: v('f_fit').value,
        description: v('f_description').value.trim(), sizes, sort: parseInt(v('f_sort').value, 10) || 0, images: p.images,
        color: v('f_color').value, accent: v('f_accent').value, active: v('f_active').checked, featured: v('f_featured').checked,
        updated_at: new Date().toISOString()
      };
      const btn = document.getElementById('save'); btn.disabled = true; btn.textContent = 'Saving…';
      let res;
      if (existing) res = await sb.from('products').update(row).eq('id', p.id).select().single();
      else {
        let slug = slugify(name);
        if (products.some(x => x.slug === slug)) slug += '-' + Math.random().toString(36).slice(2, 6);
        res = await sb.from('products').insert({ ...row, id: p.id, slug }).select().single();
      }
      if (res.error) { err.textContent = res.error.message; btn.disabled = false; btn.textContent = existing ? 'Save changes' : 'Create product'; return; }
      if (existing) Object.assign(existing, res.data); else products.unshift(res.data);
      products.sort((a, b) => a.sort - b.sort);
      toast(existing ? 'Saved. The store is updated.' : 'Product created and live in the store.');
      location.hash = '#products';
    };
    const del = document.getElementById('del');
    if (del) del.onclick = async () => {
      if (!confirm(`Delete “${p.name}”? Past orders keep their details. To take it down temporarily, use Hide instead.`)) return;
      const { error } = await sb.from('products').delete().eq('id', p.id);
      if (error) { toast(error.message); return; }
      products = products.filter(x => x.id !== p.id);
      toast('Product deleted'); location.hash = '#products';
    };
  }

  function ordersView() {
    const filters = [['open', 'To do'], ['awaiting_payment', 'Awaiting payment'], ['paid', 'Paid'], ['shipped', 'Shipped'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['all', 'All']];
    const list = orders.filter(o => orderFilter === 'all' ? true : orderFilter === 'open' ? (o.status === 'awaiting_payment' || o.status === 'paid') : o.status === orderFilter);
    app.innerHTML = tabs('orders') + `<div class="spread" style="margin-bottom:14px"><h1>Orders</h1><button class="btn ghost small" id="refresh">Refresh</button></div>
      <div class="filters">${filters.map(([k, l]) => `<button class="tab ${orderFilter === k ? 'on' : ''}" data-f="${k}">${l}</button>`).join('')}</div>
      <div class="list">${list.length ? list.map(orderCard).join('') : '<div class="panel muted">No orders here.</div>'}</div>`;
    app.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { orderFilter = b.dataset.f; ordersView(); });
    document.getElementById('refresh').onclick = async () => { await loadAll(); ordersView(); toast('Orders refreshed'); };
    app.querySelectorAll('[data-save]').forEach(b => b.onclick = () => saveOrder(b.dataset.save));
  }
  function orderCard(o) {
    const a = o.address || {};
    return `<div class="order">
      <div class="order-head"><div><strong>${esc(o.ref)}</strong> · ${money(o.total)} <span class="st ${esc(o.status)}">${esc(statusLabel(o.status))}</span></div>
      <span class="hint">${new Date(o.created_at).toLocaleString()}</span></div>
      <div class="hint" style="margin-top:6px">${esc(o.customer_name)} · <a href="mailto:${esc(o.email)}">${esc(o.email)}</a>${o.phone ? ' · ' + esc(o.phone) : ''}</div>
      <div class="hint">Ship to: ${esc([a.street, a.city, a.region, a.postal, a.country].filter(Boolean).join(', '))}</div>
      <ul>${(o.items || []).map(i => `<li>${esc(i.name)} — size ${esc(i.size)} × ${i.qty}${i.patch ? ' · ' + esc(i.patch) + ' patch' : ''}${i.personalization ? ' · print “' + esc(i.personalization) + '”' : ''} · ${money(i.unit_price * i.qty)}</li>`).join('')}</ul>
      ${o.note ? `<div class="hint">Customer note: ${esc(o.note)}</div>` : ''}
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
    app.innerHTML = tabs('settings') + `<h1 style="margin-bottom:14px">Settings</h1>
      <form id="sf" class="panel form">
        <div class="field"><label for="s_paypal">PayPal.Me username</label><input id="s_paypal" required value="${esc(s.paypal_handle)}"></div>
        <div class="field"><label for="s_contact">Contact email (shown to customers)</label><input id="s_contact" type="email" value="${esc(s.contact_email)}"></div>
        <div class="field full"><label for="s_instr">Payment instructions (shown after checkout)</label><textarea id="s_instr" required>${esc(s.payment_instructions)}</textarea></div>
        <div class="field"><label for="s_patches">Patch options (comma separated)</label><input id="s_patches" value="${esc((s.patch_options || []).join(', '))}"></div>
        <div class="field"><label for="s_patch_price">Patch price (USD)</label><input id="s_patch_price" type="number" min="0" step="0.01" value="${Number(s.patch_price)}"></div>
        <div class="field"><label for="s_pers_price">Name + number price (USD)</label><input id="s_pers_price" type="number" min="0" step="0.01" value="${Number(s.personalization_price)}"></div>
        <div class="field"><label for="s_delivery">Delivery estimate</label><input id="s_delivery" value="${esc(s.delivery_estimate)}"></div>
        <div class="field"><label for="s_returns">Return window (days)</label><input id="s_returns" type="number" min="0" step="1" value="${Number(s.return_days)}"></div>
        <p class="err full" id="serr"></p>
        <div class="full"><button class="btn" type="submit">Save settings</button></div>
      </form>`;
    document.getElementById('sf').onsubmit = async e => {
      e.preventDefault();
      const v = id => document.getElementById(id).value;
      const row = {
        paypal_handle: v('s_paypal').trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?paypal\.me\//i, '').replace(/\/.*$/, ''),
        contact_email: v('s_contact').trim(), payment_instructions: v('s_instr').trim(),
        patch_options: [...new Set(v('s_patches').split(',').map(x => x.trim()).filter(Boolean))].slice(0, 10),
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

  init();
})();
