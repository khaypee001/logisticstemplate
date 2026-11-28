import {
  subscribeAuth,
  signInWithGoogle,
  signInWithEmail,
  registerWithEmail,
  logoutUser,
  checkIsAdmin,
  ensureCustomerProfile,
  updateCustomerProfile,
  listCustomerShipments,
  requestCustomerShipment,
  listCustomerQuotes,
  formatTimestamp,
} from '/firebase-client.js';

const esc = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const loadingBox = document.getElementById('portal-loading');
const authView = document.getElementById('auth-view');
const portalView = document.getElementById('portal-view');
const authMsg = document.getElementById('auth-msg');
const portalMsg = document.getElementById('portal-msg');

const tabBtnLogin = document.getElementById('tab-btn-login');
const tabBtnRegister = document.getElementById('tab-btn-register');
const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');
const googleBtn = document.getElementById('google-signin-btn');

const welcomeEl = document.getElementById('portal-welcome');
const userMetaEl = document.getElementById('portal-user-meta');
const adminJumpBtn = document.getElementById('admin-jump-btn');
const logoutBtn = document.getElementById('logout-btn');

const shipmentsBody = document.getElementById('portal-shipments-body');
const quotesBody = document.getElementById('portal-quotes-body');
const shipSearchInput = document.getElementById('ship-search');
const shipStatusFilter = document.getElementById('ship-status-filter');

const reqModal = document.getElementById('req-modal');
const detailModal = document.getElementById('detail-modal');
const detailModalBody = document.getElementById('detail-modal-body');

let activeUser = null;
let cachedShipments = [];
let cachedQuotes = [];

function showMessage(el, text, kind = 'ok') {
  if (!el) return;
  if (!text) {
    el.className = 'msg';
    el.textContent = '';
    return;
  }
  el.className = `msg ${kind}`;
  el.textContent = text;
}

function friendlyAuthError(err) {
  const code = err && err.code ? String(err.code) : '';
  if (code === 'auth/operation-not-allowed') {
    return 'Email/Password sign-in is not enabled yet in Firebase Console (Authentication -> Sign-in method). Use "Continue with Google" or enable Email/Password.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid email or password. Please check your credentials and try again.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account already exists with this email address. Switch to Sign In instead.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Sign-in window was closed before completing authentication.';
  }
  if (code === 'auth/weak-password') {
    return 'Password must be at least 6 characters long.';
  }
  return (err && err.message) || 'Authentication failed. Please try again.';
}

function statusClass(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'delivered' || s === 'approved' || s === 'quoted') return 'ok';
  if (s === 'on hold' || s === 'archived') return 'err';
  if (s === 'customs clearance' || s === 'requested' || s === 'new') return 'warn';
  return 'info';
}

// Auth tab switching
tabBtnLogin?.addEventListener('click', () => {
  tabBtnLogin.classList.add('on');
  tabBtnLogin.setAttribute('aria-selected', 'true');
  tabBtnRegister?.classList.remove('on');
  tabBtnRegister?.setAttribute('aria-selected', 'false');
  if (loginForm) loginForm.hidden = false;
  if (registerForm) registerForm.hidden = true;
  showMessage(authMsg, '');
});

tabBtnRegister?.addEventListener('click', () => {
  tabBtnRegister.classList.add('on');
  tabBtnRegister.setAttribute('aria-selected', 'true');
  tabBtnLogin?.classList.remove('on');
  tabBtnLogin?.setAttribute('aria-selected', 'false');
  if (registerForm) registerForm.hidden = false;
  if (loginForm) loginForm.hidden = true;
  showMessage(authMsg, '');
});

googleBtn?.addEventListener('click', async () => {
  showMessage(authMsg, '');
  googleBtn.disabled = true;
  try {
    await signInWithGoogle();
  } catch (err) {
    showMessage(authMsg, friendlyAuthError(err), 'err');
  } finally {
    googleBtn.disabled = false;
  }
});

loginForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  showMessage(authMsg, '');
  const email = document.getElementById('login-email').value;
  const password = document.getElementById('login-password').value;
  const btn = loginForm.querySelector('button[type="submit"]');
  if (btn) btn.disabled = true;
  try {
    await signInWithEmail(email, password);
  } catch (err) {
    showMessage(authMsg, friendlyAuthError(err), 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
});

registerForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  showMessage(authMsg, '');
  const btn = registerForm.querySelector('button[type="submit"]');
  if (btn) btn.disabled = true;
  try {
    await registerWithEmail({
      displayName: document.getElementById('reg-name').value,
      company: document.getElementById('reg-company').value,
      phone: document.getElementById('reg-phone').value,
      email: document.getElementById('reg-email').value,
      password: document.getElementById('reg-password').value,
    });
  } catch (err) {
    showMessage(authMsg, friendlyAuthError(err), 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
});

logoutBtn?.addEventListener('click', async () => {
  await logoutUser();
});

// Portal section tabs
document.querySelectorAll('[data-portal-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.getAttribute('data-portal-tab');
    document.querySelectorAll('[data-portal-tab]').forEach((b) => b.classList.remove('on'));
    btn.classList.add('on');
    ['shipments', 'quotes', 'profile'].forEach((id) => {
      const panel = document.getElementById(`tab-${id}`);
      if (panel) panel.hidden = id !== target;
    });
  });
});

function renderShipmentsTable() {
  if (!shipmentsBody) return;
  const term = (shipSearchInput?.value || '').trim().toLowerCase();
  const statusVal = shipStatusFilter?.value || '';

  const filtered = cachedShipments.filter((s) => {
    if (statusVal && s.status !== statusVal) return false;
    if (!term) return true;
    const hay = `${s.trackingNumber} ${s.mode} ${s.origin} ${s.destination} ${s.currentLocation}`.toLowerCase();
    return hay.includes(term);
  });

  if (filtered.length === 0) {
    shipmentsBody.innerHTML =
      '<tr><td colspan="7" style="text-align:center;color:var(--muted)">No shipments match your filter. Use "+ Request Shipment" to book cargo.</td></tr>';
    return;
  }

  shipmentsBody.innerHTML = filtered
    .map(
      (s) => `
      <tr>
        <td><strong>${esc(s.trackingNumber)}</strong></td>
        <td>${esc(s.mode)}</td>
        <td>${esc(s.origin)} &rarr; ${esc(s.destination)}</td>
        <td>${esc(s.currentLocation)}</td>
        <td><span class="status-text ${statusClass(s.status)}">${esc(s.status)}</span></td>
        <td>${esc(s.eta)}</td>
        <td>
          <button type="button" class="btn sm outline" data-view-ship="${esc(s.trackingNumber)}">Timeline</button>
        </td>
      </tr>`
    )
    .join('');

  shipmentsBody.querySelectorAll('[data-view-ship]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-view-ship');
      const item = cachedShipments.find((s) => s.trackingNumber === id);
      if (item) openDetailModal(item);
    });
  });
}

function renderQuotesTable() {
  if (!quotesBody) return;
  if (cachedQuotes.length === 0) {
    quotesBody.innerHTML =
      '<tr><td colspan="7" style="text-align:center;color:var(--muted)">No quote requests submitted under this account yet.</td></tr>';
    return;
  }

  quotesBody.innerHTML = cachedQuotes
    .map(
      (q) => `
      <tr>
        <td><strong>${esc(q.referenceId)}</strong></td>
        <td>${esc(q.service)}</td>
        <td>${esc(q.origin || '—')} &rarr; ${esc(q.destination || '—')}</td>
        <td><span class="status-text ${statusClass(q.status)}">${esc(q.status)}</span></td>
        <td>${esc(q.quotedAmount || 'Pending review')}</td>
        <td>${esc(q.adminNotes || '—')}</td>
        <td>${esc(formatTimestamp(q.createdAt))}</td>
      </tr>`
    )
    .join('');
}

function openDetailModal(s) {
  if (!detailModal || !detailModalBody) return;
  const pct = Math.max(5, Math.min(100, Number(s.progress) || 0));
  const eventsHtml = (s.events || [])
    .map((ev) => {
      const cls = ev.state === 'done' ? 'd' : ev.state === 'current' ? 'n' : '';
      const meta = [ev.location, ev.time].filter(Boolean).join(' · ');
      return `<li class="${cls}"><b>${esc(ev.title)}</b><span>${esc(meta)}</span></li>`;
    })
    .join('');

  detailModalBody.innerHTML = `
    <div class="row" style="font-size:17px">
      <span>${esc(s.origin)} &rarr; ${esc(s.destination)}</span>
      <span class="status-text ${statusClass(s.status)}">${esc(s.status)} (${pct}%)</span>
    </div>
    <div class="bar2"><i style="width:${pct}%"></i></div>
    <div class="track-meta" style="margin-bottom:14px">
      <span><strong>${esc(s.trackingNumber)}</strong> · ${esc(s.mode)}</span>
      <span>ETA: ${esc(s.eta)}</span>
    </div>
    <p class="fine" style="margin:0 0 8px"><strong>Current location:</strong> ${esc(s.currentLocation)}${s.carrierRef ? ` · <strong>Ref:</strong> ${esc(s.carrierRef)}` : ''}</p>
    ${s.cargoDescription ? `<p class="fine" style="margin:0 0 12px"><strong>Cargo:</strong> ${esc(s.cargoDescription)}${s.weightKg ? ` (${esc(s.weightKg)} kg)` : ''}</p>` : ''}
    <ul class="tl">${eventsHtml || '<li><b>Awaiting scan updates</b><span>Operations desk notified</span></li>'}</ul>
    <div style="margin-top:18px;display:flex;justify-content:flex-end">
      <a class="btn sm outline" href="/tracking?ref=${encodeURIComponent(s.trackingNumber)}">Open Public Tracking Page</a>
    </div>
  `;
  detailModal.classList.add('open');
}

document.getElementById('close-detail-modal')?.addEventListener('click', () => {
  detailModal?.classList.remove('open');
});
detailModal?.addEventListener('click', (e) => {
  if (e.target === detailModal) detailModal.classList.remove('open');
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    reqModal?.classList.remove('open');
    detailModal?.classList.remove('open');
  }
});

// Request shipment modal
document.getElementById('open-req-modal-btn')?.addEventListener('click', () => {
  reqModal?.classList.add('open');
});
document.getElementById('close-req-modal')?.addEventListener('click', () => {
  reqModal?.classList.remove('open');
});
reqModal?.addEventListener('click', (e) => {
  if (e.target === reqModal) reqModal.classList.remove('open');
});

document.getElementById('req-shipment-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('submit-req-btn');
  if (btn) btn.disabled = true;
  showMessage(portalMsg, '');
  try {
    const created = await requestCustomerShipment({
      mode: document.getElementById('req-mode').value,
      origin: document.getElementById('req-origin').value,
      destination: document.getElementById('req-dest').value,
      weightKg: Number(document.getElementById('req-weight').value) || 0,
      eta: document.getElementById('req-eta').value || 'Pending confirmation',
      cargoDescription: document.getElementById('req-cargo').value,
    });
    reqModal?.classList.remove('open');
    e.target.reset();
    showMessage(portalMsg, `Shipment request ${created.trackingNumber} submitted. Our dispatch desk will assign carrier booking details shortly.`, 'ok');
    await loadDashboardData();
  } catch (err) {
    showMessage(portalMsg, err?.message || 'Could not submit shipment request.', 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
});

// Profile save
document.getElementById('profile-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!activeUser) return;
  const btn = document.getElementById('save-profile-btn');
  if (btn) btn.disabled = true;
  showMessage(portalMsg, '');
  try {
    await updateCustomerProfile(activeUser.uid, {
      displayName: document.getElementById('prof-name').value,
      company: document.getElementById('prof-company').value,
      phone: document.getElementById('prof-phone').value,
      country: document.getElementById('prof-country').value,
      address: document.getElementById('prof-address').value,
    });
    welcomeEl.textContent = `Welcome, ${document.getElementById('prof-name').value.trim()}`;
    showMessage(portalMsg, 'Profile settings saved.', 'ok');
  } catch (err) {
    showMessage(portalMsg, err?.message || 'Failed to update profile.', 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
});

shipSearchInput?.addEventListener('input', renderShipmentsTable);
shipStatusFilter?.addEventListener('change', renderShipmentsTable);
document.getElementById('refresh-portal-btn')?.addEventListener('click', loadDashboardData);

async function loadDashboardData() {
  if (!activeUser) return;
  try {
    const [profile, shipments, quotes, isAdmin] = await Promise.all([
      ensureCustomerProfile(activeUser),
      listCustomerShipments(activeUser.uid),
      listCustomerQuotes(activeUser.uid),
      checkIsAdmin(activeUser),
    ]);

    cachedShipments = shipments;
    cachedQuotes = quotes;

    if (adminJumpBtn) adminJumpBtn.hidden = !isAdmin;

    const displayName = profile?.displayName || activeUser.displayName || 'Customer';
    if (welcomeEl) welcomeEl.textContent = `Welcome, ${displayName}`;
    if (userMetaEl) {
      const verifiedNote = activeUser.emailVerified ? 'Verified account' : 'Email verification pending';
      userMetaEl.textContent = `${activeUser.email || ''} · ${verifiedNote}`;
    }

    document.getElementById('prof-name').value = profile?.displayName || '';
    document.getElementById('prof-email').value = profile?.email || activeUser.email || '';
    document.getElementById('prof-company').value = profile?.company || '';
    document.getElementById('prof-phone').value = profile?.phone || '';
    document.getElementById('prof-country').value = profile?.country || '';
    document.getElementById('prof-address').value = profile?.address || '';

    const activeCount = shipments.filter((s) => s.status !== 'Delivered').length;
    const deliveredCount = shipments.filter((s) => s.status === 'Delivered').length;

    document.getElementById('kpi-shipments').textContent = String(shipments.length);
    document.getElementById('kpi-active').textContent = String(activeCount);
    document.getElementById('kpi-quotes').textContent = String(quotes.length);
    document.getElementById('kpi-delivered').textContent = String(deliveredCount);

    renderShipmentsTable();
    renderQuotesTable();
  } catch (err) {
    showMessage(portalMsg, err?.message || 'Unable to load portal data. Please refresh.', 'err');
  }
}

subscribeAuth(async (user) => {
  activeUser = user;
  if (loadingBox) loadingBox.hidden = true;

  if (!user) {
    if (authView) authView.hidden = false;
    if (portalView) portalView.hidden = true;
    return;
  }

  if (authView) authView.hidden = true;
  if (portalView) portalView.hidden = false;
  await loadDashboardData();
});
