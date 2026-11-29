import {
  subscribeAuth,
  consumeAuthRedirectError,
  signInWithGoogle,
  signInWithEmail,
  registerWithEmail,
  logoutUser,
  checkIsAdmin,
  verifyAdminViaApi,
  ensureCustomerProfile,
  updateCustomerProfile,
  listCustomerShipments,
  requestCustomerShipment,
  listCustomerQuotes,
  listActiveWarehouses,
  listCustomerPackages,
  preAlertCustomerPackage,
  listCustomerNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  generateCustomerCode,
  formatTimestamp,
  startRealtimeNotifications,
  isNotificationSoundEnabled,
  setNotificationSoundEnabled,
} from '/supabase-client.js?v=20261129e';

const SAFE_PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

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
const prealertModal = document.getElementById('prealert-modal');
const detailModal = document.getElementById('detail-modal');
const detailModalBody = document.getElementById('detail-modal-body');

const customerCodeEl = document.getElementById('portal-customer-code');
const copyCustIdBtn = document.getElementById('copy-cust-id-btn');
const warehouseGridEl = document.getElementById('warehouse-cards-grid');
const packagesBody = document.getElementById('portal-packages-body');
const pkgSearchInput = document.getElementById('pkg-search');
const pkgStatusFilter = document.getElementById('pkg-status-filter');
const notifBox = document.getElementById('portal-notif-box');
const notifListEl = document.getElementById('portal-notif-list');
const notifUnreadCountEl = document.getElementById('notif-unread-count');

let activeUser = null;
let activeProfile = null;
let cachedShipments = [];
let cachedQuotes = [];
let cachedWarehouses = [];
let cachedPackages = [];
let cachedNotifications = [];

function showMessage(el, text, kind = 'ok') {
  if (!el) return;
  if (!text) {
    el.className = 'msg';
    el.textContent = '';
    return;
  }
  el.className = `msg ${kind}`;
  el.textContent = text;
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function friendlyAuthError(err) {
  const code = err && err.code ? String(err.code) : '';
  const msg = err && err.message ? String(err.message) : '';
  const lower = msg.toLowerCase();
  if (lower.includes('email not confirmed')) {
    return 'Please confirm your email address using the verification link sent to your inbox before signing in.';
  }
  if (lower.includes('invalid login credentials') || code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid email or password. Please check your credentials and try again.';
  }
  if (lower.includes('user already registered') || code === 'auth/email-already-in-use') {
    return 'An account already exists with this email address. Switch to Sign In instead.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Email/Password sign-in is not enabled yet in Supabase Auth settings. Use "Continue with Google" or enable Email provider.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Sign-in window was closed before completing authentication.';
  }
  if (code === 'auth/weak-password' || lower.includes('password should be at least')) {
    return 'Password must be at least 6 characters long.';
  }
  return msg || 'Authentication failed. Please try again.';
}

const initialRedirectError = consumeAuthRedirectError();
if (initialRedirectError) {
  showMessage(authMsg, initialRedirectError, 'err');
}

function statusClass(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'delivered' || s === 'approved' || s === 'quoted' || s === 'ready for delivery') return 'ok';
  if (s === 'on hold' || s === 'archived') return 'err';
  if (s === 'customs clearance' || s === 'requested' || s === 'new' || s === 'expected at warehouse') return 'warn';
  return 'info';
}

async function copyTextWithFeedback(text, btn, originalLabel) {
  if (!text) return;
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch {
    copied = false;
  }
  if (!copied) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    ta.remove();
  }
  if (btn) {
    btn.textContent = copied ? 'Copied!' : 'Copy failed';
    setTimeout(() => {
      btn.textContent = originalLabel;
    }, 1800);
  }
}

// Auth tab switching
tabBtnLogin?.addEventListener('click', () => {
  tabBtnLogin.classList.add('on');
  tabBtnLogin.setAttribute('aria-selected', 'true');
  tabBtnRegister?.classList.remove('on');
  tabBtnRegister?.setAttribute('aria-selected', 'false');
  if (loginForm) {
    loginForm.hidden = false;
    loginForm.style.removeProperty('display');
  }
  if (registerForm) {
    registerForm.hidden = true;
    registerForm.style.setProperty('display', 'none', 'important');
  }
  showMessage(authMsg, '');
});

tabBtnRegister?.addEventListener('click', () => {
  tabBtnRegister.classList.add('on');
  tabBtnRegister.setAttribute('aria-selected', 'true');
  tabBtnLogin?.classList.remove('on');
  tabBtnLogin?.setAttribute('aria-selected', 'false');
  if (registerForm) {
    registerForm.hidden = false;
    registerForm.style.removeProperty('display');
  }
  if (loginForm) {
    loginForm.hidden = true;
    loginForm.style.setProperty('display', 'none', 'important');
  }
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
    const user = await registerWithEmail({
      displayName: document.getElementById('reg-name').value,
      company: document.getElementById('reg-company').value,
      phone: document.getElementById('reg-phone').value,
      email: document.getElementById('reg-email').value,
      password: document.getElementById('reg-password').value,
    });
    if (user?.requiresEmailConfirmation) {
      registerForm.reset();
      tabBtnLogin?.click();
      showMessage(authMsg, 'Account created! Please check your email inbox to confirm your address, then sign in.', 'ok');
    }
  } catch (err) {
    showMessage(authMsg, friendlyAuthError(err), 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
});

function clearPortalData() {
  activeUser = null;
  activeProfile = null;
  cachedShipments = [];
  cachedQuotes = [];
  cachedWarehouses = [];
  cachedPackages = [];
  cachedNotifications = [];

  if (welcomeEl) welcomeEl.textContent = 'Customer Workspace';
  if (userMetaEl) userMetaEl.textContent = '';
  if (customerCodeEl) customerCodeEl.textContent = '';
  if (adminJumpBtn) {
    adminJumpBtn.hidden = true;
    adminJumpBtn.style.setProperty('display', 'none', 'important');
  }
  if (notifBox) {
    notifBox.hidden = true;
    notifBox.style.setProperty('display', 'none', 'important');
  }

  if (shipmentsBody) shipmentsBody.innerHTML = '';
  if (quotesBody) quotesBody.innerHTML = '';
  if (packagesBody) packagesBody.innerHTML = '';
  if (warehouseGridEl) warehouseGridEl.innerHTML = '';
  if (notifListEl) notifListEl.innerHTML = '';

  const profName = document.getElementById('prof-name');
  if (profName) profName.value = '';
  const profEmail = document.getElementById('prof-email');
  if (profEmail) profEmail.value = '';
  const profCompany = document.getElementById('prof-company');
  if (profCompany) profCompany.value = '';
  const profPhone = document.getElementById('prof-phone');
  if (profPhone) profPhone.value = '';
  const profCountry = document.getElementById('prof-country');
  if (profCountry) profCountry.value = '';
  const profAddress = document.getElementById('prof-address');
  if (profAddress) profAddress.value = '';

  const kpiShip = document.getElementById('kpi-shipments');
  if (kpiShip) kpiShip.textContent = '0';
  const kpiAct = document.getElementById('kpi-active');
  if (kpiAct) kpiAct.textContent = '0';
  const kpiQuotes = document.getElementById('kpi-quotes');
  if (kpiQuotes) kpiQuotes.textContent = '0';
  const kpiDel = document.getElementById('kpi-delivered');
  if (kpiDel) kpiDel.textContent = '0';

  showMessage(portalMsg, '');
}

logoutBtn?.addEventListener('click', async () => {
  clearPortalData();
  if (portalView) {
    portalView.hidden = true;
    portalView.style.setProperty('display', 'none', 'important');
  }
  if (authView) {
    authView.hidden = false;
    authView.style.removeProperty('display');
  }
  await logoutUser();
});

// Portal section tabs
document.querySelectorAll('[data-portal-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.getAttribute('data-portal-tab');
    document.querySelectorAll('[data-portal-tab]').forEach((b) => b.classList.remove('on'));
    btn.classList.add('on');
    ['shipments', 'warehouse', 'packages', 'quotes', 'profile'].forEach((id) => {
      const panel = document.getElementById(`tab-${id}`);
      if (panel) panel.hidden = id !== target;
    });
  });
});

copyCustIdBtn?.addEventListener('click', () => {
  const code = activeProfile?.customerCode || (activeUser ? generateCustomerCode(activeUser.uid) : '');
  copyTextWithFeedback(code, copyCustIdBtn, 'Copy ID');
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

function formatWarehouseAddressBlock(wh, customerName, customerCode) {
  const lines = [
    `Recipient: ${customerName} (${customerCode})`,
    `Warehouse: ${wh.name} (${wh.code})`,
    `Address: ${wh.streetAddress}`,
    `Customer ID / Marking: ${customerCode}`,
    `City / Country: ${wh.city}, ${wh.country}`,
    `Postal Code: ${wh.postalCode}`,
    `Telephone: ${wh.phone}`,
  ];
  if (wh.contactName) lines.push(`Warehouse Contact: ${wh.contactName}`);
  return lines.join('\n');
}

function renderWarehouseCards() {
  if (!warehouseGridEl) return;
  const customerName = activeProfile?.displayName || activeUser?.displayName || 'Customer';
  const customerCode = activeProfile?.customerCode || (activeUser ? generateCustomerCode(activeUser.uid) : '');

  const selectEl = document.getElementById('pa-warehouse');
  if (selectEl) {
    if (cachedWarehouses.length === 0) {
      selectEl.innerHTML = '<option value="">No active warehouses configured</option>';
    } else {
      selectEl.innerHTML = cachedWarehouses
        .map((w) => `<option value="${esc(w.warehouseId)}">${esc(w.name)} — ${esc(w.city)}, ${esc(w.country)}</option>`)
        .join('');
    }
  }

  if (cachedWarehouses.length === 0) {
    warehouseGridEl.innerHTML =
      '<div class="card"><h4 style="margin:0 0 6px">No Warehouse Locations Configured Yet</h4><p style="margin:0;color:var(--muted)">SwiftMove administrators have not published active warehouse receiving addresses yet. Please check back shortly or contact our operations desk.</p></div>';
    return;
  }

  warehouseGridEl.innerHTML = cachedWarehouses
    .map((wh) => {
      const block = formatWarehouseAddressBlock(wh, customerName, customerCode);
      return `
      <div class="card wh-card">
        <div class="dash-head" style="align-items:flex-start">
          <div>
            <h4 style="margin:0 0 4px">${esc(wh.name)}</h4>
            <p style="margin:0;color:var(--muted);font-size:13.5px">${esc(wh.city)}, ${esc(wh.country)}</p>
          </div>
          <span class="id-pill">${esc(wh.code)}</span>
        </div>
        <div class="wh-address-box">
          <div><strong>Recipient:</strong> ${esc(customerName)} (${esc(customerCode)})</div>
          <div><strong>Address:</strong> ${esc(wh.streetAddress)}</div>
          <div><strong>Customer ID Marking:</strong> ${esc(customerCode)}</div>
          <div><strong>City / Country:</strong> ${esc(wh.city)}, ${esc(wh.country)}</div>
          <div><strong>Postal Code:</strong> ${esc(wh.postalCode)}</div>
          <div><strong>Telephone:</strong> ${esc(wh.phone)}</div>
          ${wh.contactName ? `<div><strong>Warehouse Contact:</strong> ${esc(wh.contactName)}</div>` : ''}
        </div>
        ${wh.instructions ? `<p class="fine" style="margin:0"><strong>Receiving Note:</strong> ${esc(wh.instructions)}</p>` : ''}
        <div class="actions">
          <button type="button" class="btn sm" data-copy-wh="${esc(wh.warehouseId)}">Copy Address</button>
          <button type="button" class="btn sm outline" data-expect-wh="${esc(wh.warehouseId)}">Expect Package Here</button>
        </div>
        <textarea hidden data-wh-text="${esc(wh.warehouseId)}">${esc(block)}</textarea>
      </div>`;
    })
    .join('');

  warehouseGridEl.querySelectorAll('[data-copy-wh]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-copy-wh');
      const ta = warehouseGridEl.querySelector(`[data-wh-text="${CSS.escape(id)}"]`);
      if (ta) copyTextWithFeedback(ta.value, btn, 'Copy Address');
    });
  });

  warehouseGridEl.querySelectorAll('[data-expect-wh]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openPrealertModal(btn.getAttribute('data-expect-wh'));
    });
  });
}

function renderPackagesTable() {
  if (!packagesBody) return;
  const term = (pkgSearchInput?.value || '').trim().toLowerCase();
  const statusVal = pkgStatusFilter?.value || '';

  const filtered = cachedPackages.filter((p) => {
    if (statusVal && p.status !== statusVal) return false;
    if (!term) return true;
    const hay = `${p.packageCode} ${p.sellerTrackingNumber} ${p.warehouseName} ${p.description} ${p.currentLocation}`.toLowerCase();
    return hay.includes(term);
  });

  if (filtered.length === 0) {
    packagesBody.innerHTML =
      '<tr><td colspan="8" style="text-align:center;color:var(--muted)">No packages found. Use "+ Register Expected Package" before shipping items to your SwiftMove warehouse.</td></tr>';
    return;
  }

  packagesBody.innerHTML = filtered
    .map((p) => {
      const dimWeight = [p.weightKg > 0 ? `${p.weightKg} kg` : 'Pending', p.dimensions || '']
        .filter(Boolean)
        .join(' · ');
      const photoCount = Array.isArray(p.photos) ? p.photos.length : 0;
      return `
      <tr>
        <td><strong>${esc(p.packageCode)}</strong></td>
        <td>${esc(p.sellerTrackingNumber)}</td>
        <td>${esc(p.warehouseName)}</td>
        <td>${esc(p.description)}</td>
        <td>${esc(dimWeight)}</td>
        <td><span class="status-text ${statusClass(p.status)}">${esc(p.status)}</span> (${esc(p.progress)}%)</td>
        <td>${photoCount > 0 ? `${photoCount} photo${photoCount > 1 ? 's' : ''}` : '—'}</td>
        <td><button type="button" class="btn sm outline" data-view-pkg="${esc(p.packageCode)}">Details</button></td>
      </tr>`;
    })
    .join('');

  packagesBody.querySelectorAll('[data-view-pkg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.getAttribute('data-view-pkg');
      const pkg = cachedPackages.find((p) => p.packageCode === code);
      if (pkg) openPackageModal(pkg);
    });
  });
}

function renderNotifications() {
  if (!notifBox || !notifListEl) return;
  const unread = cachedNotifications.filter((n) => !n.read);
  if (notifUnreadCountEl) notifUnreadCountEl.textContent = String(unread.length);

  if (unread.length === 0) {
    notifBox.hidden = true;
    return;
  }

  const visible = unread.slice(0, 6);
  notifBox.hidden = false;
  notifBox.style.removeProperty('display');
  notifListEl.innerHTML = visible
    .map(
      (n) => `
      <div class="notif-item ${n.read ? '' : 'unread'}">
        <div>
          <strong style="color:var(--navy)">${esc(n.title)}</strong>
          <div style="color:var(--muted);margin-top:2px">${esc(n.message)}</div>
          <div style="font-size:12px;color:var(--muted);margin-top:4px">${esc(formatTimestamp(n.createdAt))}</div>
        </div>
        <div class="actions" style="flex-shrink:0">
          <button type="button" class="btn sm outline" data-open-notif-pkg="${esc(n.packageCode || '')}" data-notif-id="${esc(n.notificationId)}">View</button>
        </div>
      </div>`
    )
    .join('');

  notifListEl.querySelectorAll('[data-open-notif-pkg]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const refCode = btn.getAttribute('data-open-notif-pkg') || '';
      const notifId = btn.getAttribute('data-notif-id');
      if (notifId) {
        try {
          await markNotificationRead(notifId);
          cachedNotifications = cachedNotifications.map((n) =>
            n.notificationId === notifId ? { ...n, read: true } : n
          );
          renderNotifications();
        } catch {
          // Non-blocking
        }
      }
      const pkg = cachedPackages.find((p) => p.packageCode === refCode);
      if (pkg) {
        openPackageModal(pkg);
        return;
      }
      const ship = cachedShipments.find((s) => s.trackingNumber === refCode);
      if (ship) {
        openDetailModal(ship);
        return;
      }
      if (refCode.startsWith('Q-')) {
        document.querySelector('[data-portal-tab="quotes"]')?.click();
        return;
      }
      if (refCode) {
        window.location.href = `/tracking?ref=${encodeURIComponent(refCode)}`;
      }
    });
  });
}

document.getElementById('mark-all-notifs-btn')?.addEventListener('click', async () => {
  const unreadIds = cachedNotifications.filter((n) => !n.read).map((n) => n.notificationId);
  if (!unreadIds.length) return;
  try {
    await markAllNotificationsRead(unreadIds);
    cachedNotifications = cachedNotifications.map((n) => ({ ...n, read: true }));
    renderNotifications();
  } catch (err) {
    showMessage(portalMsg, err?.message || 'Could not update notifications.', 'err');
  }
});

function openPackageModal(p) {
  if (!detailModal || !detailModalBody) return;
  const titleEl = document.getElementById('detail-modal-title');
  if (titleEl) titleEl.textContent = `Package ${p.packageCode}`;
  const pct = Math.max(5, Math.min(100, Number(p.progress) || 0));
  const eventsHtml = (p.events || [])
    .map((ev) => {
      const cls = ev.state === 'done' ? 'd' : ev.state === 'current' ? 'n' : '';
      const meta = [ev.location, ev.time].filter(Boolean).join(' · ');
      return `<li class="${cls}"><b>${esc(ev.title)}</b><span>${esc(meta)}</span></li>`;
    })
    .join('');

  const validPhotos = (Array.isArray(p.photos) ? p.photos : []).filter((src) => SAFE_PHOTO_RE.test(String(src)));
  const photosHtml =
    validPhotos.length > 0
      ? `<div style="margin:12px 0"><strong style="font-size:13.5px;color:var(--navy)">Warehouse Inspection Photos</strong><div class="photo-grid">${validPhotos
          .map((src) => `<div class="photo-thumb"><img src="${src}" alt="Package inspection photo"></div>`)
          .join('')}</div></div>`
      : '';

  detailModalBody.innerHTML = `
    <div class="row" style="font-size:17px">
      <span>${esc(p.warehouseName)}</span>
      <span class="status-text ${statusClass(p.status)}">${esc(p.status)} (${pct}%)</span>
    </div>
    <div class="bar2"><i style="width:${pct}%"></i></div>
    <div class="track-meta" style="margin-bottom:12px">
      <span><strong>${esc(p.packageCode)}</strong> · Seller Ref: ${esc(p.sellerTrackingNumber)}</span>
      <span>ETA: ${esc(p.eta)}</span>
    </div>
    <p class="fine" style="margin:0 0 6px"><strong>Current location:</strong> ${esc(p.currentLocation)}</p>
    <p class="fine" style="margin:0 0 6px"><strong>Description:</strong> ${esc(p.description)}</p>
    <p class="fine" style="margin:0 0 10px"><strong>Weight:</strong> ${p.weightKg > 0 ? `${esc(p.weightKg)} kg` : 'Pending weighing'}${p.dimensions ? ` · <strong>Dimensions:</strong> ${esc(p.dimensions)}` : ''}</p>
    ${p.notes ? `<p class="fine" style="margin:0 0 10px"><strong>Notes:</strong> ${esc(p.notes)}</p>` : ''}
    ${photosHtml}
    <ul class="tl">${eventsHtml || '<li><b>Awaiting scan updates</b><span>Warehouse desk notified</span></li>'}</ul>
    <div style="margin-top:18px;display:flex;justify-content:flex-end">
      <a class="btn sm outline" href="/tracking?ref=${encodeURIComponent(p.packageCode)}">Open Public Tracking Page</a>
    </div>
  `;
  detailModal.classList.add('open');
}

function openDetailModal(s) {
  if (!detailModal || !detailModalBody) return;
  const titleEl = document.getElementById('detail-modal-title');
  if (titleEl) titleEl.textContent = 'Shipment Details';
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

function openPrealertModal(preselectedWarehouseId = '') {
  if (cachedWarehouses.length === 0) {
    showMessage(portalMsg, 'Warehouse locations must be configured by an administrator before registering expected packages.', 'err');
    return;
  }
  const selectEl = document.getElementById('pa-warehouse');
  if (selectEl && preselectedWarehouseId) {
    selectEl.value = preselectedWarehouseId;
  }
  prealertModal?.classList.add('open');
}

document.getElementById('open-prealert-modal-btn')?.addEventListener('click', () => openPrealertModal());
document.getElementById('wh-prealert-btn')?.addEventListener('click', () => openPrealertModal());
document.getElementById('pkg-new-prealert-btn')?.addEventListener('click', () => openPrealertModal());
document.getElementById('close-prealert-modal')?.addEventListener('click', () => {
  prealertModal?.classList.remove('open');
});
prealertModal?.addEventListener('click', (e) => {
  if (e.target === prealertModal) prealertModal.classList.remove('open');
});

document.getElementById('prealert-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('submit-prealert-btn');
  if (btn) btn.disabled = true;
  showMessage(portalMsg, '');
  try {
    const whId = document.getElementById('pa-warehouse').value;
    const wh = cachedWarehouses.find((w) => w.warehouseId === whId);
    if (!wh) throw new Error('Please choose an active warehouse.');
    const created = await preAlertCustomerPackage({
      warehouse: wh,
      sellerTrackingNumber: document.getElementById('pa-seller-tracking').value,
      description: document.getElementById('pa-description').value,
      notes: document.getElementById('pa-notes').value,
    });
    prealertModal?.classList.remove('open');
    e.target.reset();
    showMessage(
      portalMsg,
      `Expected package ${created.packageCode} registered for ${wh.name}. We will notify you as soon as it arrives.`,
      'ok'
    );
    await loadDashboardData();
  } catch (err) {
    showMessage(portalMsg, err?.message || 'Could not register expected package.', 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    reqModal?.classList.remove('open');
    prealertModal?.classList.remove('open');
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
pkgSearchInput?.addEventListener('input', renderPackagesTable);
pkgStatusFilter?.addEventListener('change', renderPackagesTable);
document.getElementById('refresh-portal-btn')?.addEventListener('click', loadDashboardData);
document.getElementById('pkg-refresh-btn')?.addEventListener('click', loadDashboardData);

async function loadDashboardData() {
  if (!activeUser) return;
  const uid = activeUser.uid || activeUser.id;
  if (customerCodeEl && uid) {
    customerCodeEl.textContent = generateCustomerCode(uid);
  }
  try {
    const [profile, shipments, quotes, warehouses, packages, notifications, isAdminClient] = await Promise.all([
      ensureCustomerProfile(activeUser).catch(() => ({
        uid,
        customerCode: uid ? generateCustomerCode(uid) : 'SM-GUEST',
        displayName: activeUser.displayName || activeUser.email?.split('@')[0] || 'Customer',
        email: activeUser.email || '',
        company: '',
        phone: '',
        address: '',
        country: '',
      })),
      listCustomerShipments(uid).catch(() => []),
      listCustomerQuotes(uid).catch(() => []),
      listActiveWarehouses().catch(() => []),
      listCustomerPackages(uid).catch(() => []),
      listCustomerNotifications(uid).catch(() => []),
      checkIsAdmin(activeUser).catch(() => false),
    ]);
    const isAdmin = isAdminClient ? await verifyAdminViaApi().catch(() => false) : false;

    activeProfile = profile;
    cachedShipments = shipments;
    cachedQuotes = quotes;
    cachedWarehouses = warehouses;
    cachedPackages = packages;
    cachedNotifications = notifications;

    if (adminJumpBtn) adminJumpBtn.hidden = !isAdmin;

    const code = profile?.customerCode || generateCustomerCode(activeUser.uid);
    if (customerCodeEl) customerCodeEl.textContent = code;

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

    renderNotifications();
    renderWarehouseCards();
    renderPackagesTable();
    renderShipmentsTable();
    renderQuotesTable();
  } catch (err) {
    showMessage(portalMsg, err?.message || 'Unable to load portal data. Please refresh.', 'err');
  }
}

const portalSoundToggleBtn = document.getElementById('portal-sound-toggle');
function syncPortalSoundToggleUi() {
  if (!portalSoundToggleBtn) return;
  const enabled = isNotificationSoundEnabled();
  portalSoundToggleBtn.textContent = enabled ? 'Sound Alerts: On' : 'Sound Alerts: Off';
  portalSoundToggleBtn.setAttribute('aria-pressed', String(enabled));
}
syncPortalSoundToggleUi();
portalSoundToggleBtn?.addEventListener('click', () => {
  const next = !isNotificationSoundEnabled();
  setNotificationSoundEnabled(next, 'customer');
  syncPortalSoundToggleUi();
});

startRealtimeNotifications((event) => {
  if (event.audience === 'customer' && activeUser) {
    void loadDashboardData();
  }
});

subscribeAuth(async (user) => {
  activeUser = user;
  if (loadingBox) {
    loadingBox.hidden = true;
    loadingBox.style.setProperty('display', 'none', 'important');
  }

  if (!user) {
    clearPortalData();
    if (portalView) {
      portalView.hidden = true;
      portalView.style.setProperty('display', 'none', 'important');
    }
    if (authView) {
      authView.hidden = false;
      authView.style.removeProperty('display');
    }
    return;
  }

  if (authView) {
    authView.hidden = true;
    authView.style.setProperty('display', 'none', 'important');
  }
  if (portalView) {
    portalView.hidden = false;
    portalView.style.removeProperty('display');
  }
  await loadDashboardData();
});
