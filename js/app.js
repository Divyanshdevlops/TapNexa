// TapNexa V2 UI, real Firebase backend
// Data model (existing Firestore rules, no weakening):
//   businesses/{slug}  public read, owner write
//   cards/{CODE}       public read, owner write
//   config/batches     owner only  { list: [...] }
//   config/activity    owner only  { list: [...] }
// Scan-count increment by customers needs one extra rules line (see README);
// until published it fails silently and everything else works.

const SITE_URL = 'https://gettapnexa.web.app';
/* Low-end Android: drop backdrop blur entirely (CSS .perf-lite) */
try {
  const nav = navigator;
  if ((nav.hardwareConcurrency && nav.hardwareConcurrency <= 4) ||
      (nav.deviceMemory && nav.deviceMemory <= 2) ||
      (nav.connection && nav.connection.saveData)) {
    document.body.classList.add('perf-lite');
  }
} catch (e) {}
/* Lazy-load heavy libs only when needed (QR drawing / camera fallback),
   so first load on Android does not parse them. */
const _libCache = {};
function loadLib(src) {
  if (!_libCache[src]) {
    _libCache[src] = new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src; el.onload = resolve; el.onerror = reject;
      document.head.appendChild(el);
    });
  }
  return _libCache[src];
}
const ensureQrLib = () => window.qrcode ? Promise.resolve()
  : loadLib('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js');
const ensureJsQr = () => window.jsQR ? Promise.resolve()
  : loadLib('https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js');
const DEFAULT_TAGS = ['Great Service', 'Friendly Staff', 'Fast & Clean', 'Value for Money', 'Good Ambience', 'Worth the Price'];

let db = null, auth = null;
try {
  if (typeof firebase !== 'undefined') {
    if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
    db = firebase.firestore();
    auth = firebase.auth();
  }
} catch (e) { console.error('Firebase init failed', e); }

const params = new URLSearchParams(location.search);
const routeCode = (params.get('c') || '').trim().toUpperCase();
const routeSlug = (params.get('b') || '').trim();

const isCustomerRoute = !!(routeCode || routeSlug);
const S = {
  view: isCustomerRoute ? 'customer' : 'admin', // root = owner; customer only via card link
  authReady: false,
  loading: true,
  error: '',
  user: null,
  businesses: [], cards: [], batches: [], activity: [],
  adminTab: 'overview',       // overview | qr
  addBizOpen: false, editingSlug: '',
  batchSize: 10,
  cardSearch: '', cardFilter: 'all',
  // customer
  custBiz: null, custCard: null, custState: 'loading', // loading|ok|inactive|notfound|generic
  rating: 5, tags: [], review: '', seenReviews: new Set(), reviewEdited: false,
  scanResult: null,
};

/* ---------- utilities ---------- */
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const slugify = s => String(s||'').toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
const safeUrl = u => { const t = String(u || '').trim(); if (!t) return ''; const withScheme = /^https:\/\//i.test(t) ? t : 'https://' + t.replace(/^http:\/\//i, ''); return /^https:\/\//i.test(withScheme) ? withScheme : ''; };
const cardUrl = code => SITE_URL + '/?c=' + encodeURIComponent(code);
const bizBySlug = slug => S.businesses.find(b => (b.slug || b.id) === slug);
const nowIso = () => new Date().toISOString();
function vibrate(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} }
const V = { tap: 20, select: 25, success: [30,50,30], error: [90,50,90], remove: [50,40,50] };

let toastTimer = null;
function toast(msg, actionLabel, actionFn) {
  const el = $('toast');
  el.innerHTML = esc(msg) + (actionLabel ? ' <button id="toast-action">' + esc(actionLabel) + '</button>' : '');
  el.classList.add('show');
  if (actionLabel && actionFn) $('toast-action').onclick = () => { hideToast(); actionFn(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, actionLabel ? 6000 : 2600);
}
function hideToast() { $('toast').classList.remove('show'); }

async function copyText(text, msg) {
  try { await navigator.clipboard.writeText(text); }
  catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (err) {}
    ta.remove();
  }
  vibrate(V.success);
  toast(msg || 'Copied');
}

function openModal(html) { const r = $('modal-root'); r.innerHTML = html; r.classList.remove('hidden'); }
function closeModal() { stopCamera(); const r = $('modal-root'); r.innerHTML = ''; r.classList.add('hidden'); }

/* Ambient glow: scroll down expands (stays), scroll up shrinks. No vertical drift. */
(function ambient() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let ticking = false, lastP = -1;
  function update() {
    const max = document.documentElement.scrollHeight - innerHeight;
    const p = max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0;
    if (Math.abs(p - lastP) < 0.004) { ticking = false; return; }
    lastP = p;
    const glow = document.getElementById('ambientGlow');
    if (glow) glow.style.transform = 'translate3d(' + (p * innerWidth * 0.68).toFixed(1) + 'px,0,0) scale(' + (1 + p * 0.9).toFixed(3) + ',' + (1 + p * 0.15).toFixed(3) + ')';
    ticking = false;
  }
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
  update();
})();

/* Keyboard awareness */
(function keyboard() {
  if (!window.visualViewport) return;
  const vv = window.visualViewport;
  function onResize() {
    document.body.classList.toggle('kb-open', vv.height < innerHeight * 0.78);
  }
  vv.addEventListener('resize', onResize);
  document.addEventListener('focusin', e => {
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) {
      setTimeout(() => e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }), 250);
    }
  });
})();

function greeting() {
  const h = new Date().getHours();
  if (h >= 5 && h < 12) return 'Good morning';
  if (h >= 12 && h < 17) return 'Good afternoon';
  if (h >= 17 && h < 21) return 'Good evening';
  return 'Good night';
}
function fmtTime(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + ', ' +
           d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  } catch (e) { return ''; }
}

/* ---------- Google Maps link -> review link ---------- */
/* Direct star page needs a Place ID (ChIJ...). Short share links
   (maps.app.goo.gl) hide it, so without one we NEVER send the customer
   to a plain Maps page: best fallback is a Google Search reviews query
   for "<business> <city> reviews", which lands on the reviews panel
   with the Write a review button. */
function reviewSearchUrl(q) {
  return 'https://www.google.com/search?q=' + encodeURIComponent(q + ' reviews');
}
function mapsToReviewLink(raw, name, city) {
  const link = String(raw || '').trim();
  const fallbackQ = [name, city].filter(Boolean).join(' ').trim();
  if (!link) {
    return fallbackQ
      ? { url: reviewSearchUrl(fallbackQ), kind: 'search',
          note: 'No Maps link: customers land on Google Search reviews for this business. Paste the full browser address-bar Maps link for the direct star page.' }
      : { url: '', kind: 'none', note: '' };
  }
  if (/search\.google\.com\/local\/writereview/i.test(link) || /g\.page\/r\//i.test(link)) {
    return { url: link, kind: 'direct', note: 'Direct star-rating page — best for customers.' };
  }
  let decoded = link;
  try { decoded = decodeURIComponent(link); } catch (e) {}
  const pid = decoded.match(/place_?id[:=]([A-Za-z0-9_-]+)/i) ||
              decoded.match(/!1s(ChIJ[A-Za-z0-9_-]+)/) ||
              decoded.match(/\b(ChIJ[A-Za-z0-9_-]{10,})\b/);
  if (pid) {
    return { url: 'https://search.google.com/local/writereview?placeid=' + pid[1], kind: 'direct',
             note: 'Direct star-rating page — best for customers.' };
  }
  const isShort = /maps\.app\.goo\.gl|goo\.gl\/maps|share\.google/i.test(link);
  const placeName = decoded.match(/\/maps\/place\/([^/@?]+)/);
  const queryParam = decoded.match(/[?&]query=([^&]+)/) || decoded.match(/[?&]q=([^&]+)/);
  let q = placeName ? placeName[1].replace(/\+/g, ' ')
        : (queryParam && !/^https?:/i.test(queryParam[1]) ? queryParam[1].replace(/\+/g, ' ') : fallbackQ);
  q = String(q || '').replace(/\s+reviews?$/i, '').trim();
  if (q && city && !q.toLowerCase().includes(String(city).toLowerCase())) q += ' ' + city;
  if (q) {
    return { url: reviewSearchUrl(q), kind: 'search',
             note: isShort
               ? 'Short link warning: the Place ID is hidden in this link, so customers cannot land directly on the star page. They will land on Google Search reviews instead. For the direct star page, open the business in Google Maps in a browser and paste the full address-bar link here.'
               : 'No Place ID found in this link, so customers will land on Google Search reviews, not the direct star page. Paste the full browser address-bar Maps link for the direct star page.' };
  }
  return { url: '', kind: 'invalid',
           note: 'Could not read this link. Paste the full Google Maps link from your browser address bar.' };
}
/* Runtime conversion: old businesses may have a raw Maps link stored in
   googleReviewUrl (or only googleMapsUrl). Always resolve to a review
   destination at click time, never a plain Maps page. */
function resolveReviewUrl(biz) {
  if (!biz) return '';
  for (const candidate of [biz.googleReviewUrl, biz.googleMapsUrl]) {
    if (!candidate) continue;
    const { url } = mapsToReviewLink(candidate, biz.name, biz.city);
    if (url) return url;
  }
  const q = [biz.name, biz.city].filter(Boolean).join(' ').trim();
  return q ? reviewSearchUrl(q) : '';
}

/* ---------- organic review generator ---------- */
const TAG_PHRASES = {
  'great service': ['the service was genuinely good', 'service was quick and polite', 'they really take care of customers'],
  'friendly staff': ['staff were warm and helpful', 'the people here are really friendly', 'staff behaviour was lovely'],
  'fast & clean': ['everything was clean and quick', 'place was neat, no waiting around', 'clean setup and fast service'],
  'value for money': ['totally worth what we paid', 'prices felt fair for the quality', 'good value, honestly'],
  'good ambience': ['the vibe of the place is nice', 'ambience felt relaxed and pleasant', 'liked the atmosphere here'],
  'worth the price': ['worth every rupee', 'happy with what we got for the price', 'no complaints about the pricing'],
};
function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
function generateReview(biz, rating, tags) {
  const name = biz ? biz.name : 'this place';
  const city = biz && biz.city ? biz.city : '';
  const phrases = (tags.length ? tags : ['Great Service']).map(t => {
    const key = t.toLowerCase();
    return TAG_PHRASES[key] ? pick(TAG_PHRASES[key]) : t.toLowerCase();
  });
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const join = arr => arr.length === 1 ? arr[0] : arr.slice(0, -1).join(', ') + ' and ' + arr[arr.length - 1];

  for (let attempt = 0; attempt < 40; attempt++) {
    let text;
    const voice = Math.floor(Math.random() * 4);
    if (rating >= 4) {
      if (voice === 0) text = pick(['Loved it. ', 'Great experience. ', 'Really happy. ', '']) + cap(join(phrases)) + '. ' + pick(['Will come again.', 'Recommended.', 'Coming back soon for sure.', '']);
      else if (voice === 1) text = pick(['Visited ' + name + (city ? ' in ' + city : '') + ' recently. ', 'Went to ' + name + ' with family. ', 'Tried ' + name + ' for the first time. ']) + cap(join(phrases)) + '. ' + pick(['Overall a very good experience.', 'No complaints at all.', 'Glad we chose this place.']);
      else if (voice === 2) text = cap(join(phrases)) + ' at ' + name + '. ' + pick(['Honestly one of the better places around here.', 'You can tell they care about quality.', 'Small things done right.']);
      else { const lead = pick(['Honestly, ', 'To be fair, ', '']); text = lead + (lead ? join(phrases) : cap(join(phrases))) + '. ' + pick(['That is exactly what you want.', 'Rare to find this consistency.', 'Keep it up, team.']) + (city ? ' Good option in ' + city + '.' : ''); }
      if (rating === 4) text = text.replace(/Loved it\.|Great experience\./, 'Good experience.');
    } else if (rating === 3) {
      text = pick([
        'Decent visit to ' + name + '. ' + cap(join(phrases)) + ', though a few things could be better.',
        'Average experience overall. ' + cap(join(phrases)) + '. Room to improve.',
        'It was okay. ' + cap(join(phrases)) + '. Hoping for a better visit next time.',
      ]);
    } else {
      text = pick([
        'Not a great visit to ' + name + '. Expected better. To be fair, ' + join(phrases) + '.',
        'Disappointed this time. ' + cap(join(phrases)) + ', but the overall experience needs work.',
        'Below expectations. Hope the team takes feedback seriously and improves.',
      ]);
    }
    text = text.replace(/\s+/g, ' ').trim();
    if (!S.seenReviews.has(text)) { S.seenReviews.add(text); return text; }
  }
  return 'Good experience at ' + name + '. ' + cap(join(phrases)) + '.';
}

/* ---------- data ---------- */
async function refreshAdmin() {
  const [bizSnap, cardSnap, batchDoc, actDoc] = await Promise.all([
    db.collection('businesses').get(),
    db.collection('cards').get(),
    db.collection('config').doc('batches').get().catch(() => null),
    db.collection('config').doc('activity').get().catch(() => null),
  ]);
  S.businesses = bizSnap.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  S.cards = cardSnap.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.cardId || a.id).localeCompare(b.cardId || b.id));
  S.batches = (batchDoc && batchDoc.exists && Array.isArray(batchDoc.data().list)) ? batchDoc.data().list : [];
  S.activity = (actDoc && actDoc.exists && Array.isArray(actDoc.data().list)) ? actDoc.data().list : [];
}
async function logActivity(text) {
  S.activity = [{ text, at: nowIso() }, ...S.activity].slice(0, 60);
  try { await db.collection('config').doc('activity').set({ list: S.activity }); } catch (e) {}
}
async function saveBatches() {
  await db.collection('config').doc('batches').set({ list: S.batches });
}

async function loadCustomer() {
  S.view = 'customer';
  if (!db) { S.custState = 'generic'; S.loading = false; render(); return; }
  try {
    let slug = routeSlug;
    if (routeCode) {
      const doc = await db.collection('cards').doc(routeCode).get();
      if (!doc.exists) { S.custState = 'notfound'; S.loading = false; render(); return; }
      S.custCard = { id: doc.id, ...doc.data() };
      if (S.custCard.disabled || !S.custCard.businessSlug) {
        S.custState = 'inactive'; S.loading = false; render(); return;
      }
      slug = S.custCard.businessSlug;
      // Scan count: works once the extra rules line is published; silent otherwise.
      db.collection('cards').doc(routeCode).update({
        scans: (Number(S.custCard.scans) || 0) + 1,
        lastScanAt: nowIso(),
      }).catch(() => {});
    }
    if (slug) {
      const bizDoc = await db.collection('businesses').doc(slug).get();
      if (bizDoc.exists) {
        S.custBiz = { id: bizDoc.id, ...bizDoc.data() };
        const tags = Array.isArray(S.custBiz.tags) && S.custBiz.tags.length ? S.custBiz.tags : DEFAULT_TAGS;
        S.tags = tags.slice(0, 2);
        S.review = generateReview(S.custBiz, S.rating, S.tags);
        S.custState = 'ok';
      } else S.custState = 'inactive';
    } else S.custState = 'generic';
  } catch (e) {
    S.error = 'Could not load. Please check your connection and refresh.';
    S.custState = 'generic';
  }
  S.loading = false;
  render();
}

/* ---------- shared UI pieces ---------- */
const ICONS = {
  history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 7v5l3.5 2"/></svg>',
  scan: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M4 12h16"/></svg>',
  instagram: '<svg viewBox="0 0 24 24"><path d="M12 2.2c3.2 0 3.6 0 4.9.1 3.3.1 4.8 1.7 4.9 4.9.1 1.3.1 1.6.1 4.8s0 3.6-.1 4.8c-.1 3.2-1.7 4.8-4.9 4.9-1.3.1-1.6.1-4.9.1s-3.6 0-4.8-.1c-3.3-.1-4.8-1.7-4.9-4.9C2.2 15.6 2.2 15.2 2.2 12s0-3.6.1-4.8C2.4 4 4 2.4 7.2 2.3 8.4 2.2 8.8 2.2 12 2.2Zm0 3.6a6.2 6.2 0 1 0 0 12.4 6.2 6.2 0 0 0 0-12.4Zm0 10.2a4 4 0 1 1 0-8 4 4 0 0 1 0 8Zm6.4-11.8a1.4 1.4 0 1 0 0 2.9 1.4 1.4 0 0 0 0-2.9Z"/></svg>',
  whatsapp: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm5.2 14.2c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.4-.7-2.9-1.2-4.7-4.1-4.9-4.3-.1-.2-1.1-1.5-1.1-2.9s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.4 0 .6l-.4.6-.4.5c-.1.1-.3.3-.1.6.2.3.8 1.4 1.8 2.2 1.2 1.1 2.3 1.5 2.6 1.6.3.1.5.1.7-.1l1-1.2c.2-.3.4-.2.7-.1l2.1 1c.3.2.5.3.6.4 0 .1 0 .7-.2 1.2Z"/></svg>',
  google: '<svg viewBox="0 0 24 24"><path d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.4Z"/><path d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22Z"/><path d="M6.4 14a6 6 0 0 1 0-4V7.4H3.1a10 10 0 0 0 0 9.2L6.4 14Z"/><path d="M12 5.9c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.4L6.4 10c.8-2.3 3-4.1 5.6-4.1Z"/></svg>',
  web: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.7 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3Z"/></svg>',
};

function socialsHtml(biz) {
  const items = [
    ['instagram', biz && safeUrl(biz.instagramUrl), 'Instagram'],
    ['whatsapp', biz && biz.whatsappNumber ? 'https://wa.me/' + String(biz.whatsappNumber).replace(/[^0-9]/g, '') : '', 'WhatsApp'],
    ['google', biz && safeUrl(resolveReviewUrl(biz)), 'Google reviews'],
    ['web', biz && safeUrl(biz.websiteUrl), 'Website'],
  ];
  return '<div class="socials">' + items.map(([icon, url, label]) =>
    url
      ? '<a class="social" href="' + esc(url) + '" target="_blank" rel="noopener" aria-label="' + label + '">' + ICONS[icon] + '</a>'
      : '<span class="social disabled" aria-hidden="true">' + ICONS[icon] + '</span>'
  ).join('') + '</div>';
}

const BRAND_SVG = '<svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true"><rect x="2" y="6" width="24" height="16" rx="4" fill="url(#lg)" stroke="#fbbf24" stroke-width="1.5"/><path d="M18 10.5a4.5 4.5 0 0 1 0 7M20.8 8.2a8 8 0 0 1 0 11.6" stroke="#2a1404" stroke-width="1.8" stroke-linecap="round"/><defs><linearGradient id="lg" x1="0" y1="0" x2="28" y2="28"><stop stop-color="#fde68a"/><stop offset="1" stop-color="#b45309"/></linearGradient></defs></svg>';
function brandHtml() {
  return '<div class="brand" title="TapNexa">' + BRAND_SVG + '<span class="brand-name">TapNexa</span></div>';
}
function topTileCustomer(biz) {
  return '<nav class="glass top-tile">' + brandHtml() + socialsHtml(biz) + '</nav>';
}
function footerLinks() {
  return '<div class="footer-links">Powered by TapNexa &nbsp;·&nbsp; <a href="/privacy.html">Privacy Policy</a> &nbsp;·&nbsp; <a href="/terms.html">Terms &amp; Conditions</a></div>';
}
function skeleton() {
  return '<nav class="glass top-tile">' + brandHtml() + '</nav>' +
    '<div class="skel" style="height:190px"></div><div class="skel" style="height:120px"></div><div class="skel" style="height:90px"></div>';
}

async function openAdmin() {
  S.view = 'admin';
  if (S.user && (S.user.email || '').toLowerCase() === OWNER_EMAIL.toLowerCase()) {
    S.loading = true; render();
    try { await refreshAdmin(); } catch (e) { S.error = 'Could not load data. Check your connection.'; }
    S.loading = false;
  }
  render();
}

/* ---------- customer view ---------- */
function renderCustomer() {
  if (S.loading) return skeleton();
  if (S.custState === 'inactive' || S.custState === 'notfound') {
    return topTileCustomer(null) +
      '<div class="phone glass empty"><div class="display">This card isn\'t active yet</div>' +
      '<p>Please ask the business to activate this TapNexa card, then tap or scan again.</p></div>' + footerLinks();
  }
  if (S.custState !== 'ok' || !S.custBiz) {
    return topTileCustomer(null) +
      '<div class="phone glass empty"><div class="display">Tap. Review. Done.</div>' +
      '<p>Scan a TapNexa card or QR code at a business to leave your review in under 30 seconds.</p>' +
      (S.error ? '<p class="mt" style="color:#ff9a9a">' + esc(S.error) + '</p>' : '') +
      '</div>' + footerLinks();
  }
  const biz = S.custBiz;
  const tags = Array.isArray(biz.tags) && biz.tags.length ? biz.tags : DEFAULT_TAGS;
  const stars = [1,2,3,4,5].map(n =>
    '<button class="star' + (n <= S.rating ? ' on' : '') + '" onclick="setRating(' + n + ')" aria-label="' + n + ' stars">★</button>'
  ).join('');
  const chips = tags.map((t, i) =>
    '<button class="chip' + (S.tags.includes(t) ? ' on' : '') + '" onclick="toggleTagIdx(' + i + ')">' + esc(t) + '</button>'
  ).join('');
  const ratingWords = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];
  return topTileCustomer(biz) +
    '<div class="phone glass">' +
      '<div class="avatar" aria-hidden="true">' + esc((biz.name || 'T').trim().charAt(0).toUpperCase()) + '</div>' +
      '<div class="center"><h2>' + esc(biz.name) + '</h2>' +
      '<p class="muted small">' + (biz.city ? esc(biz.city) + ' · ' : '') + 'How was your visit?</p></div>' +
      '<div class="stars" role="radiogroup" aria-label="Your rating">' + stars + '</div>' +
      '<p class="rating-label">' + (S.rating ? ratingWords[S.rating] + ' — ' + S.rating + ' star' + (S.rating > 1 ? 's' : '') : 'Tap a star to rate') + '</p>' +
      '<label>What did you like? <span class="faint">(optional)</span></label>' +
      '<div class="chips">' + chips + '</div>' +
      '<label for="review-box">Your review <span class="faint">(edit it in your own words)</span></label>' +
      '<textarea id="review-box" class="field review-box" enterkeyhint="done" oninput="S.reviewEdited=true">' + esc(S.review) + '</textarea>' +
      '<div class="actions"><button class="btn btn-ghost" onclick="newReview()">↻ Try a different version</button>' +
      '<button class="btn" onclick="copyAndPost()">Copy &amp; post on Google</button></div>' +
      '<p class="hint small faint">Takes under 20 seconds · No app needed</p>' +
      '<p class="consent">By posting, you confirm this is your genuine experience. TapNexa does not collect your name or phone number for reviews. See our <a href="/privacy.html">Privacy Policy</a> and <a href="/terms.html">Terms</a>.</p>' +
    '</div>' + footerLinks();
}
function setRating(n) {
  S.rating = n; vibrate(15 + n * 5);
  if (!S.reviewEdited) S.review = generateReview(S.custBiz, S.rating, S.tags);
  render();
}
function toggleTagIdx(i) {
  const tags = S.custBiz && Array.isArray(S.custBiz.tags) && S.custBiz.tags.length ? S.custBiz.tags : DEFAULT_TAGS;
  if (tags[i]) toggleTag(tags[i]);
}
function toggleTag(t) {
  S.tags = S.tags.includes(t) ? S.tags.filter(x => x !== t) : [...S.tags, t];
  vibrate(V.select);
  if (!S.reviewEdited) S.review = generateReview(S.custBiz, S.rating, S.tags);
  render();
}
function newReview() {
  S.review = generateReview(S.custBiz, S.rating, S.tags);
  S.reviewEdited = false; vibrate(V.tap); render();
}
async function copyAndPost() {
  const box = $('review-box');
  const text = box ? box.value.trim() : S.review;
  if (!text) { toast('Write a few words first'); vibrate(V.error); return; }
  await copyText(text, 'Review copied — paste it on Google');
  const url = resolveReviewUrl(S.custBiz);
  if (url) setTimeout(() => window.open(url, '_blank', 'noopener'), 450);
}

/* ---------- admin ---------- */
function assignedBusinesses() {
  const slugs = new Set(S.cards.filter(c => c.businessSlug && !c.disabled).map(c => c.businessSlug));
  return S.businesses.filter(b => slugs.has(b.slug || b.id));
}
function cardStatus(c) { return c.disabled ? 'disabled' : (c.businessSlug ? 'live' : 'free'); }

function renderAdmin() {
  if (!S.authReady && !S.user) return skeleton();
  if (!S.user) return renderLogin();
  if (S.loading) return skeleton();
  const head =
    '<nav class="glass top-tile">' + brandHtml() +
      '<div class="top-actions">' +
        '<button class="icon-btn" onclick="openHistory()" aria-label="Recent activity">' + ICONS.history + '</button>' +
        '<button class="icon-btn" onclick="startScan()" aria-label="Scan and assign">' + ICONS.scan + '</button>' +
      '</div></nav>' +
    '<p class="eyebrow">Owner admin</p>' +
    '<h1 class="admin-h1">' + greeting() + ', <span class="grad">TapNexa</span></h1>' +
    '<div class="tabs">' +
      '<button class="tab' + (S.adminTab === 'overview' ? ' active' : '') + '" onclick="setTab(\'overview\')">Overview</button>' +
      '<button class="tab' + (S.adminTab === 'qr' ? ' active' : '') + '" onclick="setTab(\'qr\')">QR Manager</button>' +
    '</div>' +
    (S.error ? '<div class="glass" style="color:#ff9a9a">' + esc(S.error) + '</div>' : '');
  return head + (S.adminTab === 'overview' ? renderOverview() : renderQrManager()) +
    '<div class="flex" style="justify-content:center;margin-top:4px"><button class="btn btn-ghost btn-sm" onclick="signOut()">Sign out</button></div>' +
    footerLinks();
}
function setTab(t) { S.adminTab = t; vibrate(V.tap); render(); }

function renderLogin() {
  return '<nav class="glass top-tile">' + brandHtml() + '</nav>' +
    '<form class="phone glass" onsubmit="return login(event)">' +
      '<p class="eyebrow">Owner admin</p><h1 class="greet" style="margin-top:8px">Admin sign in</h1>' +
      '<p class="muted small mt">Only the owner account can open the dashboard.</p>' +
      '<label for="login-email">Email</label>' +
      '<input id="login-email" class="field" type="email" autocomplete="username" enterkeyhint="next" placeholder="you@example.com" />' +
      '<label for="login-pw">Password</label>' +
      '<input id="login-pw" class="field" type="password" autocomplete="current-password" enterkeyhint="go" placeholder="Your password" />' +
      '<p class="field-error" id="login-error"></p>' +
      '<button class="btn btn-block mt" type="submit" id="login-btn">Sign in</button>' +
    '</form>' + footerLinks();
}
function backToCustomer() { S.view = isCustomerRoute ? 'customer' : 'admin'; render(); }
async function login(e) {
  e.preventDefault();
  const email = $('login-email').value.trim(), pw = $('login-pw').value;
  const err = $('login-error');
  const fail = msg => { err.textContent = msg; err.classList.add('show'); $('login-pw').classList.add('shake'); vibrate(V.error); };
  if (!email || !pw) { fail('Enter your email and password.'); return false; }
  if (email.toLowerCase() !== OWNER_EMAIL.toLowerCase()) { fail('This dashboard is only for the owner account.'); return false; }
  $('login-btn').disabled = true; $('login-btn').textContent = 'Signing in…';
  try {
    const cred = await auth.signInWithEmailAndPassword(email, pw);
    S.user = cred.user;
    await refreshAdmin();
    vibrate(V.success); toast('Welcome back');
    render();
  } catch (ex) {
    $('login-btn').disabled = false; $('login-btn').textContent = 'Sign in';
    const code = ex && ex.code || '';
    fail(code.includes('too-many') ? 'Too many attempts. Wait a minute and try again.'
      : 'Incorrect email or password. Please try again.');
  }
  return false;
}
async function signOut() {
  try { await auth.signOut(); } catch (e) {}
  S.user = null; S.businesses = []; S.cards = []; S.batches = []; S.activity = [];
  S.view = 'admin'; toast('Signed out'); render();
}

function renderOverview() {
  const live = S.cards.filter(c => cardStatus(c) === 'live').length;
  const free = S.cards.filter(c => cardStatus(c) === 'free').length;
  const off = S.cards.filter(c => cardStatus(c) === 'disabled').length;
  const scans = S.cards.reduce((a, c) => a + (Number(c.scans) || 0), 0);
  const assigned = assignedBusinesses();
  const total = Math.max(1, S.cards.length);
  const scansByBiz = {};
  S.cards.forEach(c => { if (c.businessSlug) scansByBiz[c.businessSlug] = (scansByBiz[c.businessSlug] || 0) + (Number(c.scans) || 0); });
  const top = assigned.map(b => ({ b, n: scansByBiz[b.slug || b.id] || 0 })).sort((a, b) => b.n - a.n).slice(0, 5);

  let html = '<div class="stats">' +
    stat(assigned.length, 'Assigned businesses') + stat(live, 'Cards live (assigned)') +
    stat(scans, 'Total card scans') + stat(free, 'Free cards') + '</div>';
  html += assignedPanel(assigned);
  html += '<div class="ov-grid"><div class="glass panel"><h2 class="section">Card &amp; batch health</h2>' +
    '<p class="section-sub">' + S.cards.length + ' cards in ' + S.batches.length + ' batch' + (S.batches.length === 1 ? '' : 'es') + '</p>' +
    '<div class="health-bar">' +
      '<i style="width:' + (live / total * 100) + '%;background:var(--ok)"></i>' +
      '<i style="width:' + (free / total * 100) + '%;background:var(--amber)"></i>' +
      '<i style="width:' + (off / total * 100) + '%;background:var(--danger)"></i></div>' +
    '<div class="legend"><span><span class="dot" style="background:var(--ok)"></span>Live ' + live + '</span>' +
    '<span><span class="dot" style="background:var(--amber)"></span>Free ' + free + '</span>' +
    '<span><span class="dot" style="background:var(--danger)"></span>Disabled ' + off + '</span></div></div>';

  html += '<div class="glass panel"><div class="panel-head"><h2 class="section">Top businesses</h2><span class="small muted">By card scans</span></div>' +
    (top.length ? top.map(({ b, n }) =>
      '<div class="row"><div class="grow"><div class="title">' + esc(b.name) + '</div>' +
      '<div class="sub">' + esc(b.city || '') + '</div></div><span class="pill pill-live">' + n + ' scans</span></div>').join('')
      : '<div class="empty"><div class="display">No live businesses yet</div><p>Assign a card in QR Manager and it will appear here.</p></div>') +
    '</div>';

  html += '</div>';
  return html;
}
function assignedPanel(assigned) {
  return '<div class="glass panel"><div class="panel-head"><h2 class="section">Assigned businesses</h2>' +
    '<span class="small muted">Only businesses with a live card</span></div>' +
    (assigned.length ? assigned.map(b => {
      const slug = b.slug || b.id;
      const n = S.cards.filter(c => c.businessSlug === slug && !c.disabled).length;
      return '<div class="row"><div class="biz-av">' + esc((b.name || 'T').trim().charAt(0).toUpperCase()) + '</div><div class="grow"><div class="title">' + esc(b.name) + '</div>' +
        '<div class="sub">' + esc(b.city || '') + ' · ' + n + ' card' + (n === 1 ? '' : 's') + '</div></div>' +
        '<button class="btn btn-ghost btn-sm" onclick="editBusiness(\'' + esc(slug) + '\')">Edit</button></div>';
    }).join('')
      : '<div class="empty"><div class="display">Nothing assigned yet</div><p>Add a business and assign a printed card to go live.</p></div>') +
    '</div>';
}
function stat(num, lbl) {
  return '<div class="glass stat" style="margin:0"><div class="num">' + num + '</div><div class="lbl">' + lbl + '</div></div>';
}

function openHistory() {
  vibrate(V.tap);
  openModal('<div class="modal"><div class="flex"><h2 class="section" style="margin:0">Recent activity</h2><span class="spacer"></span>' +
    '<button class="btn btn-ghost btn-sm" onclick="closeModal()">Close</button></div><div class="mt">' +
    (S.activity.length
      ? S.activity.map(a => '<div class="row"><div class="grow"><div class="title" style="font-size:14.5px">' + esc(a.text) + '</div>' +
          '<div class="sub">' + fmtTime(a.at) + '</div></div></div>').join('')
      : '<div class="empty"><div class="display">No activity yet</div><p>Assignments, batches and changes will show here.</p></div>') +
    '</div></div>');
}

/* ---------- QR Manager ---------- */
function renderQrManager() {
  return renderAddBusiness() + renderScanTile() + renderBatches() + renderAllCards();
}

function bizFormValues() {
  const b = S.editingSlug ? bizBySlug(S.editingSlug) : null;
  return b || {};
}
function renderAddBusiness() {
  const b = bizFormValues();
  const open = S.addBizOpen;
  return '<div class="glass"><button class="expand-head' + (open ? ' open' : '') + '" onclick="toggleAddBiz()">' +
    '<span><span class="section display" style="font-size:21px;font-weight:700">' + (S.editingSlug ? 'Edit business' : 'Add business') + '</span>' +
    '<div class="small muted">Details, social links and Google review link</div></span><span class="chev">▾</span></button>' +
    '<div class="expand-body' + (open ? ' open' : '') + '"><form onsubmit="return saveBusiness(event)">' +
      '<div class="grid2"><div><label for="biz-name">Business name *</label>' +
      '<input id="biz-name" class="field" value="' + esc(b.name || '') + '" placeholder="e.g. Hungry Holic" autocomplete="off" /></div>' +
      '<div><label for="biz-city">City / area</label>' +
      '<input id="biz-city" class="field" value="' + esc(b.city || '') + '" placeholder="e.g. Ambala City" autocomplete="off" /></div></div>' +
      '<label for="biz-maps">Google Maps link</label>' +
      '<input id="biz-maps" class="field" value="' + esc(b.googleMapsUrl || '') + '" placeholder="Paste the Google Maps link" autocomplete="off" oninput="previewReviewLink()" />' +
      '<div id="review-link-preview" class="mt"></div>' +
      '<div class="grid2"><div><label for="biz-ig">Instagram link</label>' +
      '<input id="biz-ig" class="field" value="' + esc(b.instagramUrl || '') + '" placeholder="https://instagram.com/…" autocomplete="off" /></div>' +
      '<div><label for="biz-wa">WhatsApp number</label>' +
      '<input id="biz-wa" class="field" value="' + esc(b.whatsappNumber || '') + '" placeholder="91…" inputmode="tel" autocomplete="off" /></div></div>' +
      '<label for="biz-web">Website link</label>' +
      '<input id="biz-web" class="field" value="' + esc(b.websiteUrl || '') + '" placeholder="https://…" autocomplete="off" />' +
      '<label for="biz-tags">Review highlight tags (comma separated)</label>' +
      '<input id="biz-tags" class="field" value="' + esc(Array.isArray(b.tags) && b.tags.length ? b.tags.join(', ') : DEFAULT_TAGS.join(', ')) + '" autocomplete="off" />' +
      '<p class="field-error" id="biz-error"></p>' +
      '<div class="flex mt"><button class="btn" type="submit" id="biz-save">' + (S.editingSlug ? 'Save changes' : 'Add business') + '</button>' +
      (S.editingSlug ? '<button class="btn btn-ghost" type="button" onclick="cancelEditBiz()">Cancel</button>' : '') +
      (S.editingSlug ? '<span class="spacer"></span><button class="btn btn-danger-ghost btn-sm" type="button" onclick="deleteBusiness()">Delete</button>' : '') +
      '</div></form></div></div>';
}
function toggleAddBiz() { S.addBizOpen = !S.addBizOpen; vibrate(V.tap); render(); if (S.addBizOpen) previewReviewLink(); }
function editBusiness(slug) {
  S.editingSlug = slug; S.addBizOpen = true; S.adminTab = 'qr'; render();
  setTimeout(() => { previewReviewLink(); window.scrollTo({ top: 0, behavior: 'smooth' }); }, 30);
}
function cancelEditBiz() { S.editingSlug = ''; S.addBizOpen = false; render(); }

function previewReviewLink() {
  const box = $('review-link-preview');
  if (!box) return;
  const maps = $('biz-maps').value.trim();
  if (!maps) { box.innerHTML = ''; return; }
  const { url, note, kind } = mapsToReviewLink(maps, $('biz-name').value.trim(), $('biz-city').value.trim());
  if (!url) { box.innerHTML = '<p class="small" style="color:#ff9a9a">' + esc(note) + '</p>'; return; }
  const dest = kind === 'direct'
    ? 'Customer lands on: Google star-rating page (direct)'
    : 'Customer lands on: Google Search reviews (NOT the direct star page)';
  box.innerHTML = '<div class="row" style="margin:0"><div class="grow"><div class="title small">Generated review link</div>' +
    '<div class="sub" style="overflow-wrap:anywhere">' + esc(url) + '</div>' +
    '<div class="sub" style="font-weight:700;color:' + (kind === 'direct' ? '#7ee2a0' : '#ffcf7a') + '">' + esc(dest) + '</div>' +
    '<div class="sub">' + esc(note) + '</div></div>' +
    '<button type="button" class="btn btn-ghost btn-sm" onclick="copyText(\'' + esc(url) + '\',\'Review link copied\')">Copy</button>' +
    '<a class="btn btn-ghost btn-sm" href="' + esc(url) + '" target="_blank" rel="noopener">Test</a></div>';
}

async function saveBusiness(e) {
  e.preventDefault();
  const name = $('biz-name').value.trim();
  const err = $('biz-error');
  const fail = m => { err.textContent = m; err.classList.add('show'); vibrate(V.error); };
  if (!name) { fail('Enter the business name.'); $('biz-name').classList.add('shake'); return false; }
  const maps = $('biz-maps').value.trim();
  const city = $('biz-city').value.trim();
  const { url: reviewUrl } = mapsToReviewLink(maps, name, city);
  const slug = S.editingSlug || slugify(name);
  if (!slug) { fail('Enter a valid business name.'); return false; }
  if (!S.editingSlug && bizBySlug(slug)) { fail('A business with this name already exists. Edit it from Overview.'); return false; }
  const tags = $('biz-tags').value.split(',').map(t => t.trim()).filter(Boolean);
  const data = {
    name, slug, city,
    googleMapsUrl: maps,
    googleReviewUrl: reviewUrl,
    instagramUrl: safeUrl($('biz-ig').value),
    whatsappNumber: $('biz-wa').value.replace(/[^0-9]/g, ''),
    websiteUrl: safeUrl($('biz-web').value),
    tags: tags.length ? tags : DEFAULT_TAGS,
    updatedAt: nowIso(),
  };
  if (!S.editingSlug) data.createdAt = data.updatedAt;
  $('biz-save').disabled = true;
  try {
    await db.collection('businesses').doc(slug).set(data, { merge: true });
    await logActivity((S.editingSlug ? 'Updated business ' : 'Added business ') + name);
    await refreshAdmin();
    S.editingSlug = ''; S.addBizOpen = false;
    vibrate(V.success); toast('Business saved');
    render();
  } catch (ex) {
    $('biz-save').disabled = false;
    fail('Save failed. Check your connection and try again.');
  }
  return false;
}
async function deleteBusiness() {
  const slug = S.editingSlug;
  const b = bizBySlug(slug);
  if (!confirm('Delete ' + (b ? b.name : slug) + '? Its cards will become free.')) return;
  try {
    const batch = db.batch();
    S.cards.filter(c => c.businessSlug === slug).forEach(c =>
      batch.set(db.collection('cards').doc(c.id), { businessSlug: '', updatedAt: nowIso() }, { merge: true }));
    batch.delete(db.collection('businesses').doc(slug));
    await batch.commit();
    await logActivity('Deleted business ' + (b ? b.name : slug));
    await refreshAdmin();
    S.editingSlug = ''; S.addBizOpen = false;
    vibrate(V.remove); toast('Business deleted');
    render();
  } catch (e) { toast('Delete failed'); vibrate(V.error); }
}

function renderScanTile() {
  return '<div class="glass"><h2 class="section">Scan &amp; Assign</h2>' +
    '<p class="section-sub">Scan a printed card and assign it to a business in seconds.</p>' +
    '<button class="btn btn-block" onclick="startScan()">Scan with camera</button>' +
    '<label for="manual-code">Or enter the card code</label>' +
    '<div class="flex"><input id="manual-code" class="field" style="flex:1" placeholder="e.g. TNX-0001" autocomplete="off" enterkeyhint="go" />' +
    '<button class="btn" onclick="manualAssign()">Find</button></div>' +
    '<div id="scan-result" class="mt">' + (S.scanResult ? scanResultHtml(S.scanResult) : '') + '</div></div>';
}
function extractCode(text) {
  const t = String(text || '').trim();
  const m = t.match(/[?&]c=([A-Za-z0-9_-]+)/) || t.match(/\b(TNX[-_]?\d+)\b/i) || t.match(/^([A-Za-z0-9_-]{3,})$/);
  return m ? m[1].toUpperCase().replace('_', '-') : '';
}
function manualAssign() {
  const code = extractCode($('manual-code').value);
  if (!code) { toast('Enter a valid card code'); vibrate(V.error); return; }
  showScanResult(code);
}
function showScanResult(code) {
  S.adminTab = 'qr';
  const card = S.cards.find(c => (c.cardId || c.id) === code);
  S.scanResult = card ? { code } : { code, missing: true };
  render();
  setTimeout(() => { const el = $('scan-result'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 40);
}
function scanResultHtml(r) {
  if (r.missing) return '<div class="row" style="margin:0"><div class="grow"><div class="title code">' + esc(r.code) + '</div>' +
    '<div class="sub">This code is not in your cards yet. Generate a batch first.</div></div></div>';
  const card = S.cards.find(c => (c.cardId || c.id) === r.code);
  if (!card) return '';
  const biz = card.businessSlug ? bizBySlug(card.businessSlug) : null;
  return '<div class="row" style="margin:0"><div class="grow"><div class="title code">' + esc(r.code) + '</div>' +
    '<div class="sub">' + (card.disabled ? 'Disabled' : biz ? 'Live for ' + esc(biz.name) : 'Free — assign it now') + '</div></div>' +
    (biz && !card.disabled
      ? '<span class="pill pill-live">Locked</span>'
      : bizOptionsSelect(card)) + '</div>';
}
function bizOptionsSelect(card) {
  const code = card.cardId || card.id;
  return '<select class="field assign-select" onchange="assignCard(\'' + esc(code) + '\', this.value)">' +
    '<option value="">Assign to business</option>' +
    S.businesses.map(b => '<option value="' + esc(b.slug || b.id) + '">' + esc(b.name) + '</option>').join('') +
    '</select>';
}
async function assignCard(code, slug) {
  if (!slug) return;
  const card = S.cards.find(c => (c.cardId || c.id) === code);
  const prev = card ? card.businessSlug || '' : '';
  try {
    await db.collection('cards').doc(code).set(
      { businessSlug: slug, disabled: false, updatedAt: nowIso() }, { merge: true });
    const b = bizBySlug(slug);
    await logActivity('Assigned ' + code + ' to ' + (b ? b.name : slug));
    await refreshAdmin();
    vibrate(V.success);
    toast(code + ' assigned to ' + (b ? b.name : slug), 'Undo', async () => {
      await db.collection('cards').doc(code).set({ businessSlug: prev, updatedAt: nowIso() }, { merge: true });
      await refreshAdmin(); render();
    });
    render();
  } catch (e) { toast('Assign failed'); vibrate(V.error); render(); }
}
async function unassignCard(code) {
  const card = S.cards.find(c => (c.cardId || c.id) === code);
  const prev = card ? card.businessSlug || '' : '';
  if (!confirm('Unassign ' + code + '? The card will stop showing the business until reassigned.')) return;
  try {
    await db.collection('cards').doc(code).set({ businessSlug: '', updatedAt: nowIso() }, { merge: true });
    await logActivity('Unassigned ' + code);
    await refreshAdmin();
    vibrate(V.remove);
    toast(code + ' unassigned', 'Undo', async () => {
      await db.collection('cards').doc(code).set({ businessSlug: prev, updatedAt: nowIso() }, { merge: true });
      await refreshAdmin(); render();
    });
    render();
  } catch (e) { toast('Unassign failed'); vibrate(V.error); }
}

/* ---------- batches ---------- */
function nextBatchId() {
  const year = new Date().getFullYear();
  let n = S.batches.length + 1;
  let id;
  do { id = 'BATCH-' + year + '-' + String(n).padStart(3, '0'); n++; }
  while (S.batches.some(b => b.id === id));
  return id;
}
function renderBatches() {
  const sizes = [10, 15, 20].map(n =>
    '<button class="size-chip' + (S.batchSize === n ? ' on' : '') + '" onclick="S.batchSize=' + n + ';vibrate(V.tap);render()">' + n + '</button>').join('');
  const list = S.batches.length ? [...S.batches].reverse().map(b => {
    const cards = S.cards.filter(c => c.batchId === b.id);
    const live = cards.filter(c => cardStatus(c) === 'live').length;
    const free = cards.filter(c => cardStatus(c) === 'free').length;
    const scans = cards.reduce((a, c) => a + (Number(c.scans) || 0), 0);
    return '<div class="row"><div class="grow"><div class="title code">' + esc(b.id) + '</div>' +
      '<div class="sub">' + cards.length + ' cards · ' + live + ' live · ' + free + ' free · ' + scans + ' scans</div></div>' +
      '<button class="btn btn-ghost btn-sm" onclick="downloadSheet(\'' + esc(b.id) + '\')">Download sheet</button></div>';
  }).join('') : '<div class="empty"><div class="display">No batches yet</div><p>Generate your first batch, print the cards, assign them later.</p></div>';
  return '<div class="glass"><h2 class="section">Batches</h2>' +
    '<p class="section-sub">Print first, assign later. Next batch: <span class="code">' + nextBatchId() + '</span></p>' +
    '<div class="size-chips">' + sizes + '</div>' +
    '<button class="btn btn-block" id="gen-btn" onclick="generateBatch()">Generate batch of ' + S.batchSize + '</button>' +
    '<div class="mt">' + list + '</div></div>';
}
async function generateBatch() {
  const size = S.batchSize;
  const batchId = nextBatchId();
  const existing = new Set(S.cards.map(c => (c.cardId || c.id).toUpperCase()));
  let maxNum = 0;
  existing.forEach(code => { const m = code.match(/(\d+)$/); if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10)); });
  const codes = [];
  let n = maxNum;
  while (codes.length < size) {
    n++;
    const code = 'TNX-' + String(n).padStart(4, '0');
    if (!existing.has(code)) codes.push(code);
  }
  const btn = $('gen-btn'); if (btn) { btn.disabled = true; btn.textContent = 'Generating…'; }
  try {
    const batch = db.batch();
    codes.forEach(code => batch.set(db.collection('cards').doc(code), {
      cardId: code, businessSlug: '', batchId, disabled: false, scans: 0,
      createdAt: nowIso(), updatedAt: nowIso(),
    }));
    await batch.commit();
    S.batches = [...S.batches, { id: batchId, size, codes, createdAt: nowIso() }];
    await saveBatches();
    await logActivity('Generated ' + batchId + ' (' + size + ' cards)');
    await refreshAdmin();
    vibrate(V.success);
    toast(batchId + ' ready — download the sheet to print');
    render();
  } catch (e) {
    toast('Generate failed. Check your connection.');
    vibrate(V.error); render();
  }
}

/* ---------- QR drawing (classic black on white) ---------- */
function drawQr(canvas, text, px) {
  const qr = qrcode(0, 'H');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const quiet = 4;
  const total = count + quiet * 2;
  const scale = Math.max(1, Math.floor(px / total));
  const size = total * scale;
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000000';
  for (let r = 0; r < count; r++)
    for (let c = 0; c < count; c++)
      if (qr.isDark(r, c)) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
  return canvas;
}
function downloadCanvas(canvas, filename) {
  const a = document.createElement('a');
  a.href = canvas.toDataURL('image/png');
  a.download = filename;
  a.click();
}
async function downloadQr(code) {
  try { await ensureQrLib(); } catch (e) { toast('QR library could not load. Check your connection.'); return; }
  const canvas = document.createElement('canvas');
  drawQr(canvas, cardUrl(code), 900);
  downloadCanvas(canvas, code + '-qr.png');
  toast(code + ' QR downloaded');
}
async function downloadSheet(batchId) {
  try { await ensureQrLib(); } catch (e) { toast('QR library could not load. Check your connection.'); return; }
  const cards = S.cards.filter(c => c.batchId === batchId);
  if (!cards.length) { toast('No cards in this batch'); return; }
  const cols = 4, cell = 420, labelH = 64;
  const rows = Math.ceil(cards.length / cols);
  const canvas = document.createElement('canvas');
  canvas.width = cols * cell; canvas.height = rows * (cell + labelH);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  cards.forEach((card, i) => {
    const code = card.cardId || card.id;
    const x = (i % cols) * cell, y = Math.floor(i / cols) * (cell + labelH);
    const qrCanvas = document.createElement('canvas');
    drawQr(qrCanvas, cardUrl(code), cell - 40);
    ctx.drawImage(qrCanvas, x + 20, y + 10);
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 34px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(code, x + cell / 2, y + cell + 40);
  });
  downloadCanvas(canvas, batchId + '-sheet.png');
  toast('Sheet downloaded — print it your way');
}

/* ---------- all cards ---------- */
let searchTimer = null;
function onCardSearch(v) {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { S.cardSearch = v.trim().toLowerCase(); renderCardsOnly(); }, 180);
}
function renderCardsOnly() {
  const el = $('cards-list');
  if (el) el.innerHTML = cardsListHtml();
  bindHoldButtons(); drawCardQrs();
}
function filteredCards() {
  return S.cards.filter(c => {
    if (S.cardFilter !== 'all' && cardStatus(c) !== S.cardFilter) return false;
    if (!S.cardSearch) return true;
    const biz = c.businessSlug ? bizBySlug(c.businessSlug) : null;
    const hay = ((c.cardId || c.id) + ' ' + (c.batchId || '') + ' ' + (biz ? biz.name : '')).toLowerCase();
    return hay.includes(S.cardSearch);
  });
}
function renderAllCards() {
  const filters = [['all', 'All'], ['live', 'Live'], ['free', 'Free'], ['disabled', 'Disabled']].map(([v, l]) =>
    '<button class="chip' + (S.cardFilter === v ? ' on' : '') + '" onclick="S.cardFilter=\'' + v + '\';vibrate(V.tap);render()">' + l + '</button>').join('');
  return '<div class="glass"><h2 class="section">All Cards</h2>' +
    '<p class="section-sub">Classic black-and-white QRs. Assigned cards stay locked to their business.</p>' +
    '<input class="field" placeholder="Search code, batch or business…" value="' + esc(S.cardSearch) + '" oninput="onCardSearch(this.value)" autocomplete="off" />' +
    '<div class="chips" style="justify-content:flex-start;margin:12px 0">' + filters + '</div>' +
    '<div id="cards-list">' + cardsListHtml() + '</div></div>';
}
function cardsListHtml() {
  const cards = filteredCards();
  if (!S.cards.length) return '<div class="empty"><div class="display">No cards yet</div><p>Generate a batch above to create your first cards.</p></div>';
  if (!cards.length) return '<div class="empty"><div class="display">Nothing matches</div><p>Try a different search or filter.</p></div>';
  return '<div class="card-grid">' + cards.map(cardHtml).join('') + '</div>';
}
function cardHtml(card) {
  const code = card.cardId || card.id;
  const status = cardStatus(card);
  const biz = card.businessSlug ? bizBySlug(card.businessSlug) : null;
  const pill = status === 'live' ? '<span class="pill pill-live">Live</span>'
    : status === 'free' ? '<span class="pill pill-free">Free</span>'
    : '<span class="pill pill-off">Disabled</span>';
  let assignHtml;
  if (status === 'live') {
    assignHtml = '<div class="assigned-pill" title="Locked to this business">' +
      '<span class="assigned-lock" aria-hidden="true">🔒</span>' +
      '<span class="assigned-name">' + esc(biz ? biz.name : card.businessSlug) + '</span>' +
      '<span class="assigned-tag">Assigned</span></div>';
  } else if (status === 'free') {
    assignHtml = bizOptionsSelect(card);
  } else {
    assignHtml = '<div class="assigned-pill is-off"><span class="assigned-name">Enable this card to assign it.</span></div>';
  }
  const holdBtn = status === 'disabled'
    ? '<button class="btn btn-sm card-control" onclick="setDisabled(\'' + esc(code) + '\', false)">Enable card</button>'
    : '<button class="btn btn-danger-ghost btn-sm hold-btn card-control" data-hold="' + esc(code) + '"><span class="hold-fill"></span>Hold to disable</button>';
  const dangerHtml = status === 'live'
    ? '<button class="btn btn-ghost btn-sm card-control" onclick="unassignCard(\'' + esc(code) + '\')">Unassign</button>' + holdBtn
    : holdBtn;
  return '<div class="qr-card is-' + status + '">' +
    '<div class="card-head"><span class="code">' + esc(code) + '</span>' + pill +
    '<span class="card-scans">' + (Number(card.scans) || 0) + ' scans</span></div>' +
    '<div class="card-main">' +
      '<div class="qr-box"><canvas data-qr="' + esc(code) + '" width="112" height="112"></canvas></div>' +
      '<div class="card-meta">' +
        '<div class="card-batch">' + esc(card.batchId || 'No batch') + '</div>' +
        '<div class="card-state">' + (status === 'live' ? 'Assigned & locked' : status === 'free' ? 'Free — ready to assign' : 'Disabled') + '</div>' +
      '</div>' +
    '</div>' +
    '<div class="card-assign">' + assignHtml + '</div>' +
    '<div class="link-line">' + esc(cardUrl(code)) + '</div>' +
    '<div class="card-actions">' +
      '<button class="btn btn-sm card-action-primary" onclick="writeNfc(\'' + esc(code) + '\')">Write to NFC tag</button>' +
      '<div class="card-actions-row">' +
        '<button class="btn btn-ghost btn-sm" onclick="copyText(\'' + esc(cardUrl(code)) + '\',\'Card link copied\')">Copy link</button>' +
        '<button class="btn btn-ghost btn-sm" onclick="downloadQr(\'' + esc(code) + '\')">Download QR</button>' +
      '</div>' +
    '</div>' +
    '<div class="card-danger">' + dangerHtml + '</div></div>';
}
function drawCardQrs() {
  const draw = () => document.querySelectorAll('canvas[data-qr]').forEach(cv => {
    try { drawQr(cv, cardUrl(cv.getAttribute('data-qr')), 224); } catch (e) {}
  });
  if (window.qrcode) draw(); else ensureQrLib().then(draw).catch(() => {});
}
async function setDisabled(code, disabled) {
  try {
    await db.collection('cards').doc(code).set({ disabled, updatedAt: nowIso() }, { merge: true });
    await logActivity((disabled ? 'Disabled ' : 'Enabled ') + code);
    await refreshAdmin();
    vibrate(disabled ? V.remove : V.success);
    toast(code + (disabled ? ' disabled' : ' enabled'), 'Undo', async () => {
      await db.collection('cards').doc(code).set({ disabled: !disabled, updatedAt: nowIso() }, { merge: true });
      await refreshAdmin(); render();
    });
    render();
  } catch (e) { toast('Update failed'); vibrate(V.error); }
}
function bindHoldButtons() {
  document.querySelectorAll('[data-hold]').forEach(btn => {
    const code = btn.getAttribute('data-hold');
    let timer = null;
    const start = e => {
      e.preventDefault();
      btn.classList.add('holding');
      timer = setTimeout(() => { btn.classList.remove('holding'); setDisabled(code, true); }, 1200);
    };
    const cancel = () => { clearTimeout(timer); btn.classList.remove('holding'); };
    btn.addEventListener('pointerdown', start);
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => btn.addEventListener(ev, cancel));
    btn.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && !timer) start(e); });
    btn.addEventListener('keyup', cancel);
  });
}

/* ---------- NFC ---------- */
let nfcAbort = null, nfcCancelled = false;
function nfcModal(code, statusHtml, showCancel) {
  const url = cardUrl(code);
  openModal('<div class="modal"><div class="flex"><h2 class="section" style="margin:0">Write to NFC tag</h2>' +
    '<span class="spacer"></span><button class="btn btn-ghost btn-sm" onclick="cancelNfc()">Close</button></div>' +
    '<p class="small" id="nfc-status" style="margin:14px 0">' + statusHtml + '</p>' +
    '<div class="link-line">' + esc(url) + '</div>' +
    '<div class="flex mt">' +
    '<button class="btn btn-ghost btn-sm" onclick="copyText(\'' + esc(url) + '\',\'Card link copied\')">Copy link for NFC Tools</button>' +
    (showCancel ? '<button class="btn btn-ghost btn-sm" onclick="cancelNfc()">Cancel</button>' : '') +
    '</div></div>');
}
function cancelNfc() {
  nfcCancelled = true;
  if (nfcAbort) { try { nfcAbort.abort('cancel'); } catch (e) {} }
  closeModal();
}
async function writeNfc(code) {
  const url = cardUrl(code);
  const isAndroid = /Android/i.test(navigator.userAgent);
  // 1) Browser cannot write NFC at all (iPhone Safari, Firefox, in-app browsers…)
  if (!window.isSecureContext || !('NDEFReader' in window)) {
    vibrate(V.error);
    nfcModal(code, isAndroid
      ? '⚠️ <strong>This browser cannot write NFC tags.</strong> Open this page in <strong>Chrome on Android</strong> to write the tag here, or copy the link below and paste it in the NFC Tools app.'
      : '⚠️ <strong>iPhone browsers cannot write NFC tags</strong> (Apple does not allow it). Copy the link below and paste it in the <strong>NFC Tools</strong> app — the tag will work the same after that.', false);
    return;
  }
  // 2) Permission already denied
  try {
    const perm = await navigator.permissions.query({ name: 'nfc' });
    if (perm && perm.state === 'denied') {
      vibrate(V.error);
      nfcModal(code, '⚠️ <strong>NFC permission is blocked for this site.</strong> In Chrome tap the lock icon in the address bar → Permissions → allow NFC, then try again. Or copy the link below for NFC Tools.', false);
      return;
    }
  } catch (e) { /* permissions API may not know 'nfc' — continue */ }
  // 3) Try writing, with a clear waiting state + 25s timeout
  nfcCancelled = false;
  nfcModal(code, '📶 <strong>Hold the NFC tag flat against the back of your phone</strong> and keep it there…<br><span class="muted">Make sure NFC is ON in phone Settings → Connections. Waiting up to 25 seconds.</span>', true);
  nfcAbort = new AbortController();
  const timer = setTimeout(() => { if (nfcAbort) nfcAbort.abort('timeout'); }, 25000);
  try {
    const reader = new NDEFReader();
    await reader.write({ records: [{ recordType: 'url', data: url }] }, { signal: nfcAbort.signal });
    clearTimeout(timer); nfcAbort = null;
    if (nfcCancelled) return;
    vibrate(V.success);
    nfcModal(code, '✅ <strong>Tag written for ' + esc(code) + '.</strong> Tap it with any phone to test — the TapNexa page should open.', false);
    toast('NFC tag written for ' + code);
    logActivity('Wrote NFC tag for ' + code);
  } catch (e) {
    clearTimeout(timer);
    const aborted = nfcAbort && nfcAbort.signal.aborted;
    const reason = aborted ? nfcAbort.signal.reason : null;
    nfcAbort = null;
    if (nfcCancelled || reason === 'cancel') return; // user closed it — stay closed
    vibrate(V.error);
    if (e && e.name === 'NotSupportedError') {
      nfcModal(code, '⚠️ <strong>This phone has no NFC hardware</strong> (or it is switched off). Check Settings → Connections → NFC and turn it ON. If there is no NFC option there, this phone cannot write tags — use another Android phone with NFC, or copy the link below for NFC Tools on a phone that has it.', false);
    } else if (e && e.name === 'NotAllowedError') {
      nfcModal(code, '⚠️ <strong>NFC is off or permission was denied.</strong> Turn ON NFC in Settings → Connections, allow the permission popup, and try again. Or copy the link below for NFC Tools.', false);
    } else if (reason === 'timeout' || (e && e.name === 'AbortError' && aborted)) {
      nfcModal(code, '⏱️ <strong>No tag detected in 25 seconds.</strong> The tag may be too far, on the wrong spot (usually the top-back of the phone), or this phone may not have NFC. Move the tag slowly across the back of the phone and try again, or copy the link below for NFC Tools.', false);
    } else if (e && (e.name === 'NotReadableError' || e.name === 'NetworkError' || e.name === 'InvalidStateError')) {
      nfcModal(code, '⚠️ <strong>Tag found but writing failed.</strong> Hold it flat and still against the back of the phone and try again. If it keeps failing, the tag may be locked or damaged — try another tag, or copy the link below for NFC Tools.', false);
    } else {
      nfcModal(code, '⚠️ <strong>NFC writing failed</strong>' + (e && e.name ? ' (' + esc(e.name) + ')' : '') + '. Check NFC is ON in Settings → Connections and try again, or copy the link below for NFC Tools.', false);
    }
  }
}

/* ---------- camera scan (opens directly) ---------- */
let camStream = null, camRaf = null, camBusy = false;
async function startScan() {
  if (camBusy) return;
  camBusy = true;
  vibrate(V.tap);
  openModal('<div class="modal"><div class="flex"><h2 class="section" style="margin:0">Scan a card</h2><span class="spacer"></span>' +
    '<button class="btn btn-ghost btn-sm" onclick="closeModal()">Close</button></div>' +
    '<div class="camera-stage"><video id="cam-video" playsinline muted></video>' +
    '<div class="camera-frame"></div>' +
    '<div id="cam-loading" style="position:absolute;inset:0;display:grid;place-items:center"><div class="spinner"></div></div></div>' +
    '<p class="small muted" style="text-align:center">Point the camera at the card QR code.</p>' +
    '<p class="field-error" id="cam-error" style="text-align:center"></p></div>');
  try {
    if (!('BarcodeDetector' in window)) { try { await ensureJsQr(); } catch (e) {} }
    camStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' }, audio: false,
    });
    const video = $('cam-video');
    if (!video) { stopCamera(); return; }
    video.srcObject = camStream;
    await video.play();
    video.classList.add('ready');
    const loading = $('cam-loading'); if (loading) loading.remove();
    scanLoop(video);
  } catch (e) {
    const err = $('cam-error');
    if (err) {
      err.textContent = 'Camera could not open. Allow camera permission, or enter the card code manually below.';
      err.classList.add('show');
    }
    const loading = $('cam-loading'); if (loading) loading.remove();
    vibrate(V.error);
  } finally {
    camBusy = false;
  }
}
function stopCamera() {
  if (camRaf) cancelAnimationFrame(camRaf);
  camRaf = null;
  if (camStream) { camStream.getTracks().forEach(t => t.stop()); camStream = null; }
}
function scanLoop(video) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const detector = ('BarcodeDetector' in window) ? new BarcodeDetector({ formats: ['qr_code'] }) : null;
  let done = false;
  const finish = text => {
    if (done) return;
    const code = extractCode(text);
    if (!code) return;
    done = true;
    vibrate(V.success);
    closeModal();
    showScanResult(code);
  };
  const tick = async () => {
    if (!camStream || done) return;
    try {
      if (detector) {
        const codes = await detector.detect(video);
        if (codes.length) { finish(codes[0].rawValue); return; }
      } else if (window.jsQR && video.videoWidth) {
        canvas.width = video.videoWidth; canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0);
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const found = jsQR(img.data, img.width, img.height);
        if (found) { finish(found.data); return; }
      }
    } catch (e) {}
    camRaf = requestAnimationFrame(tick);
  };
  camRaf = requestAnimationFrame(tick);
}

/* ---------- render + init ---------- */
function render() {
  document.body.dataset.screen = S.view === 'admin' ? 'admin' : 'review';
  $('app').innerHTML = S.view === 'admin' ? renderAdmin() : renderCustomer();
  if (S.view === 'admin' && S.user && !S.loading) {
    drawCardQrs();
    bindHoldButtons();
    if (S.addBizOpen) previewReviewLink();
  }
}

(function init() {
  render();
  if (auth) {
    auth.onAuthStateChanged(async user => {
      S.user = (user && (user.email || '').toLowerCase() === OWNER_EMAIL.toLowerCase()) ? user : null;
      S.authReady = true;
      if (S.view === 'admin') {
        if (S.user) {
          S.loading = true; render();
          try { await refreshAdmin(); } catch (e) { S.error = 'Could not load data. Check your connection.'; }
          S.loading = false;
        }
        render();
      }
    });
  } else { S.authReady = true; if (S.view === 'admin') render(); }
  if (isCustomerRoute) loadCustomer();
  else { S.loading = false; }
})();
