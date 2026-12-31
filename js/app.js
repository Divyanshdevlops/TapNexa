// =========================================================================
// CONFIGURATION & FIREBASE INIT
// =========================================================================
const THEME_KEY = 'tapnexa_theme_mode';
const PORTAL_SESSION_PREFIX = 'tapnexa_portal_auth_';
const DEFAULT_TAGS = ['Great Service', 'Friendly Staff', 'Fast & Clean', 'Value for Money'];


let db = null;
let auth = null;
try {
  if (typeof firebase !== 'undefined') {
    if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
    db = firebase.firestore();
    auth = firebase.auth();
  }
} catch (err) {
  console.error('Firebase init failed:', err);
}

// URL Route Params
const params = new URLSearchParams(window.location.search);
const routeCardId = (params.get('c') || '').trim();
const routeBusinessSlug = (params.get('b') || '').trim();
const routePortalSlug = (params.get('portal') || '').trim();

// App State
const state = {
  loading: true,
  loadingText: 'Loading TapNexa...',
  dbError: '',
  ownerUser: null,
  ownerAuthError: '',
  ownerConfig: { brandName: 'TapNexa' },
  activeTab: 'businesses', // businesses | cards | preview
  businesses: [],
  cards: [],
  selectedPreviewSlug: '',
  // Customer route state
  customerCard: null,
  customerBusiness: null,
  selectedTags: [...DEFAULT_TAGS.slice(0, 2)],
  selectedRating: 5,
  generatedReview: '',
  // Portal route state
  portalBusiness: null,
  portalAuthed: false,
  portalReplyInput: '',
  portalReplyTone: 'Warm & Professional',
  portalReplyOutput: '',
};

// =========================================================================
// THEME & UTILITIES
// =========================================================================
function applyTheme(theme) {
  const html = document.documentElement;
  if (theme === 'light') {
    html.classList.remove('dark');
  } else {
    html.classList.add('dark');
  }
  localStorage.setItem(THEME_KEY, theme);
}

function toggleTheme() {
  const isDark = document.documentElement.classList.contains('dark');
  applyTheme(isDark ? 'light' : 'dark');
}

(function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  applyTheme(saved === 'light' ? 'light' : 'dark');
})();

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugify(str) {
  return String(str || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function baseUrl() {
  return window.location.origin + window.location.pathname;
}

function qrImgUrl(url, size = 240) {
  return `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&margin=8&data=${encodeURIComponent(url)}`;
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  const text = document.getElementById('toast-msg');
  if (!el || !text) return;
  text.textContent = msg;
  el.classList.remove('opacity-0', 'translate-y-2');
  el.classList.add('opacity-100', 'translate-y-0');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add('opacity-0', 'translate-y-2');
    el.classList.remove('opacity-100', 'translate-y-0');
  }, 2400);
}

function setLoading(flag, text = 'Loading TapNexa...') {
  state.loading = flag;
  state.loadingText = text;
}

function formatFirestoreError(err) {
  if (!err) return 'Database error.';
  if (err.code === 'permission-denied') {
    return 'Permission denied by Firestore Security Rules. Make sure you are signed in as ' + OWNER_EMAIL + '.';
  }
  return err.message || String(err);
}

async function copyText(text, msg = 'Copied to clipboard') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(msg);
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(msg);
  }
}

function openModal(html) {
  const root = document.getElementById('modal-root');
  root.innerHTML = html;
  root.classList.remove('hidden');
  root.classList.add('flex');
}

function closeModal() {
  const root = document.getElementById('modal-root');
  root.innerHTML = '';
  root.classList.add('hidden');
  root.classList.remove('flex');
}

// =========================================================================
// REVIEW & AI REPLY GENERATORS (CLIENT-SAFE, NO EXPOSED API KEY)
// =========================================================================
function generateCustomerReviewText(biz, rating, tags) {
  const name = biz ? biz.name : 'this business';
  const city = biz && biz.city ? ` in ${biz.city}` : '';
  const cleanTags = (tags && tags.length ? tags : ['great service']).map(t => t.toLowerCase());
  const tagPhrase =
    cleanTags.length === 1
      ? cleanTags[0]
      : `${cleanTags.slice(0, -1).join(', ')} and ${cleanTags[cleanTags.length - 1]}`;

  if (rating >= 5) {
    const templates = [
      `Had an amazing experience at ${name}${city}! Really appreciated the ${tagPhrase}. Definitely recommending them to friends and family.`,
      `5 stars for ${name}! Everything stood out, especially their ${tagPhrase}. I will gladly visit again.`,
      `Loved my visit to ${name}${city}. Top-notch ${tagPhrase} from start to finish. Keep up the great work!`,
    ];
    return templates[Math.floor(Math.random() * templates.length)];
  }
  if (rating === 4) {
    return `Really good experience at ${name}${city}. Enjoyed the ${tagPhrase}. Would happily recommend giving them a try!`;
  }
  return `Visited ${name}${city} recently. Good ${tagPhrase}, with a little room to make the experience even better next time.`;
}

function generateOwnerReplyText(biz, customerReview, tone) {
  const name = biz ? biz.name : 'our team';
  const snippet = (customerReview || '').trim();
  const mentionsNegative = /bad|worst|slow|rude|disappoint|poor|dirty|overpriced|wait/i.test(snippet);

  if (mentionsNegative) {
    return `Thank you for sharing your honest feedback with ${name}. We are sorry your experience did not meet expectations. Please reach out to us directly so we can make this right for you.`;
  }
  if (tone === 'Short & Crisp') {
    return `Thank you so much for visiting ${name}! We appreciate your support and hope to see you again soon.`;
  }
  if (tone === 'Friendly & Casual') {
    return `Thanks a ton for the kind words! So glad you had a great time at ${name}. Can't wait to welcome you back soon!`;
  }
  return `Thank you for taking the time to review ${name}! We truly appreciate your kind words and are thrilled you had a great experience. Looking forward to serving you again soon.`;
}

// =========================================================================
// ROUTE LOADERS
// =========================================================================
async function loadCustomerRoute() {
  if (!db) {
    state.dbError = 'Firebase SDK could not initialize.';
    state.loading = false;
    render();
    return;
  }
  try {
    let slug = routeBusinessSlug;
    if (routeCardId) {
      const cardRef = db.collection('cards').doc(routeCardId);
      const cardDoc = await cardRef.get();
      if (!cardDoc.exists) {
        state.customerCard = null;
        state.customerBusiness = null;
        state.loading = false;
        render();
        return;
      }
      state.customerCard = { id: cardDoc.id, ...cardDoc.data() };
      slug = state.customerCard.businessSlug || '';
    }

    if (slug) {
      const bizDoc = await db.collection('businesses').doc(slug).get();
      if (bizDoc.exists) {
        state.customerBusiness = { id: bizDoc.id, ...bizDoc.data() };
        const bizTags = Array.isArray(state.customerBusiness.tags) && state.customerBusiness.tags.length
          ? state.customerBusiness.tags
          : DEFAULT_TAGS;
        state.selectedTags = bizTags.slice(0, 2);
        state.generatedReview = generateCustomerReviewText(
          state.customerBusiness,
          state.selectedRating,
          state.selectedTags
        );
      }
    }
  } catch (err) {
    state.dbError = formatFirestoreError(err);
  } finally {
    state.loading = false;
    render();
  }
}

async function loadPortalRoute() {
  if (!db) {
    state.dbError = 'Firebase SDK could not initialize.';
    state.loading = false;
    render();
    return;
  }
  try {
    const bizDoc = await db.collection('businesses').doc(routePortalSlug).get();
    if (bizDoc.exists) {
      state.portalBusiness = { id: bizDoc.id, ...bizDoc.data() };
      const saved = sessionStorage.getItem(PORTAL_SESSION_PREFIX + routePortalSlug);
      if (!state.portalBusiness.portalPasscode || saved === '1') {
        state.portalAuthed = true;
      }
    }
  } catch (err) {
    state.dbError = formatFirestoreError(err);
  } finally {
    state.loading = false;
    render();
  }
}

async function refreshOwnerData() {
  if (!db || !state.ownerUser) return;
  try {
    const [bizSnap, cardSnap] = await Promise.all([
      db.collection('businesses').get(),
      db.collection('cards').get(),
    ]);
    state.businesses = bizSnap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    state.cards = cardSnap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.cardId || a.id).localeCompare(b.cardId || b.id));
    if (!state.selectedPreviewSlug && state.businesses.length) {
      state.selectedPreviewSlug = state.businesses[0].slug || state.businesses[0].id;
    }
    state.dbError = '';
  } catch (err) {
    state.dbError = formatFirestoreError(err);
  }
}

async function loadOwnerRoute() {
  if (!auth) {
    state.dbError = 'Firebase Auth SDK could not initialize. Check your internet connection.';
    state.loading = false;
    render();
    return;
  }
  auth.onAuthStateChanged(async (user) => {
    if (user && (user.email || '').toLowerCase() === OWNER_EMAIL.toLowerCase()) {
      state.ownerUser = user;
      state.ownerAuthError = '';
      try {
        const ownerDoc = await db.collection('config').doc('owner').get();
        if (ownerDoc.exists && ownerDoc.data().brandName) {
          state.ownerConfig = ownerDoc.data();
        }
      } catch (e) {
        // Optional config doc
      }
      await refreshOwnerData();
    } else if (user) {
      state.ownerAuthError = 'Access denied. Only ' + OWNER_EMAIL + ' is authorized.';
      await auth.signOut().catch(() => {});
      state.ownerUser = null;
    } else {
      state.ownerUser = null;
    }
    state.loading = false;
    render();
  });
}

// =========================================================================
// OWNER AUTH ACTIONS
// =========================================================================
async function handleOwnerLogin(e) {
  e.preventDefault();
  const email = (document.getElementById('login-email').value || '').trim();
  const pw = document.getElementById('login-pw').value || '';
  if (!email || !pw) {
    showToast('Enter your email and password');
    return;
  }
  if (email.toLowerCase() !== OWNER_EMAIL.toLowerCase()) {
    state.ownerAuthError = 'Unauthorized email. Please sign in with ' + OWNER_EMAIL + '.';
    render();
    return;
  }
  setLoading(true, 'Signing in...');
  state.ownerAuthError = '';
  render();
  try {
    const cred = await auth.signInWithEmailAndPassword(email, pw);
    state.ownerUser = cred.user;
    state.dbError = '';
    await refreshOwnerData();
    showToast('Welcome back!');
  } catch (err) {
    const code = (err && err.code) || '';
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      state.ownerAuthError = 'Incorrect email or password. Please try again.';
    } else if (code === 'auth/too-many-requests') {
      state.ownerAuthError = 'Too many failed attempts. Please wait a minute and try again.';
    } else {
      state.ownerAuthError = (err && err.message) ? err.message : 'Sign-in failed.';
    }
    showToast('Sign-in failed');
  } finally {
    setLoading(false);
    render();
  }
}

async function logoutOwner() {
  try {
    if (auth) await auth.signOut();
  } catch (e) {}
  state.ownerUser = null;
  state.businesses = [];
  state.cards = [];
  state.ownerAuthError = '';
  render();
  showToast('Signed out');
}

// =========================================================================
// OWNER CRUD: BUSINESSES
// =========================================================================
function openBusinessModal(editSlug = '') {
  const biz = editSlug ? state.businesses.find(b => (b.slug || b.id) === editSlug) : null;
  const tagsStr = biz && Array.isArray(biz.tags) ? biz.tags.join(', ') : DEFAULT_TAGS.join(', ');
  openModal(`
    <div class="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl animate-fade-up">
      <div class="flex items-center justify-between mb-4">
        <h3 class="text-lg font-bold">${biz ? 'Edit Business' : 'Add Business'}</h3>
        <button onclick="closeModal()" class="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">✕</button>
      </div>
      <form onsubmit="saveBusiness(event, '${escapeHtml(editSlug)}')" class="space-y-3.5 text-sm">
        <div>
          <label class="block text-xs font-medium mb-1 text-slate-500 dark:text-slate-400">Business Name *</label>
          <input id="biz-name" required value="${escapeHtml(biz ? biz.name : '')}" placeholder="e.g.Brew & Bite Cafe"
            class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-medium mb-1 text-slate-500 dark:text-slate-400">URL Slug ${biz ? '(locked)' : '(auto if blank)'}</label>
            <input id="biz-slug" ${biz ? 'readonly' : ''} value="${escapeHtml(biz ? (biz.slug || biz.id) : '')}" placeholder="brew-and-bite"
              class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 ${biz ? 'opacity-60' : ''} focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
          <div>
            <label class="block text-xs font-medium mb-1 text-slate-500 dark:text-slate-400">City / Area</label>
            <input id="biz-city" value="${escapeHtml(biz ? biz.city : '')}" placeholder="e.g. Gurugram"
              class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
        </div>
        <div>
          <label class="block text-xs font-medium mb-1 text-slate-500 dark:text-slate-400">Google Review Link *</label>
          <input id="biz-google" type="url" required value="${escapeHtml(biz ? biz.googleReviewUrl : '')}" placeholder="https://g.page/r/..."
            class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-medium mb-1 text-slate-500 dark:text-slate-400">Instagram URL</label>
            <input id="biz-ig" value="${escapeHtml(biz ? biz.instagramUrl : '')}" placeholder="https://instagram.com/..."
              class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
          <div>
            <label class="block text-xs font-medium mb-1 text-slate-500 dark:text-slate-400">WhatsApp Number</label>
            <input id="biz-wa" value="${escapeHtml(biz ? biz.whatsappNumber : '')}" placeholder="919876543210"
              class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-medium mb-1 text-slate-500 dark:text-slate-400">Website URL</label>
            <input id="biz-web" value="${escapeHtml(biz ? biz.websiteUrl : '')}" placeholder="https://..."
              class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
          <div>
            <label class="block text-xs font-medium mb-1 text-slate-500 dark:text-slate-400">Client Portal Passcode</label>
            <input id="biz-pass" value="${escapeHtml(biz ? biz.portalPasscode : '')}" placeholder="Optional PIN"
              class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
        </div>
        <div>
          <label class="block text-xs font-medium mb-1 text-slate-500 dark:text-slate-400">Review Highlight Tags (comma separated)</label>
          <input id="biz-tags" value="${escapeHtml(tagsStr)}"
            class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        <div class="flex justify-end gap-2 pt-3">
          <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium">Cancel</button>
          <button type="submit" class="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold shadow-sm">${biz ? 'Save Changes' : 'Create Business'}</button>
        </div>
      </form>
    </div>
  `);
}

async function saveBusiness(e, editSlug) {
  e.preventDefault();
  const name = document.getElementById('biz-name').value.trim();
  const rawSlug = document.getElementById('biz-slug').value.trim();
  const slug = editSlug || slugify(rawSlug || name);
  if (!slug) {
    showToast('Enter a valid business name or slug');
    return;
  }
  const tags = document.getElementById('biz-tags').value
    .split(',')
    .map(t => t.trim())
    .filter(Boolean);

  const data = {
    name,
    slug,
    city: document.getElementById('biz-city').value.trim(),
    googleReviewUrl: document.getElementById('biz-google').value.trim(),
    instagramUrl: document.getElementById('biz-ig').value.trim(),
    whatsappNumber: document.getElementById('biz-wa').value.trim().replace(/[^0-9]/g, ''),
    websiteUrl: document.getElementById('biz-web').value.trim(),
    portalPasscode: document.getElementById('biz-pass').value.trim(),
    tags: tags.length ? tags : DEFAULT_TAGS,
    updatedAt: new Date().toISOString(),
  };
  if (!editSlug) data.createdAt = data.updatedAt;

  try {
    await db.collection('businesses').doc(slug).set(data, { merge: true });
    closeModal();
    await refreshOwnerData();
    state.selectedPreviewSlug = slug;
    render();
    showToast(editSlug ? 'Business updated' : 'Business created');
  } catch (err) {
    state.dbError = formatFirestoreError(err);
    showToast('Save failed');
    render();
  }
}

async function deleteBusiness(slug) {
  if (!confirm(`Delete business "${slug}"? Assigned cards will become unassigned.`)) return;
  try {
    await db.collection('businesses').doc(slug).delete();
    await refreshOwnerData();
    if (state.selectedPreviewSlug === slug) {
      state.selectedPreviewSlug = state.businesses[0] ? state.businesses[0].slug : '';
    }
    render();
    showToast('Business deleted');
  } catch (err) {
    state.dbError = formatFirestoreError(err);
    render();
  }
}

// =========================================================================
// OWNER CRUD: DYNAMIC QR / NFC CARDS
// =========================================================================
function openCardModal() {
  const bizOptions = state.businesses
    .map(b => `<option value="${escapeHtml(b.slug || b.id)}">${escapeHtml(b.name)}</option>`)
    .join('');
  openModal(`
    <div class="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl animate-fade-up">
      <div class="flex items-center justify-between mb-4">
        <h3 class="text-lg font-bold">New Dynamic QR / NFC Card</h3>
        <button onclick="closeModal()" class="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">✕</button>
      </div>
      <form onsubmit="saveNewCard(event)" class="space-y-3.5 text-sm">
        <div>
          <label class="block text-xs font-medium mb-1 text-slate-500 dark:text-slate-400">Card ID *</label>
          <input id="card-id" required placeholder="e.g. TNX-001"
            class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 uppercase focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        <div>
          <label class="block text-xs font-medium mb-1 text-slate-500 dark:text-slate-400">Assign to Business (optional)</label>
          <select id="card-biz" class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500">
            <option value="">— Unassigned —</option>
            ${bizOptions}
          </select>
        </div>
        <div>
          <label class="block text-xs font-medium mb-1 text-slate-500 dark:text-slate-400">Label / Table Note</label>
          <input id="card-label" placeholder="e.g. Front Counter Standee"
            class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium">Cancel</button>
          <button type="submit" class="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold">Create Card</button>
        </div>
      </form>
    </div>
  `);
}

async function saveNewCard(e) {
  e.preventDefault();
  const cardId = document.getElementById('card-id').value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const businessSlug = document.getElementById('card-biz').value.trim();
  const label = document.getElementById('card-label').value.trim();
  if (!cardId) {
    showToast('Enter a valid Card ID');
    return;
  }
  const now = new Date().toISOString();
  try {
    await db.collection('cards').doc(cardId).set({
      cardId,
      businessSlug,
      label,
      createdAt: now,
      updatedAt: now,
    });
    closeModal();
    await refreshOwnerData();
    render();
    showToast(`Card ${cardId} created`);
  } catch (err) {
    state.dbError = formatFirestoreError(err);
    render();
  }
}

async function assignCard(cardId, businessSlug) {
  try {
    await db.collection('cards').doc(cardId).set({
      businessSlug: businessSlug || '',
      updatedAt: new Date().toISOString(),
    }, { merge: true });
    await refreshOwnerData();
    render();
    showToast(businessSlug ? `${cardId} assigned` : `${cardId} unassigned`);
  } catch (err) {
    state.dbError = formatFirestoreError(err);
    render();
  }
}

async function deleteCard(cardId) {
  if (!confirm(`Delete card ${cardId}?`)) return;
  try {
    await db.collection('cards').doc(cardId).delete();
    await refreshOwnerData();
    render();
    showToast(`Card ${cardId} deleted`);
  } catch (err) {
    state.dbError = formatFirestoreError(err);
    render();
  }
}

function openQrModal(title, url) {
  openModal(`
    <div class="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl text-center animate-fade-up">
      <div class="flex items-center justify-between mb-3">
        <h3 class="text-base font-bold truncate">${escapeHtml(title)}</h3>
        <button onclick="closeModal()" class="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">✕</button>
      </div>
      <div class="inline-block p-3 rounded-2xl bg-white shadow-inner border border-slate-200 my-2">
        <img src="${qrImgUrl(url, 260)}" alt="QR Code" class="w-52 h-52 object-contain" />
      </div>
      <p class="text-xs text-slate-500 dark:text-slate-400 break-all mt-2 mb-4">${escapeHtml(url)}</p>
      <div class="flex gap-2 justify-center">
        <button onclick="copyText('${escapeHtml(url)}', 'Link copied')" class="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold">Copy Link</button>
        <a href="${qrImgUrl(url, 600)}" target="_blank" rel="noopener" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold">Open HD QR</a>
      </div>
    </div>
  `);
}

// =========================================================================
// CUSTOMER VIEW INTERACTIONS
// =========================================================================
function setCustomerRating(n) {
  state.selectedRating = n;
  state.generatedReview = generateCustomerReviewText(state.customerBusiness, state.selectedRating, state.selectedTags);
  render();
}

function toggleCustomerTag(tag) {
  if (state.selectedTags.includes(tag)) {
    state.selectedTags = state.selectedTags.filter(t => t !== tag);
  } else {
    state.selectedTags = [...state.selectedTags, tag];
  }
  state.generatedReview = generateCustomerReviewText(state.customerBusiness, state.selectedRating, state.selectedTags);
  render();
}

function regenerateReview() {
  state.generatedReview = generateCustomerReviewText(state.customerBusiness, state.selectedRating, state.selectedTags);
  render();
  showToast('Fresh review generated');
}

async function copyAndGoToGoogle() {
  const box = document.getElementById('review-text-box');
  const text = box ? box.value : state.generatedReview;
  await copyText(text, 'Review copied! Paste it on Google');
  const biz = state.customerBusiness;
  if (biz && biz.googleReviewUrl) {
    setTimeout(() => {
      window.open(biz.googleReviewUrl, '_blank', 'noopener');
    }, 450);
  }
}

// =========================================================================
// PORTAL VIEW INTERACTIONS
// =========================================================================
function handlePortalLogin(e) {
  e.preventDefault();
  const input = (document.getElementById('portal-pass-input').value || '').trim();
  const biz = state.portalBusiness;
  if (biz && input === biz.portalPasscode) {
    sessionStorage.setItem(PORTAL_SESSION_PREFIX + routePortalSlug, '1');
    state.portalAuthed = true;
    render();
  } else {
    showToast('Incorrect passcode');
  }
}

function handleGenerateReply() {
  const input = document.getElementById('portal-review-input').value;
  const tone = document.getElementById('portal-tone-select').value;
  state.portalReplyInput = input;
  state.portalReplyTone = tone;
  state.portalReplyOutput = generateOwnerReplyText(state.portalBusiness, input, tone);
  render();
}

// =========================================================================
// RENDER HELPERS
// =========================================================================
function renderErrorBanner() {
  if (!state.dbError) return '';
  return `
    <div class="mb-4 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs sm:text-sm">
      ${escapeHtml(state.dbError)}
    </div>
  `;
}

function renderThemeToggle() {
  return `
    <button onclick="toggleTheme()" title="Toggle Light/Dark Mode"
      class="p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 hover:bg-slate-100 dark:hover:bg-slate-800 transition text-sm">
      <span class="dark:hidden">🌙</span>
      <span class="hidden dark:inline">☀️</span>
    </button>
  `;
}

function renderMobileCardContent(biz) {
  if (!biz) {
    return `<div class="p-6 text-center text-sm text-slate-500">Select a business to preview its NFC/QR card.</div>`;
  }
  const tags = Array.isArray(biz.tags) && biz.tags.length ? biz.tags : DEFAULT_TAGS;
  const reviewPreview = generateCustomerReviewText(biz, 5, tags.slice(0, 2));
  return `
    <div class="p-5 space-y-4">
      <div class="text-center">
        <div class="w-12 h-12 mx-auto rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white font-display font-bold flex items-center justify-center text-lg shadow-lg">
          ${escapeHtml((biz.name || 'T').slice(0, 1).toUpperCase())}
        </div>
        <h4 class="mt-2.5 font-display font-bold text-base">${escapeHtml(biz.name)}</h4>
        ${biz.city ? `<p class="text-xs text-slate-500 dark:text-slate-400">${escapeHtml(biz.city)}</p>` : ''}
      </div>
      <div class="flex justify-center gap-1 text-amber-400 text-xl">★★★★★</div>
      <div class="flex flex-wrap gap-1.5 justify-center">
        ${tags.slice(0, 4).map((t, i) => `
          <span class="px-2.5 py-1 rounded-full text-[11px] font-medium border ${i < 2 ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'}">${escapeHtml(t)}</span>
        `).join('')}
      </div>
      <div class="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/80 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
        ${escapeHtml(reviewPreview)}
      </div>
      <div class="py-2.5 rounded-xl bg-indigo-600 text-white text-center text-xs font-semibold">
        Copy &amp; Post on Google
      </div>
      <div class="grid grid-cols-3 gap-2 text-[11px] text-center font-medium">
        ${biz.instagramUrl ? `<div class="py-2 rounded-lg bg-slate-100 dark:bg-slate-800">Instagram</div>` : ''}
        ${biz.whatsappNumber ? `<div class="py-2 rounded-lg bg-slate-100 dark:bg-slate-800">WhatsApp</div>` : ''}
        ${biz.websiteUrl ? `<div class="py-2 rounded-lg bg-slate-100 dark:bg-slate-800">Website</div>` : ''}
      </div>
    </div>
  `;
}

// =========================================================================
// MAIN VIEWS
// =========================================================================
function renderLoading() {
  return `
    <div class="min-h-screen flex flex-col items-center justify-center p-6">
      <div class="w-10 h-10 rounded-full border-4 border-indigo-500/30 border-t-indigo-500 animate-spin mb-3"></div>
      <p class="text-sm text-slate-500 dark:text-slate-400">${escapeHtml(state.loadingText)}</p>
    </div>
  `;
}

function renderOwnerLogin() {
  const brand = (state.ownerConfig && state.ownerConfig.brandName) ? state.ownerConfig.brandName : 'TapNexa';
  return `
    <div class="min-h-screen flex flex-col items-center justify-center p-5 relative">
      <div class="absolute top-4 right-4">${renderThemeToggle()}</div>
      <div class="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-7 shadow-xl animate-fade-up">
        ${renderErrorBanner()}
        <div class="flex items-center gap-3 mb-5">
          <div class="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white font-display font-extrabold text-lg flex items-center justify-center shadow-lg">T</div>
          <div>
            <h1 class="text-xl font-bold tracking-tight">${escapeHtml(brand)} Admin</h1>
            <p class="text-xs text-slate-500 dark:text-slate-400">Owner portal secured by Firebase Auth</p>
          </div>
        </div>

        ${state.ownerAuthError ? `
          <div class="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs">
            ${escapeHtml(state.ownerAuthError)}
          </div>
        ` : ''}

        <form onsubmit="handleOwnerLogin(event)" class="space-y-4">
          <div>
            <label class="block text-xs font-medium mb-1.5 text-slate-600 dark:text-slate-400">Owner Email</label>
            <input id="login-email" type="email" required value="${escapeHtml(OWNER_EMAIL)}"
              class="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
          <div>
            <label class="block text-xs font-medium mb-1.5 text-slate-600 dark:text-slate-400">Password</label>
            <input id="login-pw" type="password" required placeholder="Enter your Firebase password"
              class="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
          <button type="submit" class="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm shadow-md transition">
            Sign In
          </button>
        </form>
      </div>
    </div>
  `;
}

function renderOwnerDashboard() {
  const brand = (state.ownerConfig && state.ownerConfig.brandName) ? state.ownerConfig.brandName : 'TapNexa';
  const previewBiz = state.businesses.find(b => (b.slug || b.id) === state.selectedPreviewSlug) || state.businesses[0] || null;

  return `
    <header class="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-950/80 glass">
      <div class="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
        <div class="flex items-center gap-2.5">
          <div class="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white font-display font-bold flex items-center justify-center shadow">T</div>
          <div>
            <div class="font-display font-bold text-sm leading-tight">${escapeHtml(brand)}</div>
            <div class="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">● Firebase Synced</div>
          </div>
        </div>
        <div class="flex items-center gap-2">
          ${renderThemeToggle()}
          <button onclick="logoutOwner()" class="px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
            Sign Out
          </button>
        </div>
      </div>
    </header>

    <main class="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 flex-1 animate-fade-up">
      ${renderErrorBanner()}

      <!-- Stats -->
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-6">
        <div class="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div class="text-xs text-slate-500 dark:text-slate-400">Businesses</div>
          <div class="text-2xl font-display font-bold mt-1">${state.businesses.length}</div>
        </div>
        <div class="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div class="text-xs text-slate-500 dark:text-slate-400">Dynamic QR Cards</div>
          <div class="text-2xl font-display font-bold mt-1">${state.cards.length}</div>
        </div>
        <div class="col-span-2 sm:col-span-1 p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div class="text-xs text-slate-500 dark:text-slate-400">Owner Account</div>
          <div class="text-xs font-semibold truncate mt-2 text-indigo-600 dark:text-indigo-400">${escapeHtml(OWNER_EMAIL)}</div>
        </div>
      </div>

      <!-- Tabs -->
      <div class="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div class="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold">
          <button onclick="state.activeTab='businesses';render()" class="px-4 py-2 rounded-lg transition ${state.activeTab === 'businesses' ? 'bg-white dark:bg-slate-800 shadow text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'}">Businesses</button>
          <button onclick="state.activeTab='cards';render()" class="px-4 py-2 rounded-lg transition ${state.activeTab === 'cards' ? 'bg-white dark:bg-slate-800 shadow text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'}">Dynamic QRs &amp; Cards</button>
          <button onclick="state.activeTab='preview';render()" class="px-4 py-2 rounded-lg transition ${state.activeTab === 'preview' ? 'bg-white dark:bg-slate-800 shadow text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'}">Live Preview</button>
        </div>
        <div class="flex gap-2">
          <button onclick="openCardModal()" class="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold">+ New Card</button>
          <button onclick="openBusinessModal()" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-sm">+ Add Business</button>
        </div>
      </div>

      ${state.activeTab === 'businesses' ? renderBusinessesTab() : ''}
      ${state.activeTab === 'cards' ? renderCardsTab() : ''}
      ${state.activeTab === 'preview' ? renderPreviewTab(previewBiz) : ''}
    </main>
  `;
}

function renderBusinessesTab() {
  if (!state.businesses.length) {
    return `
      <div class="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 p-10 text-center bg-white/50 dark:bg-slate-900/40">
        <h3 class="font-display font-bold text-base mb-1">No businesses yet</h3>
        <p class="text-xs text-slate-500 dark:text-slate-400 mb-4">Add your first client business to generate review links and QR cards.</p>
        <button onclick="openBusinessModal()" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold">+ Add Business</button>
      </div>
    `;
  }
  return `
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      ${state.businesses.map(biz => {
        const slug = biz.slug || biz.id;
        const custUrl = `${baseUrl()}?b=${encodeURIComponent(slug)}`;
        const portalUrl = `${baseUrl()}?portal=${encodeURIComponent(slug)}`;
        return `
          <div class="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4">
            <div class="flex items-start justify-between gap-3">
              <div>
                <h3 class="font-display font-bold text-base">${escapeHtml(biz.name)}</h3>
                <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">${escapeHtml(slug)}${biz.city ? ' · ' + escapeHtml(biz.city) : ''}</p>
              </div>
              <div class="flex gap-1.5">
                <button onclick="openBusinessModal('${escapeHtml(slug)}')" class="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700">Edit</button>
                <button onclick="deleteBusiness('${escapeHtml(slug)}')" class="px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-500 hover:bg-rose-500/10">Delete</button>
              </div>
            </div>
            <div class="flex flex-wrap gap-2 text-xs">
              <button onclick="copyText('${escapeHtml(custUrl)}', 'Customer link copied')" class="px-3 py-1.5 rounded-lg bg-indigo-600/10 text-indigo-600 dark:text-indigo-400 font-semibold hover:bg-indigo-600/20">Copy Review Link</button>
              <button onclick="openQrModal('${escapeHtml(biz.name)}', '${escapeHtml(custUrl)}')" class="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-medium hover:bg-slate-200 dark:hover:bg-slate-700">QR Code</button>
              <button onclick="copyText('${escapeHtml(portalUrl)}', 'Client portal link copied')" class="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-medium hover:bg-slate-200 dark:hover:bg-slate-700">Portal Link</button>
              <a href="${escapeHtml(custUrl)}" target="_blank" rel="noopener" class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-medium hover:bg-slate-100 dark:hover:bg-slate-800">Open ↗</a>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderCardsTab() {
  if (!state.cards.length) {
    return `
      <div class="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 p-10 text-center bg-white/50 dark:bg-slate-900/40">
        <h3 class="font-display font-bold text-base mb-1">No Dynamic QR cards yet</h3>
        <p class="text-xs text-slate-500 dark:text-slate-400 mb-4">Create reusable card IDs (like TNX-001) to assign or reassign to any business anytime.</p>
        <button onclick="openCardModal()" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold">+ Create Card</button>
      </div>
    `;
  }
  return `
    <div class="space-y-3">
      ${state.cards.map(card => {
        const cardId = card.cardId || card.id;
        const cardUrl = `${baseUrl()}?c=${encodeURIComponent(cardId)}`;
        return `
          <div class="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div class="flex items-center gap-2">
                <span class="font-display font-bold text-sm">${escapeHtml(cardId)}</span>
                ${card.label ? `<span class="text-xs text-slate-500 dark:text-slate-400">· ${escapeHtml(card.label)}</span>` : ''}
              </div>
              <div class="text-xs text-slate-500 dark:text-slate-400 break-all mt-0.5">${escapeHtml(cardUrl)}</div>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <select onchange="assignCard('${escapeHtml(cardId)}', this.value)"
                class="px-3 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <option value="">— Unassigned —</option>
                ${state.businesses.map(b => {
                  const s = b.slug || b.id;
                  return `<option value="${escapeHtml(s)}" ${card.businessSlug === s ? 'selected' : ''}>${escapeHtml(b.name)}</option>`;
                }).join('')}
              </select>
              <button onclick="openQrModal('Card ${escapeHtml(cardId)}', '${escapeHtml(cardUrl)}')" class="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700">QR</button>
              <button onclick="copyText('${escapeHtml(cardUrl)}', 'Card link copied')" class="px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600/10 text-indigo-600 dark:text-indigo-400">Copy</button>
              <button onclick="deleteCard('${escapeHtml(cardId)}')" class="px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-500 hover:bg-rose-500/10">Delete</button>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderPreviewTab(previewBiz) {
  return `
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
      <div class="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <h3 class="font-display font-bold text-base">Live Mobile Card Preview</h3>
        <p class="text-xs text-slate-500 dark:text-slate-400">See how your customer's phone screen looks when they tap the NFC card or scan the QR code.</p>
        <select onchange="state.selectedPreviewSlug=this.value;render()"
          class="w-full px-3.5 py-2.5 rounded-xl text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
          ${state.businesses.length
            ? state.businesses.map(b => `<option value="${escapeHtml(b.slug || b.id)}" ${(b.slug || b.id) === state.selectedPreviewSlug ? 'selected' : ''}>${escapeHtml(b.name)}</option>`).join('')
            : `<option value="">No businesses added yet</option>`}
        </select>
      </div>
      <div class="flex justify-center">
        <div class="w-[300px] rounded-[2.25rem] border-[8px] border-slate-800 dark:border-slate-700 bg-white dark:bg-slate-950 shadow-2xl overflow-hidden">
          <div class="h-5 w-28 mx-auto mt-2 rounded-full bg-slate-800 dark:bg-slate-700"></div>
          ${renderMobileCardContent(previewBiz)}
        </div>
      </div>
    </div>
  `;
}

function renderCustomerView() {
  const biz = state.customerBusiness;
  if (state.dbError) {
    return `<div class="min-h-screen flex items-center justify-center p-6"><div class="max-w-sm w-full">${renderErrorBanner()}</div></div>`;
  }
  if (!biz) {
    return `
      <div class="min-h-screen flex items-center justify-center p-6 text-center">
        <div class="max-w-sm w-full p-7 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg">
          <h1 class="font-display font-bold text-lg mb-2">Card Not Assigned Yet</h1>
          <p class="text-xs text-slate-500 dark:text-slate-400">
            ${routeCardId ? `Card <strong>${escapeHtml(routeCardId)}</strong> is not linked to a business yet.` : 'No business found for this link.'}
          </p>
        </div>
      </div>
    `;
  }
  const tags = Array.isArray(biz.tags) && biz.tags.length ? biz.tags : DEFAULT_TAGS;
  return `
    <div class="min-h-screen flex flex-col items-center justify-center p-4 sm:p-6 relative">
      <div class="absolute top-4 right-4">${renderThemeToggle()}</div>
      <div class="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl animate-fade-up space-y-5">
        <div class="text-center">
          <div class="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white font-display font-extrabold text-2xl flex items-center justify-center shadow-lg">
            ${escapeHtml((biz.name || 'T').slice(0, 1).toUpperCase())}
          </div>
          <h1 class="mt-3 font-display font-bold text-xl">${escapeHtml(biz.name)}</h1>
          ${biz.city ? `<p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">${escapeHtml(biz.city)}</p>` : ''}
        </div>

        <!-- Star Selector -->
        <div class="text-center">
          <p class="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">How was your experience?</p>
          <div class="inline-flex gap-1.5 text-3xl">
            ${[1, 2, 3, 4, 5].map(n => `
              <button onclick="setCustomerRating(${n})" class="transition transform hover:scale-110 ${n <= state.selectedRating ? 'text-amber-400' : 'text-slate-300 dark:text-slate-700'}">★</button>
            `).join('')}
          </div>
        </div>

        <!-- Highlight Tags -->
        <div class="flex flex-wrap justify-center gap-2">
          ${tags.map(tag => {
            const active = state.selectedTags.includes(tag);
            return `
              <button onclick="toggleCustomerTag('${escapeHtml(tag)}')"
                class="px-3 py-1.5 rounded-full text-xs font-medium border transition ${active ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}">
                ${escapeHtml(tag)}
              </button>
            `;
          }).join('')}
        </div>

        <!-- Review Box -->
        <div>
          <div class="flex items-center justify-between mb-1.5">
            <span class="text-xs font-medium text-slate-500 dark:text-slate-400">Suggested review (edit if you like)</span>
            <button onclick="regenerateReview()" class="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">↻ Regenerate</button>
          </div>
          <textarea id="review-text-box" rows="4"
            class="w-full p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500">${escapeHtml(state.generatedReview)}</textarea>
        </div>

        <button onclick="copyAndGoToGoogle()"
          class="w-full py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm shadow-md transition">
          Copy Review &amp; Post on Google ↗
        </button>
        <p class="text-[11px] text-center text-slate-400">By posting, you confirm this review reflects your genuine experience and agree to our <a href="terms.html" class="underline">Terms</a> and <a href="privacy.html" class="underline">Privacy Policy</a>. TapNexa does not collect your name or phone number.</p>

        <!-- Social Links -->
        ${(biz.instagramUrl || biz.whatsappNumber || biz.websiteUrl) ? `
          <div class="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-2 text-xs font-semibold text-center">
            ${biz.instagramUrl ? `<a href="${escapeHtml(biz.instagramUrl)}" target="_blank" rel="noopener" class="py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition">Instagram</a>` : ''}
            ${biz.whatsappNumber ? `<a href="https://wa.me/${escapeHtml(biz.whatsappNumber)}" target="_blank" rel="noopener" class="py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition">WhatsApp</a>` : ''}
            ${biz.websiteUrl ? `<a href="${escapeHtml(biz.websiteUrl)}" target="_blank" rel="noopener" class="py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition">Website</a>` : ''}
          </div>
        ` : ''}
      </div>
      <p class="mt-4 text-[11px] text-slate-400">Powered by TapNexa · <a href="privacy.html" class="underline">Privacy</a> · <a href="terms.html" class="underline">Terms</a></p>
    </div>
  `;
}

function renderPortalView() {
  const biz = state.portalBusiness;
  if (!biz) {
    return `
      <div class="min-h-screen flex items-center justify-center p-6 text-center">
        <div class="max-w-sm w-full p-7 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <h1 class="font-display font-bold text-lg">Portal Not Found</h1>
          <p class="text-xs text-slate-500 mt-1">Check the business portal link and try again.</p>
        </div>
      </div>
    `;
  }
  if (!state.portalAuthed) {
    return `
      <div class="min-h-screen flex items-center justify-center p-5 relative">
        <div class="absolute top-4 right-4">${renderThemeToggle()}</div>
        <div class="w-full max-w-sm rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-7 shadow-xl">
          <h1 class="font-display font-bold text-lg mb-1">${escapeHtml(biz.name)} Portal</h1>
          <p class="text-xs text-slate-500 dark:text-slate-400 mb-5">Enter your passcode to open your review reply assistant.</p>
          <form onsubmit="handlePortalLogin(event)" class="space-y-3">
            <input id="portal-pass-input" type="password" required placeholder="Enter passcode"
              class="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm" />
            <button type="submit" class="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm">Unlock Portal</button>
          </form>
        </div>
      </div>
    `;
  }
  const reviewLink = `${baseUrl()}?b=${encodeURIComponent(biz.slug || biz.id)}`;
  return `
    <div class="min-h-screen p-4 sm:p-6 max-w-3xl mx-auto space-y-5 animate-fade-up">
      <div class="flex items-center justify-between">
        <div>
          <h1 class="font-display font-bold text-xl">${escapeHtml(biz.name)}</h1>
          <p class="text-xs text-slate-500 dark:text-slate-400">Client Review Portal</p>
        </div>
        ${renderThemeToggle()}
      </div>

      <div class="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div class="text-xs break-all text-slate-600 dark:text-slate-300"><strong>Your Review Link:</strong> ${escapeHtml(reviewLink)}</div>
        <button onclick="copyText('${escapeHtml(reviewLink)}', 'Link copied')" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold">Copy Link</button>
      </div>

      <div class="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <h2 class="font-display font-bold text-base">Quick Review Reply Assistant</h2>
        <textarea id="portal-review-input" rows="3" placeholder="Paste a customer's Google review here..."
          class="w-full p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm">${escapeHtml(state.portalReplyInput)}</textarea>
        <div class="flex flex-wrap gap-2">
          <select id="portal-tone-select" class="px-3.5 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <option ${state.portalReplyTone === 'Warm & Professional' ? 'selected' : ''}>Warm & Professional</option>
            <option ${state.portalReplyTone === 'Friendly & Casual' ? 'selected' : ''}>Friendly & Casual</option>
            <option ${state.portalReplyTone === 'Short & Crisp' ? 'selected' : ''}>Short & Crisp</option>
          </select>
          <button onclick="handleGenerateReply()" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold">Generate Reply</button>
        </div>
        ${state.portalReplyOutput ? `
          <div class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-3">
            <p class="text-sm leading-relaxed">${escapeHtml(state.portalReplyOutput)}</p>
            <button onclick="copyText(${JSON.stringify(state.portalReplyOutput)}, 'Reply copied')" class="px-3.5 py-1.5 rounded-lg bg-indigo-600/10 text-indigo-600 dark:text-indigo-400 text-xs font-semibold">Copy Reply</button>
          </div>
        ` : ''}
      </div>
    </div>
  `;
}

function render() {
  const app = document.getElementById('app');
  if (!app) return;
  if (state.loading) {
    app.innerHTML = renderLoading();
  } else if (routeCardId || routeBusinessSlug) {
    app.innerHTML = renderCustomerView();
  } else if (routePortalSlug) {
    app.innerHTML = renderPortalView();
  } else if (!state.ownerUser || (state.ownerUser.email || '').toLowerCase() !== OWNER_EMAIL.toLowerCase()) {
    app.innerHTML = renderOwnerLogin();
  } else {
    app.innerHTML = renderOwnerDashboard();
  }
}

// Boot App
if (routeCardId || routeBusinessSlug) {
  loadCustomerRoute();
} else if (routePortalSlug) {
  loadPortalRoute();
} else {
  loadOwnerRoute();
}

// Keyboard awareness (mobile): keep focused inputs visible above keyboard
if (window.visualViewport) {
  const onKb = () => {
    const kb = Math.max(0, window.innerHeight - window.visualViewport.height);
    document.body.classList.toggle('kb-open', kb > 120);
    document.documentElement.style.setProperty('--kb-h', kb + 'px');
  };
  window.visualViewport.addEventListener('resize', onKb);
  document.addEventListener('focusin', (e) => {
    if (e.target.matches('input, textarea, select')) setTimeout(() => e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }), 250);
  });
}

