// Jersey Kingdom storefront.
(function () {
  const { sb, esc, money, productVisual, toast, CATEGORIES, SUPPORT_EMAIL, versionInfo, soldVersions, priceLabel } = window.JK;
  const CART_KEY = 'jk_cart_v2';

  let products = [];
  let settings = null;
  let reviews = [];
  let loaded = false;
  let loadError = null;

  // ---------- data ----------
  async function load() {
    try {
      const [p, s] = await Promise.all([
        sb.from('products').select('*').eq('active', true).order('sort', { ascending: true }).order('created_at', { ascending: false }),
        sb.from('settings').select('*').eq('id', 1).single()
      ]);
      if (p.error) throw p.error;
      if (s.error) throw s.error;
      products = p.data || [];
      settings = s.data;
      // Reviews are a bonus: if they fail to load, the shop still works.
      const rv = await sb.from('reviews').select('id,product_id,author_name,location,rating,title,body,images,size,verified,review_date').eq('published', true).order('review_date', { ascending: false }).limit(2000);
      reviews = rv.error ? [] : (rv.data || []);
    } catch (e) {
      loadError = e;
      console.error(e);
    }
    loaded = true;
  }
  const bySlug = slug => products.find(p => p.slug === slug);
  const byId = id => products.find(p => p.id === id);

  // ---------- cart (kept in this browser; prices are recalculated by the server) ----------
  function getCart() { try { return JSON.parse(localStorage.getItem(CART_KEY)) || []; } catch (_) { return []; } }
  function setCart(c) { try { localStorage.setItem(CART_KEY, JSON.stringify(c)); } catch (_) {} renderHeader(); }
  // The version a cart line is for. Older lines have none: use the first version the product sells.
  function lineVersion(p, line) {
    const sold = soldVersions(p);
    return sold.find(v => v.key === line.version) || (line.version ? null : sold[0]) || null;
  }
  function unitPrice(line) {
    const p = byId(line.product_id); if (!p || !settings) return 0;
    const v = lineVersion(p, line);
    return (v ? v.price : Number(p.price)) + (line.patch ? Number(settings.patch_price) : 0) + (line.personalization ? Number(settings.personalization_price) : 0);
  }
  function cartLines() { return getCart().filter(l => byId(l.product_id)); }
  function cartCount() { return cartLines().reduce((n, l) => n + l.qty, 0); }
  function cartTotal() { return cartLines().reduce((n, l) => n + unitPrice(l) * l.qty, 0); }

  // ---------- routing ----------
  function route() {
    const h = location.hash.replace(/^#\/?/, '');
    const [path, query] = h.split('?');
    const parts = path.split('/').filter(Boolean);
    const params = new URLSearchParams(query || '');
    return { parts, params };
  }
  const link = (hash) => `/#/${hash}`;

  // ---------- chrome ----------
  const ICONS = {
    cart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l-1 13H6L5 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>',
    search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
    box: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7l9-4 9 4-9 4-9-4Z"/><path d="M3 7v10l9 4 9-4V7"/><path d="M12 11v10"/></svg>'
  };
  function logoHTML() {
    return `<a class="logo" href="${link('')}">jersey<b>kingdom</b></a>`;
  }
  function renderHeader() {
    const n = cartCount();
    document.getElementById('header').innerHTML = `<div class="hdr"><div class="wrap">
      ${logoHTML()}
      <div class="hdr-actions">
        <form class="search" role="search" onsubmit="event.preventDefault();location.hash='#/shop?q='+encodeURIComponent(this.q.value)">
          <label class="sr" for="q">Search shirts</label><input id="q" name="q" type="search" placeholder="Search">
        </form>
        <a class="icon-btn" href="${link('track')}" aria-label="Track an order">${ICONS.box}</a>
        <a class="icon-btn" href="${link('cart')}" aria-label="Cart, ${n} items">${ICONS.cart}<span class="count" data-n="${n}">${n}</span></a>
      </div></div></div>`;
  }
  function renderFooter() {
    const s = settings || {};
    const big = 'jersey<b>kingdom</b>';
    document.getElementById('footer').innerHTML = `<div class="ftr"><div class="wrap ftr-grid">
      <div><div class="big">${big}</div><p class="hint" style="margin-top:10px">Questions? <a href="mailto:${esc(SUPPORT_EMAIL)}">${esc(SUPPORT_EMAIL)}</a></p></div>
      <nav aria-label="Help">
        <a href="${link('info/shipping')}">Shipping</a><a href="${link('info/returns')}">Returns</a>
        <a href="${link('info/sizes')}">Size guide</a><a href="${link('track')}">Track order</a>
        <a href="${link('info/contact')}">Contact</a><a href="${link('info/privacy')}">Privacy</a>
      </nav>
      <div><p class="hint">© ${new Date().getFullYear()} Jersey Kingdom</p></div>
    </div></div>`;
  }

  // ---------- pieces ----------
  function tagFor(p) {
    if (p.category === 'retro') return `<span class="tag dark">Retro</span>`;
    if (p.featured) return `<span class="tag">New</span>`;
    return '';
  }
  function card(p) {
    const meta = `${esc(p.subtitle || '')}${soldVersions(p).length > 1 ? ' · Fan & player' : ''}`;
    return `<a class="card" href="${link('p/' + encodeURIComponent(p.slug))}">
      <div class="card-img">${tagFor(p)}${productVisual(p, 150)}</div>
      <div class="card-body">
        <div class="card-meta">${meta}</div>
        <div class="card-row"><span class="nm">${esc(p.name)}</span><span>${priceLabel(p)}</span></div>
        ${reviewsOf(p.id).length ? `<div class="card-rating"><span class="stars" aria-hidden="true">★</span> ${avgOf(reviewsOf(p.id)).toFixed(1)} <span>(${reviewsOf(p.id).length})</span></div>` : ''}
      </div></a>`;
  }
  function pills(active, q) {
    const items = [['', 'Everything']].concat(CATEGORIES.filter(([k]) => products.some(p => p.category === k)));
    return `<nav class="pills" aria-label="Collections">${items.map(([k, label]) =>
      `<a class="pill ${active === k ? 'on' : ''}" href="${link('shop' + (k ? '?c=' + k : ''))}">${esc(label)}</a>`).join('')}</nav>`;
  }
  function grid(list) {
    if (!list.length) return `<div class="empty"><strong>No shirts here yet.</strong><br>Try another collection.</div>`;
    return `<div class="grid">${list.map(card).join('')}</div>`;
  }
  function trust() {
    const s = settings || {};
    const rd = s.return_days ? `${s.return_days} days` : '—';
    return `<section class="trust"><div><b>Free shipping</b><span>Every order</span></div><div><b>Arrives in</b><span>${esc(s.delivery_estimate || '')}, tracked</span></div><div><b>Returns</b><span>${esc(rd)}, unworn</span></div></section>`;
  }
  function promo() {
    const s = settings || {};
    const extras = `Name and number +${money(s.personalization_price)}. Patch +${money(s.patch_price)}. Printed to order, so custom shirts are final sale.`;
    return `<section class="promo"><h3>Put your name on it.</h3><p style="margin:0;font-size:15px;line-height:1.45">${extras}</p><a class="btn" href="${link('shop')}">Customise a shirt</a></section>`;
  }
  function hero() {
    return `<section class="hero"><div class="wrap"><div class="hero-top">New season, new shirts</div>
      <h1>Kits for the real ones</h1>
      <p>Home, away and retro shirts from clubs with real terraces. Custom number + name</p>
      <div class="hero-actions"><a class="btn" href="${link('shop')}">Shop shirts</a><a class="btn alt" href="${link('shop?c=retro')}">Retro room</a></div></div></section>`;
  }

  // ---------- pages ----------
  function homePage() {
    const featured = products.filter(p => p.featured);
    const list = (featured.length ? featured : products).slice(0, 8);
    const title = 'On the terrace';
    const body = `<div class="wrap">
      <section class="section">
        ${title ? `<div class="section-head"><h2>${title}</h2><a href="${link('shop')}">See all</a></div>` : ''}
        <div style="margin-bottom:18px">${pills('')}</div>
        ${grid(list)}
      </section>
      ${promo()}
      ${trust()}
    </div>`;
    return hero() + `<div class="shop-sheet">${body}</div>`;
  }
  function shopPage(params) {
    const c = params.get('c') || '';
    const q = (params.get('q') || '').trim().toLowerCase();
    let list = products.filter(p => !c || p.category === c);
    if (q) list = list.filter(p => [p.name, p.subtitle, p.category, p.description].join(' ').toLowerCase().includes(q));
    const label = q ? `Results for “${esc(params.get('q'))}”` : (CATEGORIES.find(([k]) => k === c) || [, 'All shirts'])[1];
    return `<div class="wrap"><div class="page-title"><h1>${label}</h1></div>
      <section class="section" style="padding-top:16px"><div style="margin-bottom:18px">${pills(c)}</div>${grid(list)}</section></div>`;
  }

  let pdpState = {};
  // ---------- reviews ----------
  const starText = n => '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
  const reviewsOf = pid => reviews.filter(r => r.product_id === pid);
  const avgOf = list => list.length ? list.reduce((n, r) => n + r.rating, 0) / list.length : 0;
  function fmtDate(d) {
    const dt = new Date((d || '') + 'T12:00:00');
    return isNaN(dt) ? '' : dt.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }
  function ratingLine(pid) {
    const list = reviewsOf(pid); if (!list.length) return '';
    const avg = avgOf(list);
    return `<button type="button" class="rating-line" id="toReviews"><span class="stars" aria-hidden="true">${starText(Math.round(avg))}</span> ${avg.toFixed(1)} · ${list.length} review${list.length === 1 ? '' : 's'}</button>`;
  }
  function reviewsSection(pid) {
    const list = reviewsOf(pid); if (!list.length) return '';
    const avg = avgOf(list);
    const dist = [5, 4, 3, 2, 1].map(n => [n, list.filter(r => r.rating === n).length]);
    return `<section class="reviews" id="reviews" aria-labelledby="revH">
      <div class="rev-summary">
        <h2 id="revH">Reviews</h2>
        <div class="rev-avg"><b>${avg.toFixed(1)}</b><div><span class="stars big" aria-label="${avg.toFixed(1)} out of 5">${starText(Math.round(avg))}</span><span class="hint">${list.length} review${list.length === 1 ? '' : 's'}</span></div></div>
        <div class="rev-dist">${dist.map(([n, c]) => `<div><span>${n}★</span><i><em style="width:${Math.round(c / list.length * 100)}%"></em></i><span>${c}</span></div>`).join('')}</div>
      </div>
      <div class="rev-list">${list.map(r => `<article class="rev">
        <div class="rev-head"><span class="stars" aria-label="${r.rating} out of 5 stars">${starText(r.rating)}</span><span class="hint">${esc(fmtDate(r.review_date))}</span></div>
        ${r.title ? `<h3>${esc(r.title)}</h3>` : ''}
        ${r.body ? `<p>${esc(r.body)}</p>` : ''}
        ${(r.images || []).length ? `<div class="rev-pics">${r.images.map((src, i) => `<button type="button" class="rev-pic" data-zoom="${esc(src)}" aria-label="Open photo ${i + 1} from ${esc(r.author_name)}"><img src="${esc(src)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}
        <div class="rev-who"><b>${esc(r.author_name)}</b>${r.location ? ` · ${esc(r.location)}` : ''}${r.verified ? ' <span class="verified">✓ Verified buyer</span>' : ''}${r.size ? `<span class="hint"> · Size ${esc(r.size)}</span>` : ''}</div>
      </article>`).join('')}</div>
    </section>`;
  }
  function bindReviews() {
    const to = document.getElementById('toReviews');
    if (to) to.onclick = () => document.getElementById('reviews')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    document.querySelectorAll('[data-zoom]').forEach(b => b.onclick = () => {
      const d = document.createElement('dialog'); d.className = 'zoom';
      d.innerHTML = `<img src="${esc(b.dataset.zoom)}" alt="Customer photo"><button type="button" aria-label="Close">✕</button>`;
      document.body.appendChild(d);
      d.addEventListener('close', () => d.remove());
      d.onclick = () => d.close();
      d.showModal();
    });
  }
  function productPage(slug) {
    const p = bySlug(slug);
    if (!p) return notFound();
    const s = settings;
    const versions = soldVersions(p);
    const firstInStock = versions.find(v => v.status === 'in_stock');
    pdpState = { id: p.id, size: '', qty: 1, img: 0, version: firstInStock ? firstInStock.key : '' };
    const imgs = p.images || [];
    document.title = `${p.name} · Jersey Kingdom`;
    return `<div class="wrap"><div class="pdp">
      <div>
        <div class="gallery-main" id="gMain">${imgs.length ? `<div class="g-track" id="gTrack" tabindex="0" aria-label="Product photos, use arrow keys or swipe">${imgs.map((src, i) => `<div class="g-slide"><img src="${esc(src)}" alt="${esc(p.name)}${imgs.length > 1 ? ` photo ${i + 1} of ${imgs.length}` : ''}" draggable="false" ${i ? 'loading="lazy"' : ''}></div>`).join('')}</div>
          ${imgs.length > 1 ? `<button class="g-nav prev" type="button" data-step="-1" aria-label="Previous photo">‹</button><button class="g-nav next" type="button" data-step="1" aria-label="Next photo">›</button>
          <div class="g-dots" aria-hidden="true">${imgs.map((_, i) => `<span class="${i === 0 ? 'on' : ''}"></span>`).join('')}</div>` : ''}` : productVisual(p, 300)}</div>
        ${imgs.length > 1 ? `<div class="thumbs">${imgs.map((src, i) => `<button class="thumb ${i === 0 ? 'on' : ''}" data-img="${i}" aria-label="Photo ${i + 1}"><img src="${esc(src)}" alt=""></button>`).join('')}</div>` : ''}
      </div>
      <div>
        <div class="card-meta" style="opacity:.7">${esc(p.subtitle)}</div>
        <h1>${esc(p.name)}</h1>
        ${ratingLine(p.id)}
        <div class="price-big" id="pdpPrice">${firstInStock ? money(firstInStock.price) : priceLabel(p)}</div>
        ${p.description ? `<p class="hint" style="font-size:15px;opacity:.85">${esc(p.description)}</p>` : ''}
        <div class="opt-label"><span>Version</span></div>
        <div class="versions" role="radiogroup" aria-label="Version">${versions.map(v => `<button type="button" class="version ${v.key === pdpState.version ? 'on' : ''}" data-version="${v.key}" role="radio" aria-checked="${v.key === pdpState.version}" ${v.status === 'out_of_stock' ? 'disabled' : ''}>
          <span class="v-top"><b>${esc(v.label)}</b><span>${v.status === 'out_of_stock' ? 'Out of stock' : money(v.price)}</span></span>
          <small>${esc(v.note)}</small></button>`).join('')}</div>
        <div class="opt-label"><span>Size</span><a href="${link('info/sizes')}" style="font-weight:600">Size guide</a></div>
        <div class="sizes" role="group" aria-label="Size">${(p.sizes || []).map(sz => `<button class="size" data-size="${esc(sz)}">${esc(sz)}</button>`).join('')}</div>
        ${(s.patch_options || []).length ? `<div class="opt-label"><span id="patchLbl">Patch</span><span class="hint">+${money(s.patch_price)}</span></div>
        <div class="patch-pick" id="patchPick" data-state="none" role="group" aria-labelledby="patchLbl">
          <button type="button" class="pp-x" aria-label="No patch" tabindex="-1">✕</button>
          <button type="button" class="pp-none" aria-expanded="false"><span>No patch</span><small>Tap to add one</small></button>
          ${s.patch_options.map(o => `<button type="button" class="pp-opt" data-v="${esc(o)}" tabindex="-1" aria-pressed="false"><span>${esc(o)}</span><i aria-hidden="true">✓</i></button>`).join('')}
        </div>
        <input type="hidden" id="patch" value="">` : ''}
        <div class="opt-label"><label for="perso">Name and number</label><span class="hint">+${money(s.personalization_price)}</span></div>
        <div class="field"><input id="perso" maxlength="24" placeholder="e.g. SMITH 9 (leave empty for none)"></div>
        <p class="err pdp-err" id="pdpErr" role="alert"></p>
        <div class="buy-row">
          <div class="qty" role="group" aria-label="Quantity"><button data-qty="-1" aria-label="Less">−</button><span id="qtyV" aria-live="polite">1</span><button data-qty="1" aria-label="More">+</button></div>
          <button class="btn green" id="addBtn" ${firstInStock ? '' : 'disabled'}>${firstInStock ? `Add to cart · ${money(firstInStock.price)}` : 'Out of stock'}</button>
        </div>
        <div class="perks">
          <div><b>Shipping</b><span>Free · arrives in ${esc(s.delivery_estimate)}</span></div>
          <div><b>Returns</b><span>${s.return_days} days on unworn, non-custom shirts</span></div>
        </div>
      </div></div>${reviewsSection(p.id)}</div>`;
  }
  // Photo gallery: native swipe on touch, click-and-drag with a mouse, arrows, dots, thumbnails and arrow keys.
  function bindGallery(count) {
    const track = document.getElementById('gTrack');
    if (!track || count < 2) return;
    const main = document.getElementById('gMain');
    let current = 0, target = null, settle;
    const width = () => track.clientWidth || 1;
    // Smooth-scroll to a photo, then make sure we land on it even if the animation is cut short.
    const go = i => {
      target = current = Math.max(0, Math.min(count - 1, i));
      mark(current);
      track.scrollTo({ left: target * width(), behavior: 'smooth' });
      clearTimeout(settle);
      settle = setTimeout(() => {
        if (Math.abs(track.scrollLeft - target * width()) > 0.5) track.scrollLeft = target * width();
        target = null;
      }, 650);
    };
    const mark = i => {
      main.querySelectorAll('.g-dots span').forEach((d, k) => d.classList.toggle('on', k === i));
      document.querySelectorAll('.thumb').forEach((t, k) => t.classList.toggle('on', k === i));
      main.querySelector('.prev').disabled = i === 0;
      main.querySelector('.next').disabled = i === count - 1;
    };
    track.addEventListener('scroll', () => {
      if (target !== null) return; // mid-animation: keep the photo we're heading to
      current = Math.round(track.scrollLeft / width());
      mark(current);
    }, { passive: true });
    // Keep the current photo aligned when the screen rotates or the window resizes.
    if (window.ResizeObserver) new ResizeObserver(() => { track.scrollLeft = current * width(); }).observe(track);
    main.querySelectorAll('.g-nav').forEach(b => b.onclick = () => go(current + +b.dataset.step));
    document.querySelectorAll('.thumb').forEach(b => b.onclick = () => go(+b.dataset.img));
    track.onkeydown = e => {
      if (e.key === 'ArrowRight') { e.preventDefault(); go(current + 1); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(current - 1); }
    };
    // Mouse drag. Touch already scrolls natively with snap points.
    let drag = null;
    track.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      drag = { x: e.clientX, left: track.scrollLeft, moved: false };
      track.setPointerCapture(e.pointerId); track.classList.add('dragging');
    });
    track.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (Math.abs(dx) > 3) drag.moved = true;
      track.scrollLeft = drag.left - dx;
    });
    const end = e => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      track.classList.remove('dragging');
      const start = Math.round(drag.left / width());
      drag = null;
      go(Math.abs(dx) > width() * 0.15 ? start + (dx < 0 ? 1 : -1) : start);
    };
    track.addEventListener('pointerup', end);
    track.addEventListener('pointercancel', end);
    mark(0);
  }
  // Patch picker: "No patch" bar → opens into ✕ + one button per patch → the picked one grows to fill the bar.
  function bindPatchPick(onChange) {
    const box = document.getElementById('patchPick'); if (!box) return;
    const input = document.getElementById('patch');
    const set = (state, value) => {
      box.dataset.state = state;
      input.value = value || '';
      box.querySelector('.pp-none').setAttribute('aria-expanded', state === 'open');
      box.querySelectorAll('.pp-opt').forEach(b => {
        const on = state === 'picked' && b.dataset.v === value;
        b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
        b.tabIndex = state === 'none' ? -1 : 0;
      });
      box.querySelector('.pp-x').tabIndex = state === 'none' ? -1 : 0;
      box.querySelector('.pp-none').tabIndex = state === 'none' ? 0 : -1;
      onChange();
    };
    box.querySelector('.pp-none').onclick = () => { set('open', ''); box.querySelector('.pp-opt').focus({ preventScroll: true }); };
    box.querySelector('.pp-x').onclick = () => { set('none', ''); box.querySelector('.pp-none').focus({ preventScroll: true }); };
    box.querySelectorAll('.pp-opt').forEach(b => b.onclick = () => {
      // Tapping the chosen patch again opens the choices so you can switch.
      if (box.dataset.state === 'picked' && b.classList.contains('on')) set('open', '');
      else set('picked', b.dataset.v);
    });
  }
  // Little bits of motion that confirm a tap landed.
  function replay(el, cls) { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
  function celebrateAdd() {
    const btn = document.getElementById('addBtn');
    if (btn) {
      const label = btn.textContent;
      btn.classList.add('added'); btn.textContent = 'Added ✓';
      clearTimeout(btn._t); btn._t = setTimeout(() => { btn.classList.remove('added'); btn.textContent = label; }, 1300);
    }
    replay(document.querySelector('.hdr .count'), 'bump');
  }
  document.addEventListener('click', e => {
    const el = e.target.closest('.size, .version, .pill, .pp-opt, .thumb, .qty button');
    if (el && !el.disabled) replay(el, 'pop');
  });
  function bindProduct() {
    const p = byId(pdpState.id); if (!p) return;
    const imgs = p.images || [];
    const priceNow = () => {
      const patch = document.getElementById('patch')?.value || '';
      const perso = (document.getElementById('perso')?.value || '').trim();
      return unitPrice({ product_id: p.id, version: pdpState.version, patch, personalization: perso }) * pdpState.qty;
    };
    const refresh = () => {
      if (!pdpState.version) return;
      const v = soldVersions(p).find(x => x.key === pdpState.version);
      document.getElementById('pdpPrice').textContent = money(v.price);
      document.getElementById('addBtn').textContent = `Add to cart · ${money(priceNow())}`;
      document.getElementById('qtyV').textContent = pdpState.qty;
    };
    document.querySelectorAll('[data-version]').forEach(b => b.onclick = () => {
      pdpState.version = b.dataset.version;
      document.querySelectorAll('[data-version]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
      refresh();
    });
    bindGallery(imgs.length);
    bindReviews();
    document.querySelectorAll('.size').forEach(b => b.onclick = () => {
      pdpState.size = b.dataset.size;
      document.querySelectorAll('.size').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
      document.getElementById('pdpErr').textContent = '';
    });
    document.querySelectorAll('[data-qty]').forEach(b => b.onclick = () => { pdpState.qty = Math.max(1, Math.min(20, pdpState.qty + +b.dataset.qty)); refresh(); });
    ['patch', 'perso'].forEach(id => { const el = document.getElementById(id); if (el) el.oninput = refresh; });
    bindPatchPick(refresh);
    document.getElementById('addBtn').onclick = () => {
      if (!pdpState.version) { document.getElementById('pdpErr').textContent = 'This shirt is out of stock.'; return; }
      if (!pdpState.size) { document.getElementById('pdpErr').textContent = 'Choose a size first.'; return; }
      const patch = document.getElementById('patch')?.value || '';
      const perso = (document.getElementById('perso')?.value || '').trim().toUpperCase();
      const cart = getCart();
      const same = cart.find(l => l.product_id === p.id && (l.version || '') === pdpState.version && l.size === pdpState.size && (l.patch || '') === patch && (l.personalization || '') === perso);
      if (same) same.qty = Math.min(20, same.qty + pdpState.qty);
      else cart.push({ key: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), product_id: p.id, version: pdpState.version, size: pdpState.size, qty: pdpState.qty, patch, personalization: perso });
      setCart(cart);
      celebrateAdd();
      toast('Added to your cart');
    };
  }

  function linesHTML(editable) {
    return cartLines().map(l => {
      const p = byId(l.product_id);
      const extras = [l.patch ? `${esc(l.patch)} patch` : '', l.personalization ? `“${esc(l.personalization)}”` : ''].filter(Boolean).join(' · ');
      return `<div class="cart-line">
        <a class="cart-thumb" href="${link('p/' + encodeURIComponent(p.slug))}">${productVisual(p, 70)}</a>
        <div><h3>${esc(p.name)}</h3><p>${lineVersion(p, l) ? esc(lineVersion(p, l).label) + ' · ' : ''}Size ${esc(l.size)} · Qty ${l.qty}${lineVersion(p, l)?.status === 'out_of_stock' ? ' · <b class="oos">Out of stock</b>' : ''}${extras ? '<br>' + extras : ''}</p>
        ${editable ? `<div style="display:flex;gap:14px;align-items:center;margin-top:6px"><div class="qty" style="transform:scale(.85);transform-origin:left"><button data-k="${l.key}" data-d="-1" aria-label="Less">−</button><span>${l.qty}</span><button data-k="${l.key}" data-d="1" aria-label="More">+</button></div><button class="link-btn" data-rm="${l.key}">Remove</button></div>` : ''}</div>
        <b>${money(unitPrice(l) * l.qty)}</b></div>`;
    }).join('');
  }
  function cartPage() {
    const lines = cartLines();
    if (!lines.length) return `<div class="wrap"><div class="page-title"><h1>Your cart</h1></div><div class="section"><div class="empty"><strong>Your cart is empty.</strong><br><br><a class="btn green" href="${link('shop')}">Shop shirts</a></div></div></div>`;
    return `<div class="wrap" style="max-width:760px"><div class="page-title"><h1>Your cart</h1></div>
      <div id="lines">${linesHTML(true)}</div>
      <div class="summary"><div><span>Subtotal</span><b>${money(cartTotal())}</b></div><div><span>Shipping</span><b>Free</b></div><div class="total"><span>Total (USD)</span><span>${money(cartTotal())}</span></div></div>
      <a class="btn block green" href="${link('checkout')}">Checkout</a>
      <p class="hint" style="text-align:center;margin:14px 0 40px">Arrives in ${esc(settings.delivery_estimate)}. Pay with PayPal after placing your order.</p></div>`;
  }
  function bindCart() {
    document.querySelectorAll('[data-d]').forEach(b => b.onclick = () => {
      const c = getCart(); const l = c.find(x => x.key === b.dataset.k); if (!l) return;
      l.qty = Math.max(1, Math.min(20, l.qty + +b.dataset.d)); setCart(c); render();
    });
    document.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { setCart(getCart().filter(x => x.key !== b.dataset.rm)); render(); });
  }

  function checkoutPage() {
    if (!cartLines().length) return cartPage();
    // Floating-label field: the label sits inside the box and shrinks up when you type.
    const f = (id, label, attrs = '', cls = '') => `<div class="fl ${cls}"><input id="${id}" name="${id}" placeholder=" " ${attrs}><label for="${id}">${label}</label><small class="fl-err" id="${id}Err"></small></div>`;
    const lines = cartLines();
    const count = lines.reduce((n, l) => n + l.qty, 0);
    const total = money(cartTotal());
    const summary = `${linesHTML(false)}
        <div class="summary"><div><span>Subtotal</span><b>${total}</b></div><div><span>Shipping</span><b class="free">Free</b></div><div class="total"><span>Total (USD)</span><span>${total}</span></div></div>`;
    return `<div class="wrap co-wrap">
      <ol class="steps" aria-label="Checkout progress"><li class="done"><a href="${link('cart')}">Cart</a></li><li class="on" aria-current="step">Pay</li><li>Done</li></ol>
      <div class="page-title"><h1>Checkout</h1></div>
      <div class="co">
      <aside class="co-sum">
        <details class="co-sum-box" id="coSum">
          <summary><span>Your order <em>${count} ${count === 1 ? 'item' : 'items'}</em></span><b>${total}</b><i class="chev" aria-hidden="true"></i></summary>
          <div class="co-sum-body">${summary}<p class="hint">Arrives in ${esc(settings.delivery_estimate)} after payment.</p></div>
        </details>
      </aside>
      <form id="coForm" novalidate>
        <div id="coDetails" hidden>
        <section class="co-card"><h2><span class="num">1</span>Contact</h2>
          <div class="co-grid">
            ${f('name', 'Full name', 'required autocomplete="name"', 'full')}
            ${f('email', 'Email', 'type="email" required autocomplete="email" inputmode="email"', 'full')}
            ${f('phone', 'Phone (optional)', 'type="tel" autocomplete="tel" inputmode="tel"', 'full')}
          </div>
          <p class="co-note">So we can reach you about your order.</p>
        </section>
        <section class="co-card"><h2><span class="num">2</span>Shipping address</h2>
          <div class="co-grid">
            ${f('street', 'Street address', 'required autocomplete="street-address"', 'full')}
            ${f('city', 'City', 'required autocomplete="address-level2"')}
            ${f('region', 'State / Prov.', 'autocomplete="address-level1"')}
            ${f('postal', 'Postal / ZIP', 'required autocomplete="postal-code" autocapitalize="characters"')}
            ${f('country', 'Country', 'required autocomplete="country-name"')}
          </div>
        </section>
        </div>
        <section class="co-card co-pay"><h2 id="payTitle">Pay ${total}</h2>
          <p class="pay-lead" id="payLead">Nothing to fill in here: your name, email and shipping address are entered in PayPal.</p>
          <div id="payBox" class="pay-box"><div class="pay-loading"><span></span><span></span></div></div>
          <div id="payFallback" hidden><div class="pay-how"><span class="pp">PayPal</span><p>Place your order, then we show the exact amount and a PayPal link. We ship once payment arrives.</p></div></div>
          <details class="co-more"><summary>Add an order note</summary><div class="fl full"><textarea id="note" name="note" placeholder=" " rows="3" maxlength="1000"></textarea><label for="note">Note for us (optional)</label></div></details>
        </section>
        <p class="err" id="coErr" role="alert"></p>
        <button class="btn block green co-btn" id="coBtn" type="submit" hidden><span>Place order</span><b>${total}</b></button>
        <p class="hint co-trust">Free shipping · Arrives in ${esc(settings.delivery_estimate)} · Questions? ${esc(SUPPORT_EMAIL)}</p>
      </form>
      </div></div>`;
  }
  function bindCheckout() {
    const form = document.getElementById('coForm'); if (!form) return;
    // Order summary starts open on wide screens, folded on phones so the form comes first.
    const sum = document.getElementById('coSum');
    if (sum && window.matchMedia('(min-width:900px)').matches) sum.open = true;
    const required = ['name', 'email', 'street', 'city', 'postal', 'country'];
    const problem = (k, v) => {
      if (required.includes(k) && !String(v || '').trim()) return 'Required';
      if (k === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return 'Enter a valid email';
      return '';
    };
    const mark = (k, msg) => {
      const el = form.elements[k]; if (!el) return;
      el.closest('.fl').classList.toggle('bad', !!msg);
      el.setAttribute('aria-invalid', msg ? 'true' : 'false');
      document.getElementById(k + 'Err').textContent = msg;
    };
    // Check a field when you leave it, and clear its error as soon as you fix it.
    [...required].forEach(k => {
      const el = form.elements[k];
      el.addEventListener('blur', () => { if (el.value) mark(k, problem(k, el.value)); });
      el.addEventListener('input', () => { if (el.closest('.fl').classList.contains('bad')) mark(k, problem(k, el.value)); });
    });
    const err = document.getElementById('coErr');
    const values = () => Object.fromEntries(new FormData(form).entries());
    const validate = () => {
      const v = values();
      const bad = required.filter(k => { const m = problem(k, v[k]); mark(k, m); return m; });
      if (!bad.length) { err.textContent = ''; return true; }
      err.textContent = bad.length === 1 ? 'One field needs a look.' : `${bad.length} fields need a look.`;
      form.elements[bad[0]].focus();
      form.elements[bad[0]].closest('.co-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return false;
    };
    const cartPayload = () => cartLines().map(l => ({ product_id: l.product_id, version: lineVersion(byId(l.product_id), l)?.key || l.version || null, size: l.size, qty: l.qty, patch: l.patch || null, personalization: l.personalization || null }));
    const toOrder = (ref, email) => { location.hash = `#/order/${encodeURIComponent(ref)}?e=${encodeURIComponent(email)}`; };

    let mode = 'loading';
    paypalConfig().then(cfg => {
      if (!document.body.contains(form)) return; // left the page meanwhile
      if (!cfg) { // PayPal checkout not set up: fill in details here, then pay by PayPal link
        mode = 'link';
        document.getElementById('coDetails').hidden = false;
        document.getElementById('payBox').hidden = true;
        document.getElementById('payLead').hidden = true;
        document.getElementById('payTitle').innerHTML = '<span class="num">3</span>Payment';
        document.getElementById('payFallback').hidden = false;
        document.getElementById('coBtn').hidden = false;
        return;
      }
      // PayPal checkout: no form. The order is created when a button is pressed; PayPal collects the details.
      mode = 'paypal';
      mountPayPal(document.getElementById('payBox'), cfg, {
        createPayment: async () => (await payCall({ action: 'start', cart: cartPayload(), note: form.note.value })).id,
        onPaid: (r) => {
          setCart([]);
          try { sessionStorage.setItem('jk_last_order', JSON.stringify({ ref: r.ref, email: r.email })); } catch (_) {}
          toOrder(r.ref, r.email);
        },
        onError: (msg) => { err.textContent = msg; },
      });
    });

    form.onsubmit = async (e) => {
      e.preventDefault();
      if (mode !== 'link') { err.textContent = 'Pick PayPal or card above to pay.'; return; }
      if (!validate()) return;
      const v = values();
      const btn = document.getElementById('coBtn'); btn.disabled = true; btn.classList.add('busy'); btn.firstElementChild.textContent = 'Placing order…'; err.textContent = '';
      const { data, error } = await sb.rpc('place_order', { customer: v, cart: cartPayload() });
      if (error) { err.textContent = error.message || 'Something went wrong. Please try again.'; btn.disabled = false; btn.classList.remove('busy'); btn.firstElementChild.textContent = 'Place order'; return; }
      setCart([]);
      try { sessionStorage.setItem('jk_last_order', JSON.stringify({ ref: data.ref, email: v.email })); } catch (_) {}
      toOrder(data.ref, v.email);
    };
  }

  // ---------- PayPal checkout (server side: supabase/functions/paypal) ----------
  let paypalCfg = null;
  function paypalConfig() {
    // null = not set up (or unreachable) → the site falls back to the PayPal.Me link.
    paypalCfg = paypalCfg || sb.functions.invoke('paypal', { body: { action: 'config' } })
      .then(({ data }) => (data && data.client_id ? data : null))
      .catch(() => null);
    return paypalCfg;
  }
  let sdkLoad = null;
  function loadPayPalSdk(clientId) {
    sdkLoad = sdkLoad || new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(clientId)}&currency=USD&intent=capture&components=buttons&enable-funding=card&disable-funding=paylater,credit`;
      s.onload = () => resolve(window.paypal);
      s.onerror = () => { sdkLoad = null; reject(new Error('PayPal did not load')); };
      document.head.appendChild(s);
    });
    return sdkLoad;
  }
  const payCall = async (body) => {
    const { data, error } = await sb.functions.invoke('paypal', { body });
    if (error) {
      let msg = 'Payment service error. Please try again.';
      try { msg = (await error.context.json()).error || msg; } catch (_) {}
      throw new Error(msg);
    }
    return data;
  };
  // Renders "PayPal" and "Debit or credit card" buttons into `box`.
  // opts: createPayment() → PayPal order id, onPaid({ref,email}), onError(message), validate() → bool (optional)
  async function mountPayPal(box, cfg, opts) {
    let paypal;
    try { paypal = await loadPayPalSdk(cfg.client_id); }
    catch (_) { box.innerHTML = `<p class="err">PayPal didn't load. Check your connection and refresh the page.</p>`; return; }
    if (!document.body.contains(box)) return;
    box.innerHTML = `${cfg.env === 'sandbox' ? '<p class="pay-test">Test mode: no real money is taken.</p>' : ''}
      <div class="pay-btns"><div id="ppPaypal"></div><div id="ppCard"></div></div>
      <p class="pay-note">Card payments are processed securely by PayPal. You don't need a PayPal account.</p>`;
    let explained = false;
    const make = (fundingSource, el) => {
      const btn = paypal.Buttons({
        fundingSource,
        style: { shape: 'pill', height: 50, label: 'pay', ...(fundingSource === paypal.FUNDING.PAYPAL ? { color: 'gold' } : { color: 'black' }) },
        onClick: (_, actions) => (!opts.validate || opts.validate() ? actions.resolve() : actions.reject()),
        createOrder: async () => {
          opts.onError(''); explained = false;
          try { return await opts.createPayment(); }
          catch (e) { explained = true; opts.onError(e.message); throw e; }
        },
        onApprove: async (data, actions) => {
          box.classList.add('paying');
          try {
            const r = await payCall({ action: 'capture', paypal_order_id: data.orderID });
            if (r.status === 'declined') { box.classList.remove('paying'); opts.onError('That payment method was declined. Try another card or PayPal.'); return actions.restart(); }
            opts.onPaid(r);
          } catch (e) { box.classList.remove('paying'); opts.onError(e.message); }
        },
        onCancel: () => opts.onError('Payment cancelled. Nothing was charged.'),
        // PayPal also calls this after our own createOrder error; keep our clearer message in that case.
        onError: () => { if (!explained) opts.onError('Something went wrong with PayPal. Nothing was charged. Please try again.'); },
      });
      if (btn.isEligible()) btn.render(el); else el.remove();
    };
    make(paypal.FUNDING.PAYPAL, box.querySelector('#ppPaypal'));
    make(paypal.FUNDING.CARD, box.querySelector('#ppCard'));
  }

  async function orderPage(ref, email) {
    const app = document.getElementById('app');
    const { data, error } = await sb.rpc('get_order', { order_ref: ref, order_email: email || '' });
    if (error || !data) { app.innerHTML = `<div class="wrap"><div class="page-title"><h1>Order not found</h1></div><p class="hint">Check the order reference and email.</p><a class="btn" href="${link('track')}">Try again</a><div style="height:40px"></div></div>`; return; }
    const s = settings;
    const handle = String(s.paypal_handle || '').replace(/^@/, '').replace(/^https?:\/\/(www\.)?paypal\.me\//i, '').replace(/\/.*$/, '');
    const payUrl = `https://www.paypal.me/${encodeURIComponent(handle)}/${Number(data.total).toFixed(2)}USD`;
    const statusLabel = { awaiting_payment: 'Awaiting payment', paid: 'Paid · preparing', shipped: 'Shipped', completed: 'Delivered', cancelled: 'Cancelled' }[data.status] || data.status;
    const items = data.items.map(i => `<div class="kv"><span>${esc(i.name)}${i.version ? ` · ${i.version === 'player' ? 'Player' : 'Fan'} version` : ''} × ${i.qty} (${esc(i.size)})${i.patch ? ' · ' + esc(i.patch) + ' patch' : ''}${i.personalization ? ' · “' + esc(i.personalization) + '”' : ''}</span><b>${money(i.unit_price * i.qty)}</b></div>`).join('');
    app.innerHTML = `<div class="wrap" style="max-width:680px"><div class="page-title"><h1>${data.status === 'awaiting_payment' ? 'Almost done' : data.status === 'paid' ? 'Payment received ✓' : 'Your order'}</h1></div>
      <div class="box" style="margin:16px 0 40px">
        ${data.status === 'awaiting_payment' ? `<div class="hint">Amount to pay</div><div class="pay-amount">${money(data.total)}</div>
        <div id="orderPay"><div class="pay-box"><div class="pay-loading"><span></span><span></span></div></div></div>
        <p class="err" id="orderPayErr" role="alert"></p>` : ''}
        <div class="kv"><span>Order</span><b>${esc(data.ref)}</b></div>
        <div class="kv"><span>Status</span><span class="status">${esc(statusLabel)}</span></div>
        ${data.tracking ? `<div class="kv"><span>Tracking</span><b>${esc(data.tracking)}</b></div>` : ''}
        ${items}
        <div class="kv"><span>Shipping</span><b>Free</b></div>
        <div class="kv" style="font-weight:800;font-size:18px"><span>Total</span><span>${money(data.total)}</span></div>
      </div></div>`;
    if (data.status !== 'awaiting_payment') return;
    const slot = document.getElementById('orderPay');
    const cfg = await paypalConfig();
    if (!document.body.contains(slot)) return;
    if (!cfg) { // not set up: the PayPal.Me link
      slot.innerHTML = `<p style="line-height:1.5">${esc(s.payment_instructions)}</p>
        <a class="btn block green" href="${esc(payUrl)}" target="_blank" rel="noopener noreferrer">Pay ${money(data.total)} with PayPal</a>
        <p class="hint" style="margin-top:10px">Put <b>${esc(data.ref)}</b> in the PayPal note so we can match your payment.</p>`;
      return;
    }
    const box = slot.firstElementChild;
    mountPayPal(box, cfg, {
      createPayment: async () => (await payCall({ action: 'create', ref: data.ref, email })).id,
      onPaid: () => orderPage(ref, email),
      onError: (msg) => { document.getElementById('orderPayErr').textContent = msg; },
    });
  }
  function trackPage() {
    let last = {}; try { last = JSON.parse(sessionStorage.getItem('jk_last_order')) || {}; } catch (_) {}
    return `<div class="wrap" style="max-width:560px"><div class="page-title"><h1>Track your order</h1></div>
      <form id="trackForm" class="form-grid" style="grid-template-columns:1fr;margin:16px 0 50px">
        <div class="field"><label for="tref">Order reference</label><input id="tref" required placeholder="JK-XXXXXX" value="${esc(last.ref || '')}"></div>
        <div class="field"><label for="temail">Email used at checkout</label><input id="temail" type="email" required value="${esc(last.email || '')}"></div>
        <button class="btn green" type="submit">Find order</button>
      </form></div>`;
  }
  function bindTrack() {
    const f = document.getElementById('trackForm'); if (!f) return;
    f.onsubmit = e => { e.preventDefault(); location.hash = `#/order/${encodeURIComponent(f.tref.value.trim())}?e=${encodeURIComponent(f.temail.value.trim())}`; };
  }
  function infoPage(key) {
    const s = settings;
    const contact = `<a href="mailto:${esc(SUPPORT_EMAIL)}">${esc(SUPPORT_EMAIL)}</a>`;
    const pages = {
      shipping: ['Shipping', `<p>Shipping is free on every order. Orders are made and shipped after payment is confirmed and usually arrive in <b>${esc(s.delivery_estimate)}</b>. You'll get a tracking number once your order ships.</p>`],
      returns: ['Returns', `<p>You can return unworn shirts with tags within <b>${s.return_days} days</b> of delivery. Shirts with a name, number or patch are printed to order and can't be returned unless they arrive damaged or wrong.</p><p>To start a return, email ${contact} with your order reference.</p>`],
      sizes: ['Size guide', `<p><b>Fan fit</b> is relaxed: take your usual size. <b>Player fit</b> is slim and stretchy: size up one.</p><table style="width:100%;border-collapse:collapse;font-size:15px"><thead><tr><th style="text-align:left;padding:8px 0">Size</th><th style="text-align:left">Chest (cm)</th><th style="text-align:left">Length (cm)</th></tr></thead><tbody>${[['S', '96–101', '70'], ['M', '101–106', '72'], ['L', '106–111', '74'], ['XL', '111–116', '76'], ['XXL', '116–121', '78']].map(r => `<tr style="border-top:1px solid rgba(127,127,127,.35)"><td style="padding:8px 0">${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('')}</tbody></table><p class="hint">Measurements are approximate. Check the product description for exceptions.</p>`],
      contact: ['Contact', `<p>Questions about sizing, custom prints or an order? Email ${contact} and include your order reference if you have one.</p>`],
      privacy: ['Privacy', `<p>We collect your name, email, phone and shipping address only to fulfil and ship your order and to contact you about it. We don't sell your data. Payments are handled by PayPal; we never see your card details. Email ${contact} to ask for your data to be deleted.</p>`]
    };
    const pg = pages[key]; if (!pg) return notFound();
    return `<div class="wrap"><div class="page-title"><h1>${pg[0]}</h1></div><div class="prose">${pg[1]}</div></div>`;
  }
  function notFound() { return `<div class="wrap"><div class="page-title"><h1>Not found</h1></div><p class="hint">That page doesn't exist.</p><a class="btn" href="${link('')}">Back to the shop</a><div style="height:40px"></div></div>`; }

  // ---------- render ----------
  function render() {
    renderHeader(); renderFooter();
    const app = document.getElementById('app');
    if (!loaded) { app.innerHTML = `<div class="wrap section"><div class="grid">${'<div class="skeleton"></div>'.repeat(4)}</div></div>`; return; }
    if (loadError || !settings) { app.innerHTML = `<div class="wrap section"><div class="empty"><strong>The shop couldn't load.</strong><br>Please refresh in a moment.</div></div>`; return; }
    document.title = 'Jersey Kingdom · Football shirts';
    const { parts, params } = route();
    const [a, b] = parts;
    // Fade the page in when you move to a different page (not when the same page redraws, e.g. cart quantity).
    const pageKey = parts.join('/');
    if (pageKey !== lastPage) { lastPage = pageKey; replay(app, 'page-in'); clearTimeout(app._fade); app._fade = setTimeout(() => app.classList.remove('page-in'), 450); }
    if (!a) { app.innerHTML = homePage(); }
    else if (a === 'shop') { app.innerHTML = shopPage(params); }
    else if (a === 'p') { app.innerHTML = productPage(decodeURIComponent(b || '')); bindProduct(); }
    else if (a === 'cart') { app.innerHTML = cartPage(); bindCart(); }
    else if (a === 'checkout') { app.innerHTML = checkoutPage(); bindCheckout(); }
    else if (a === 'order') { app.innerHTML = `<div class="wrap section"><p class="hint">Loading your order…</p></div>`; orderPage(decodeURIComponent(b || ''), params.get('e')); }
    else if (a === 'track') { app.innerHTML = trackPage(); bindTrack(); }
    else if (a === 'info') { app.innerHTML = infoPage(b); }
    else app.innerHTML = notFound();
  }
  let lastPage = null;
  window.addEventListener('hashchange', () => { render(); if (!location.hash.startsWith('#/order')) window.scrollTo(0, 0); });
  render();
  load().then(render);
})();
