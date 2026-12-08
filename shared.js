// Shared helpers for the storefront and the admin portal.
(function () {
  const cfg = window.JK_CONFIG || {};
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function money(n) {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n) || 0);
  }
  function safeColor(c, fallback) {
    return /^#[0-9a-fA-F]{3,8}$/.test(c || '') ? c : fallback;
  }
  // Flat-lay shirt drawing used when a product has no photos yet.
  function shirtSVG(p, size) {
    const c = safeColor(p.color, '#1F4FA3'), a = safeColor(p.accent, '#FFFFFF');
    const retro = p.category === 'retro';
    const third = p.category === 'third';
    const away = p.category === 'away';
    return `<svg class="shirt" width="${size}" height="${size}" viewBox="0 0 200 200" aria-hidden="true">
      <path d="M70 22 88 14Q100 28 112 14L130 22 170 44 156 82 138 74V182H62V74L44 82 30 44Z" fill="${c}"/>
      ${retro ? `<path d="M84 18V182M100 22V182M116 18V182" stroke="${a}" stroke-width="7"/>` : ''}
      ${third ? `<path d="M62 60 138 160" stroke="${a}" stroke-width="4"/>` : ''}
      ${away ? `<path d="M62 120H138V132H62Z" fill="${a}"/>` : ''}
      ${!retro && !third && !away ? `<path d="M30 44 44 82 62 74V60Z M170 44 156 82 138 74V60Z" fill="${a}"/>` : ''}
      <path d="M88 14Q100 30 112 14" fill="none" stroke="${a}" stroke-width="5"/>
    </svg>`;
  }
  function productVisual(p, size, cls) {
    if (p.images && p.images.length) {
      return `<img class="${cls || ''}" src="${esc(p.images[0])}" alt="${esc(p.name)}" loading="lazy">`;
    }
    return shirtSVG(p, size);
  }
  let toastTimer;
  function toast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
  }
  const CATEGORIES = [
    ['home', 'Home'], ['away', 'Away'], ['third', 'Third'], ['retro', 'Retro'], ['training', 'Training'], ['custom', 'Custom']
  ];
  const FITS = [['fan', 'Fan fit'], ['player', 'Player fit']];
  // Fan and player versions: each product sells one or both, each with its own price and stock.
  const VERSIONS = [
    { key: 'fan', label: 'Fan version', note: 'Relaxed fit, like the shirts fans wear. Take your usual size.' },
    { key: 'player', label: 'Player version', note: 'Slim and stretchy, like the match shirt. Size up one.' }
  ];
  const VERSION_STATUSES = [['in_stock', 'In stock'], ['out_of_stock', 'Out of stock'], ['off', 'Not sold']];
  // Every version with its status and price. Falls back to the old single fit + price for rows saved before versions existed.
  function versionInfo(p) {
    return VERSIONS.map(v => {
      const status = p[v.key + '_status'] !== undefined ? p[v.key + '_status'] : ((p.fit || 'fan') === v.key ? 'in_stock' : 'off');
      const raw = p[v.key + '_price'] !== undefined ? p[v.key + '_price'] : p.price;
      const price = raw === null || raw === '' || raw === undefined ? null : Number(raw);
      return { ...v, status, price };
    });
  }
  const soldVersions = p => versionInfo(p).filter(v => v.status !== 'off' && v.price !== null && Number.isFinite(v.price));
  function priceLabel(p) {
    const prices = soldVersions(p).map(v => v.price);
    if (!prices.length) return money(p.price);
    const min = Math.min(...prices);
    return new Set(prices).size > 1 ? `From ${money(min)}` : money(min);
  }

  // Official support address, shown on the storefront and in the store manager.
  const SUPPORT_EMAIL = 'jerseykingdomsoccer@gmail.com';

  window.JK = { sb, esc, money, shirtSVG, productVisual, toast, CATEGORIES, FITS, safeColor, SUPPORT_EMAIL, VERSIONS, VERSION_STATUSES, versionInfo, soldVersions, priceLabel };
})();
