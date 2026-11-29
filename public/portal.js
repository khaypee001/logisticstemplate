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
  listCustomerInvoices,
  submitCustomerPickupPayment,
  computeItemFeeCents,
  computeServiceFeeCents,
  formatMoneyCents,
} from '/supabase-client.js?v=20261129f';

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
const payModal = document.getElementById('pay-modal');
const payItemsListEl = document.getElementById('pay-items-list');
const invoiceModal = document.getElementById('invoice-modal');
const invoiceSheetEl = document.getElementById('portal-invoice-sheet');
const unpaidBody = document.getElementById('portal-unpaid-body');
const invoicesBody = document.getElementById('portal-invoices-body');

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
let cachedInvoices = [];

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
  if (s === 'delivered' || s === 'approved' || s === 'quoted' || s === 'ready for delivery' || s === 'confirmed & invoiced') return 'ok';
  if (s === 'on hold' || s === 'archived' || s === 'rejected') return 'err';
  if (s === 'customs clearance' || s === 'requested' || s === 'new' || s === 'expected at warehouse' || s === 'pending admin confirmation') return 'warn';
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
  cachedInvoices = [];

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
  if (unpaidBody) unpaidBody.innerHTML = '';
  if (invoicesBody) invoicesBody.innerHTML = '';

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
    ['shipments', 'warehouse', 'packages', 'billing', 'quotes', 'profile'].forEach((id) => {
      const panel = document.getElementById(`tab-${id}`);
      if (panel) panel.hidden = id !== target;
    });
  });
});

copyCustIdBtn?.addEventListener('click', () => {
  const code = activeProfile?.customerCode || (activeUser ? generateCustomerCode(activeUser.uid) : '');
  copyTextWithFeedback(code, copyCustIdBtn, 'Copy ID');
});

function getActiveInvoiceForCode(code) {
  const upper = String(code || '').trim().toUpperCase();
  if (!upper) return null;
  return (
    cachedInvoices.find(
      (inv) =>
        inv.status !== 'Rejected' &&
        Array.isArray(inv.itemCodes) &&
        inv.itemCodes.some((c) => String(c).toUpperCase() === upper)
    ) || null
  );
}

function getPayableItems() {
  const items = [];
  for (const p of cachedPackages) {
    const activeInv = getActiveInvoiceForCode(p.packageCode);
    if (!activeInv) {
      items.push({
        type: 'package',
        code: String(p.packageCode).toUpperCase(),
        description: `${p.description || 'Warehouse Parcel'}${p.warehouseName ? ` · ${p.warehouseName}` : ''}`,
        weightKg: Number(p.weightKg) || 0,
        status: p.status,
        currency: p.feeCurrency || 'GHS',
        feeCents: computeItemFeeCents({ feeCents: p.feeCents, weightKg: p.weightKg, itemType: 'package' }),
      });
    }
  }
  for (const s of cachedShipments) {
    const activeInv = getActiveInvoiceForCode(s.trackingNumber);
    if (!activeInv) {
      items.push({
        type: 'shipment',
        code: String(s.trackingNumber).toUpperCase(),
        description: `${s.cargoDescription || s.mode || 'Freight Shipment'} (${s.origin || 'Origin'} → ${s.destination || 'Destination'})`,
        weightKg: Number(s.weightKg) || 0,
        status: s.status,
        currency: s.feeCurrency || 'GHS',
        feeCents: computeItemFeeCents({ feeCents: s.feeCents, weightKg: s.weightKg, itemType: 'shipment' }),
      });
    }
  }
  return items;
}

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
    .map((s) => {
      const inv = getActiveInvoiceForCode(s.trackingNumber);
      const payAction = inv
        ? `<button type="button" class="btn sm outline" data-view-inv="${esc(inv.invoiceNumber)}">${inv.status === 'Confirmed & Invoiced' ? 'Invoice' : 'Pending'}</button>`
        : `<button type="button" class="btn sm" data-pay-code="${esc(s.trackingNumber)}">Pay Pickup</button>`;
      return `
      <tr>
        <td><strong>${esc(s.trackingNumber)}</strong></td>
        <td>${esc(s.mode)}</td>
        <td>${esc(s.origin)} &rarr; ${esc(s.destination)}</td>
        <td>${esc(s.currentLocation)}</td>
        <td><span class="status-text ${statusClass(s.status)}">${esc(s.status)}</span></td>
        <td>${esc(s.eta)}</td>
        <td>
          <div class="actions">
            <button type="button" class="btn sm outline" data-view-ship="${esc(s.trackingNumber)}">Timeline</button>
            ${payAction}
          </div>
        </td>
      </tr>`;
    })
    .join('');

  shipmentsBody.querySelectorAll('[data-view-ship]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-view-ship');
      const item = cachedShipments.find((s) => s.trackingNumber === id);
      if (item) openDetailModal(item);
    });
  });

  shipmentsBody.querySelectorAll('[data-pay-code]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openPayModal(btn.getAttribute('data-pay-code') || '');
    });
  });

  shipmentsBody.querySelectorAll('[data-view-inv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inv = cachedInvoices.find((i) => i.invoiceNumber === btn.getAttribute('data-view-inv'));
      if (inv) openPortalInvoiceModal(inv);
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
      const inv = getActiveInvoiceForCode(p.packageCode);
      const payAction = inv
        ? `<button type="button" class="btn sm outline" data-view-inv="${esc(inv.invoiceNumber)}">${inv.status === 'Confirmed & Invoiced' ? 'Invoice' : 'Pending'}</button>`
        : `<button type="button" class="btn sm" data-pay-code="${esc(p.packageCode)}">Pay Pickup</button>`;
      return `
      <tr>
        <td><strong>${esc(p.packageCode)}</strong></td>
        <td>${esc(p.sellerTrackingNumber)}</td>
        <td>${esc(p.warehouseName)}</td>
        <td>${esc(p.description)}</td>
        <td>${esc(dimWeight)}</td>
        <td><span class="status-text ${statusClass(p.status)}">${esc(p.status)}</span> (${esc(p.progress)}%)</td>
        <td>${photoCount > 0 ? `${photoCount} photo${photoCount > 1 ? 's' : ''}` : '—'}</td>
        <td>
          <div class="actions">
            <button type="button" class="btn sm outline" data-view-pkg="${esc(p.packageCode)}">Details</button>
            ${payAction}
          </div>
        </td>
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

  packagesBody.querySelectorAll('[data-pay-code]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openPayModal(btn.getAttribute('data-pay-code') || '');
    });
  });

  packagesBody.querySelectorAll('[data-view-inv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inv = cachedInvoices.find((i) => i.invoiceNumber === btn.getAttribute('data-view-inv'));
      if (inv) openPortalInvoiceModal(inv);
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
      if (refCode.startsWith('INV-') || refCode.startsWith('SM-TEST-')) {
        document.querySelector('[data-portal-tab="billing"]')?.click();
        const foundInv = cachedInvoices.find(
          (i) => i.invoiceNumber === refCode || i.paymentReference === refCode
        );
        if (foundInv) openPortalInvoiceModal(foundInv);
        return;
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

function renderBillingTab() {
  if (unpaidBody) {
    const payable = getPayableItems();
    if (payable.length === 0) {
      unpaidBody.innerHTML =
        '<tr><td colspan="6" style="text-align:center;color:var(--muted)">All current shipments and packages already have active or confirmed pickup payments.</td></tr>';
    } else {
      unpaidBody.innerHTML = payable
        .map(
          (item) => `
          <tr>
            <td><strong>${esc(item.code)}</strong></td>
            <td>${esc(item.type === 'shipment' ? 'Shipment' : 'Package')}</td>
            <td>${esc(item.description)}</td>
            <td>${item.weightKg > 0 ? `${esc(item.weightKg)} kg` : 'Std.'}</td>
            <td><strong>${esc(formatMoneyCents(item.feeCents, item.currency))}</strong></td>
            <td><button type="button" class="btn sm" data-pay-item="${esc(item.code)}">Pay Now</button></td>
          </tr>`
        )
        .join('');

      unpaidBody.querySelectorAll('[data-pay-item]').forEach((btn) => {
        btn.addEventListener('click', () => {
          openPayModal(btn.getAttribute('data-pay-item') || '');
        });
      });
    }
  }

  if (invoicesBody) {
    if (cachedInvoices.length === 0) {
      invoicesBody.innerHTML =
        '<tr><td colspan="7" style="text-align:center;color:var(--muted)">No pickup payments or invoices yet. Use "Pay for Pickup" above when coming for your goods.</td></tr>';
    } else {
      invoicesBody.innerHTML = cachedInvoices
        .map((inv) => {
          const itemsLabel = Array.isArray(inv.itemCodes) ? inv.itemCodes.join(', ') : '';
          return `
          <tr>
            <td><strong>${esc(inv.invoiceNumber)}</strong></td>
            <td><code>${esc(inv.paymentReference)}</code></td>
            <td>${esc(itemsLabel)}</td>
            <td>${esc(inv.paymentMethod)}</td>
            <td><strong>${esc(formatMoneyCents(inv.totalCents, inv.currency))}</strong></td>
            <td><span class="status-text ${statusClass(inv.status)}">${esc(inv.status)}</span></td>
            <td>
              <button type="button" class="btn sm outline" data-open-inv="${esc(inv.invoiceNumber)}">
                ${inv.status === 'Confirmed & Invoiced' ? 'View / Print' : 'Receipt'}
              </button>
            </td>
          </tr>`;
        })
        .join('');

      invoicesBody.querySelectorAll('[data-open-inv]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const found = cachedInvoices.find((i) => i.invoiceNumber === btn.getAttribute('data-open-inv'));
          if (found) openPortalInvoiceModal(found);
        });
      });
    }
  }
}

function updatePaySummary() {
  if (!payItemsListEl) return;
  const checked = Array.from(payItemsListEl.querySelectorAll('input[type="checkbox"]:checked'));
  let subtotal = 0;
  let currency = 'GHS';
  checked.forEach((cb, idx) => {
    subtotal += Number(cb.getAttribute('data-fee-cents')) || 0;
    if (idx === 0) currency = cb.getAttribute('data-currency') || 'GHS';
  });
  const fee = computeServiceFeeCents(subtotal);
  const total = subtotal + fee;
  const subEl = document.getElementById('pay-subtotal-val');
  const feeEl = document.getElementById('pay-fee-val');
  const totEl = document.getElementById('pay-total-val');
  if (subEl) subEl.textContent = formatMoneyCents(subtotal, currency);
  if (feeEl) feeEl.textContent = formatMoneyCents(fee, currency);
  if (totEl) totEl.textContent = formatMoneyCents(total, currency);
}

function openPayModal(preselectCode = '') {
  const payable = getPayableItems();
  if (payable.length === 0) {
    document.querySelector('[data-portal-tab="billing"]')?.click();
    showMessage(portalMsg, 'All your shipments and packages already have active or confirmed payments.', 'ok');
    return;
  }

  const targetUpper = String(preselectCode || '').trim().toUpperCase();
  if (payItemsListEl) {
    payItemsListEl.innerHTML = payable
      .map((item, idx) => {
        const shouldCheck = targetUpper ? item.code === targetUpper : idx === 0;
        return `
        <label class="pickup-item-row">
          <input type="checkbox" value="${esc(item.code)}" data-type="${esc(item.type)}" data-fee-cents="${esc(item.feeCents)}" data-currency="${esc(item.currency)}" ${shouldCheck ? 'checked' : ''}>
          <div class="pickup-item-main">
            <div><strong>${esc(item.code)}</strong> &middot; <span style="font-size:12.5px;color:var(--muted)">${esc(item.type === 'shipment' ? 'Freight Shipment' : 'Warehouse Parcel')} (${esc(item.status)})</span></div>
            <div style="font-size:13px;color:var(--muted);margin-top:2px">${esc(item.description)}</div>
          </div>
          <div class="pickup-item-fee">${esc(formatMoneyCents(item.feeCents, item.currency))}</div>
        </label>`;
      })
      .join('');

    payItemsListEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.addEventListener('change', updatePaySummary);
    });
  }

  const phoneInput = document.getElementById('pay-phone');
  if (phoneInput && !phoneInput.value && activeProfile?.phone) {
    phoneInput.value = activeProfile.phone;
  }

  updatePaySummary();
  payModal?.classList.add('open');
}

function buildInvoiceSheetHtml(inv) {
  const isConfirmed = inv.status === 'Confirmed & Invoiced';
  const isRejected = inv.status === 'Rejected';
  const stampCls = isConfirmed ? 'ok' : isRejected ? 'err' : 'warn';
  const docLabel = isConfirmed ? 'Official Payment Receipt &amp; Invoice' : 'Pickup Payment Receipt (Pending Confirmation)';
  const items = Array.isArray(inv.lineItems) ? inv.lineItems : [];
  const rowsHtml = items
    .map(
      (item, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><strong>${esc(item.code)}</strong><div style="font-size:12px;color:var(--muted)">${esc(item.itemType === 'shipment' ? 'Freight Shipment' : 'Warehouse Parcel')}${item.weightKg > 0 ? ` · ${esc(item.weightKg)} kg` : ''}</div></td>
        <td>${esc(item.description)}</td>
        <td><strong>${esc(formatMoneyCents(item.amountCents, inv.currency))}</strong></td>
      </tr>`
    )
    .join('');

  return `
    <div class="inv-header">
      <div>
        <div class="inv-brand-row">
          <svg width="34" height="34" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="19" fill="#0b1f4b"/><path d="M9 28c6-10 15-15 27-16" fill="none" stroke="#ff6a13" stroke-width="4.2" stroke-linecap="round"/><path d="M29 7l9 5-7 8" fill="none" stroke="#ff6a13" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 33c7-4 14-5 21-4" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" opacity=".85"/></svg>
          <div>
            <strong style="font-size:18px;color:var(--navy);display:block;line-height:1.1">SwiftMove Logistics</strong>
            <span style="font-size:12px;color:var(--muted)">Global Freight &amp; Pickup Operations</span>
          </div>
        </div>
        <div style="font-size:12.5px;color:var(--muted)">quotes@swiftmovelogistics.com &middot; +1 (555) 010-0199</div>
      </div>
      <div class="inv-title-block">
        <div class="inv-doc-label">${docLabel}</div>
        <div class="inv-number">${esc(inv.invoiceNumber)}</div>
        <span class="inv-stamp ${stampCls}">${esc(inv.status)}</span>
      </div>
    </div>

    <div class="inv-meta-grid">
      <div class="inv-meta-card">
        <h4>Billed To</h4>
        <div><strong>${esc(inv.customerName)}</strong> (${esc(inv.customerCode || 'Customer')})</div>
        <div>${esc(inv.customerEmail)}</div>
        ${inv.customerPhone ? `<div>WhatsApp / Tel: ${esc(inv.customerPhone)}</div>` : ''}
      </div>
      <div class="inv-meta-card">
        <h4>Settlement &amp; Pickup Details</h4>
        <div><strong>Payment Ref:</strong> ${esc(inv.paymentReference)} <span class="test-mode-tag" style="margin-left:4px">${inv.paymentProvider === 'paystack' ? 'Paystack' : 'Test Mode'}</span></div>
        <div><strong>Method:</strong> ${esc(inv.paymentMethod)}</div>
        <div><strong>Pickup Window:</strong> ${esc(inv.pickupSchedule || 'At Pickup Desk')}</div>
        <div><strong>Issued:</strong> ${esc(formatTimestamp(inv.confirmedAt || inv.paidAt || inv.createdAt))}</div>
        ${inv.confirmedBy ? `<div><strong>Confirmed By:</strong> ${esc(inv.confirmedBy)}</div>` : ''}
      </div>
    </div>

    <table class="inv-table">
      <thead>
        <tr>
          <th style="width:36px">#</th>
          <th>Reference</th>
          <th>Cargo / Handling Description</th>
          <th>Amount</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>

    <div class="inv-totals-wrap">
      <div class="inv-totals">
        <div class="inv-totals-row"><span>Subtotal</span><span>${esc(formatMoneyCents(inv.subtotalCents, inv.currency))}</span></div>
        <div class="inv-totals-row"><span>Processing Fee (1.5%)</span><span>${esc(formatMoneyCents(inv.serviceFeeCents, inv.currency))}</span></div>
        <div class="inv-totals-grand"><span>${isConfirmed ? 'Total Paid' : 'Total Submitted'}</span><span>${esc(formatMoneyCents(inv.totalCents, inv.currency))}</span></div>
      </div>
    </div>

    ${inv.pickupNotes ? `<p class="fine" style="margin:14px 0 0"><strong>Pickup Notes:</strong> ${esc(inv.pickupNotes)}</p>` : ''}

    <div class="inv-footer-note">
      <span>Present this invoice &amp; ID at the SwiftMove pickup desk for cargo release.</span>
      <span>Powered by Kay Dev Solutions</span>
    </div>
  `;
}

function openPortalInvoiceModal(inv) {
  if (!invoiceModal || !invoiceSheetEl) return;
  const titleEl = document.getElementById('portal-inv-modal-title');
  if (titleEl) titleEl.textContent = `Invoice ${inv.invoiceNumber}`;
  invoiceSheetEl.innerHTML = buildInvoiceSheetHtml(inv);
  invoiceModal.classList.add('open');
}

function printInvoiceFromModal(modalEl) {
  if (!modalEl) return;
  document.body.classList.add('sm-printing-invoice');
  modalEl.classList.add('printing-target');
  const cleanup = () => {
    document.body.classList.remove('sm-printing-invoice');
    modalEl.classList.remove('printing-target');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  setTimeout(cleanup, 1200);
}

document.getElementById('open-pay-modal-btn')?.addEventListener('click', () => openPayModal());
document.getElementById('billing-pay-btn')?.addEventListener('click', () => openPayModal());
document.getElementById('billing-refresh-btn')?.addEventListener('click', loadDashboardData);
document.getElementById('close-pay-modal')?.addEventListener('click', () => payModal?.classList.remove('open'));
payModal?.addEventListener('click', (e) => {
  if (e.target === payModal) payModal.classList.remove('open');
});
document.getElementById('close-invoice-modal')?.addEventListener('click', () => invoiceModal?.classList.remove('open'));
invoiceModal?.addEventListener('click', (e) => {
  if (e.target === invoiceModal) invoiceModal.classList.remove('open');
});
document.getElementById('portal-print-invoice-btn')?.addEventListener('click', () => printInvoiceFromModal(invoiceModal));

document.getElementById('pickup-pay-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!payItemsListEl) return;
  const checked = Array.from(payItemsListEl.querySelectorAll('input[type="checkbox"]:checked'));
  if (checked.length === 0) {
    showMessage(portalMsg, 'Please select at least one package or shipment to pay for.', 'err');
    return;
  }
  const btn = document.getElementById('submit-pay-btn');
  if (btn) btn.disabled = true;
  showMessage(portalMsg, '');
  try {
    const invoice = await submitCustomerPickupPayment({
      items: checked.map((cb) => ({
        type: cb.getAttribute('data-type') === 'shipment' ? 'shipment' : 'package',
        code: cb.value,
      })),
      paymentMethod: document.getElementById('pay-method').value,
      customerPhone: document.getElementById('pay-phone').value,
      pickupSchedule: document.getElementById('pay-schedule').value,
      pickupNotes: document.getElementById('pay-notes').value,
    });
    payModal?.classList.remove('open');
    showMessage(
      portalMsg,
      `Test payment ${invoice.paymentReference} submitted! Admin has been notified to confirm and issue Invoice ${invoice.invoiceNumber}.`,
      'ok'
    );
    await loadDashboardData();
    document.querySelector('[data-portal-tab="billing"]')?.click();
    openPortalInvoiceModal(invoice);
  } catch (err) {
    showMessage(portalMsg, err?.message || 'Unable to submit pickup payment.', 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    reqModal?.classList.remove('open');
    prealertModal?.classList.remove('open');
    detailModal?.classList.remove('open');
    payModal?.classList.remove('open');
    invoiceModal?.classList.remove('open');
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
    const [profile, shipments, quotes, warehouses, packages, notifications, invoices, isAdminClient] = await Promise.all([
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
      listCustomerInvoices().catch(() => []),
      checkIsAdmin(activeUser).catch(() => false),
    ]);
    const isAdmin = isAdminClient ? await verifyAdminViaApi().catch(() => false) : false;

    activeProfile = profile;
    cachedShipments = shipments;
    cachedQuotes = quotes;
    cachedWarehouses = warehouses;
    cachedPackages = packages;
    cachedNotifications = notifications;
    cachedInvoices = invoices;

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
    renderBillingTab();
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
