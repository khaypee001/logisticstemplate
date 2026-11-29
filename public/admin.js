import {
  subscribeAuth,
  consumeAuthRedirectError,
  signInWithGoogle,
  signInWithEmail,
  logoutUser,
  checkIsAdmin,
  getFreshIdToken,
  verifyAdminViaApi,
  PACKAGE_STATUS_PROGRESS,
  formatTimestamp,
  startRealtimeNotifications,
  isNotificationSoundEnabled,
  setNotificationSoundEnabled,
  relayRealtimeBroadcast,
  relaySiteStatsBroadcast,
  subscribeSiteStatsUpdates,
  adminMarkNotificationRead,
  adminMarkAllNotificationsRead,
} from '/supabase-client.js?v=20261129e';

const SAFE_PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

const esc = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const loadingBox = document.getElementById('admin-loading');
const authView = document.getElementById('admin-auth-view');
const deniedView = document.getElementById('admin-denied-view');
const adminView = document.getElementById('admin-view');
const adminAuthMsg = document.getElementById('admin-auth-msg');
const adminMsg = document.getElementById('admin-msg');

const shipmentsBody = document.getElementById('adm-shipments-body');
const quotesBody = document.getElementById('adm-quotes-body');
const customersBody = document.getElementById('adm-customers-body');
const warehousesBody = document.getElementById('adm-warehouses-body');
const packagesBody = document.getElementById('adm-packages-body');

const shipmentModal = document.getElementById('shipment-modal');
const quoteModal = document.getElementById('quote-modal');
const warehouseModal = document.getElementById('warehouse-modal');
const packageModal = document.getElementById('package-modal');
const eventsListEl = document.getElementById('events-list');
const pkEventsListEl = document.getElementById('pk-events-list');
const pkPhotoPreviewEl = document.getElementById('pk-photo-preview');
const deleteShipBtn = document.getElementById('delete-ship-btn');
const deleteWhBtn = document.getElementById('delete-wh-btn');
const deletePkgBtn = document.getElementById('delete-pkg-btn');

let activeAdmin = null;
let allShipments = [];
let allQuotes = [];
let allCustomers = [];
let allWarehouses = [];
let allPackages = [];
let allNotifications = [];
const adminNotifBox = document.getElementById('admin-notif-box');
const adminNotifListEl = document.getElementById('admin-notif-list');
const adminNotifUnreadCountEl = document.getElementById('adm-notif-unread-count');
let editingShipmentIsNew = false;
let editingWarehouseIsNew = false;
let editingPackageIsNew = false;
let editingPackagePhotos = [];
let editingQuoteId = null;
let deleteArmed = false;
let deleteWhArmed = false;
let deletePkgArmed = false;

function redirectUnauthorized() {
  activeAdmin = null;
  allShipments = [];
  allQuotes = [];
  allCustomers = [];
  allWarehouses = [];
  allPackages = [];
  if (loadingBox) {
    loadingBox.hidden = true;
    loadingBox.style.setProperty('display', 'none', 'important');
  }
  if (adminView) {
    adminView.hidden = true;
    adminView.style.setProperty('display', 'none', 'important');
  }
  if (authView) {
    authView.hidden = true;
    authView.style.setProperty('display', 'none', 'important');
  }
  if (deniedView) {
    deniedView.hidden = false;
    deniedView.style.removeProperty('display');
  }
  window.location.replace('/');
}

async function adminApiFetch(action, options = {}) {
  const token = await getFreshIdToken(false);
  if (!token) {
    redirectUnauthorized();
    throw new Error('Authentication required');
  }

  const method = options.method || 'GET';
  const headers = {
    Authorization: `Bearer ${token}`,
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const resp = await fetch(`/api/admin?action=${encodeURIComponent(action)}`, {
    method,
    headers,
    cache: 'no-store',
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  let data = null;
  try {
    data = await resp.json();
  } catch {
    data = null;
  }

  if (resp.status === 401 || resp.status === 403) {
    redirectUnauthorized();
    throw new Error((data && data.error) || 'Administrator authorization required');
  }

  if (!resp.ok || !data?.ok) {
    throw new Error((data && data.error) || 'Admin request failed');
  }

  if (data.notification) {
    void relayRealtimeBroadcast(data.notification);
  }
  if (data.siteContent) {
    void relaySiteStatsBroadcast(data.siteContent);
  }

  return data;
}

function showMsg(el, text, kind = 'ok') {
  if (!el) return;
  if (!text) {
    el.className = 'msg';
    el.textContent = '';
    return;
  }
  el.className = `msg ${kind}`;
  el.textContent = text;
}

function statusClass(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'delivered' || s === 'approved' || s === 'quoted' || s === 'ready for delivery') return 'ok';
  if (s === 'on hold' || s === 'archived') return 'err';
  if (s === 'customs clearance' || s === 'requested' || s === 'new' || s === 'expected at warehouse') return 'warn';
  return 'info';
}

function friendlyAuthError(err) {
  const code = err && err.code ? String(err.code) : '';
  const msg = err && err.message ? String(err.message) : '';
  const lower = msg.toLowerCase();
  if (lower.includes('email not confirmed')) {
    return 'Please confirm your email address using the verification link sent to your inbox before signing in.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Email/Password sign-in is not enabled yet in Supabase Auth settings. Use "Continue with Google" or enable Email provider.';
  }
  if (lower.includes('invalid login credentials') || code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid email or password.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Sign-in window was closed before completing authentication.';
  }
  return msg || 'Sign-in failed.';
}

const initialAdminRedirectError = consumeAuthRedirectError();
if (initialAdminRedirectError) {
  showMsg(adminAuthMsg, initialAdminRedirectError, 'err');
}

// Sign-in handlers
document.getElementById('admin-google-btn')?.addEventListener('click', async () => {
  showMsg(adminAuthMsg, '');
  try {
    await signInWithGoogle(window.location.origin + '/admin');
  } catch (err) {
    showMsg(adminAuthMsg, friendlyAuthError(err), 'err');
  }
});

document.getElementById('admin-login-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  showMsg(adminAuthMsg, '');
  try {
    await signInWithEmail(
      document.getElementById('admin-email').value,
      document.getElementById('admin-pass').value
    );
  } catch (err) {
    showMsg(adminAuthMsg, friendlyAuthError(err), 'err');
  }
});

document.getElementById('admin-logout-btn')?.addEventListener('click', () => logoutUser());
document.getElementById('denied-logout-btn')?.addEventListener('click', () => logoutUser());
document.getElementById('admin-refresh-btn')?.addEventListener('click', loadAdminWorkspace);

// Tab switching
document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.getAttribute('data-admin-tab');
    document.querySelectorAll('[data-admin-tab]').forEach((b) => b.classList.remove('on'));
    btn.classList.add('on');
    ['shipments', 'warehouses', 'packages', 'quotes', 'customers', 'cms'].forEach((id) => {
      const panel = document.getElementById(`adm-tab-${id}`);
      if (panel) panel.hidden = id !== target;
    });
  });
});

function renderShipments() {
  if (!shipmentsBody) return;
  const term = (document.getElementById('adm-ship-search')?.value || '').trim().toLowerCase();
  const statusVal = document.getElementById('adm-ship-filter')?.value || '';

  const filtered = allShipments.filter((s) => {
    if (statusVal && s.status !== statusVal) return false;
    if (!term) return true;
    const hay = `${s.trackingNumber} ${s.customerName} ${s.customerEmail} ${s.origin} ${s.destination} ${s.currentLocation}`.toLowerCase();
    return hay.includes(term);
  });

  if (filtered.length === 0) {
    shipmentsBody.innerHTML =
      '<tr><td colspan="8" style="text-align:center;color:var(--muted)">No shipments found. Click "+ New Shipment" or "Seed Initial Shipments".</td></tr>';
    return;
  }

  shipmentsBody.innerHTML = filtered
    .map(
      (s) => `
      <tr>
        <td><strong>${esc(s.trackingNumber)}</strong></td>
        <td><div>${esc(s.customerName)}</div><div style="font-size:12px;color:var(--muted)">${esc(s.customerEmail)}</div></td>
        <td>${esc(s.mode)}</td>
        <td>${esc(s.origin)} &rarr; ${esc(s.destination)}</td>
        <td>${esc(s.currentLocation)}</td>
        <td><span class="status-text ${statusClass(s.status)}">${esc(s.status)}</span> (${esc(s.progress)}%)</td>
        <td>${esc(s.eta)}</td>
        <td>
          <button type="button" class="btn sm outline" data-edit-ship="${esc(s.trackingNumber)}">Edit</button>
        </td>
      </tr>`
    )
    .join('');

  shipmentsBody.querySelectorAll('[data-edit-ship]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-edit-ship');
      const found = allShipments.find((s) => s.trackingNumber === id);
      if (found) openShipmentModal(found, false);
    });
  });
}

function renderQuotes() {
  if (!quotesBody) return;
  const statusVal = document.getElementById('adm-quote-filter')?.value || '';
  const filtered = allQuotes.filter((q) => !statusVal || q.status === statusVal);

  if (filtered.length === 0) {
    quotesBody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--muted)">No quote requests found.</td></tr>';
    return;
  }

  quotesBody.innerHTML = filtered
    .map(
      (q) => `
      <tr>
        <td><strong>${esc(q.referenceId)}</strong></td>
        <td><div>${esc(q.name)}</div><div style="font-size:12px;color:var(--muted)">${esc(q.email)}</div></td>
        <td>${esc(q.service)}</td>
        <td>${esc(q.origin || '—')} &rarr; ${esc(q.destination || '—')}</td>
        <td><span class="status-text ${statusClass(q.status)}">${esc(q.status)}</span></td>
        <td>${esc(q.quotedAmount || '—')}</td>
        <td>${esc(formatTimestamp(q.createdAt))}</td>
        <td><button type="button" class="btn sm outline" data-manage-quote="${esc(q.referenceId)}">Manage</button></td>
      </tr>`
    )
    .join('');

  quotesBody.querySelectorAll('[data-manage-quote]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-manage-quote');
      const found = allQuotes.find((q) => q.referenceId === id);
      if (found) openQuoteModal(found);
    });
  });
}

function renderCustomers() {
  if (!customersBody) return;
  const term = (document.getElementById('adm-cust-search')?.value || '').trim().toLowerCase();
  const filtered = allCustomers.filter((c) => {
    if (!term) return true;
    const hay = `${c.customerCode || ''} ${c.displayName} ${c.email} ${c.company || ''} ${c.country || ''}`.toLowerCase();
    return hay.includes(term);
  });

  if (filtered.length === 0) {
    customersBody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--muted)">No customers found.</td></tr>';
    return;
  }

  customersBody.innerHTML = filtered
    .map(
      (c) => `
      <tr>
        <td><strong>${esc(c.customerCode || '—')}</strong></td>
        <td><strong>${esc(c.displayName)}</strong></td>
        <td>${esc(c.email)}</td>
        <td>${esc(c.company || '—')}</td>
        <td>${esc(c.phone || '—')}</td>
        <td>${esc(c.country || '—')}</td>
        <td>${esc(formatTimestamp(c.createdAt))}</td>
      </tr>`
    )
    .join('');
}

function renderWarehouses() {
  if (!warehousesBody) return;
  const whFilter = document.getElementById('adm-pkg-wh-filter');
  if (whFilter) {
    const cur = whFilter.value;
    whFilter.innerHTML =
      '<option value="">All warehouses</option>' +
      allWarehouses.map((w) => `<option value="${esc(w.warehouseId)}">${esc(w.name)}</option>`).join('');
    whFilter.value = cur;
  }

  if (allWarehouses.length === 0) {
    warehousesBody.innerHTML =
      '<tr><td colspan="8" style="text-align:center;color:var(--muted)">No warehouses configured yet. Click "+ Add Warehouse" to set up China Warehouse A, China Warehouse C, or other hubs.</td></tr>';
    return;
  }

  warehousesBody.innerHTML = allWarehouses
    .map(
      (w) => `
      <tr>
        <td><strong>${esc(w.name)}</strong></td>
        <td>${esc(w.code)}</td>
        <td>${esc(w.city)}, ${esc(w.country)}</td>
        <td>${esc(w.streetAddress)}</td>
        <td>${esc(w.postalCode)}</td>
        <td>${esc(w.phone)}</td>
        <td><span class="status-text ${w.active ? 'ok' : 'err'}">${w.active ? 'Active' : 'Hidden'}</span></td>
        <td><button type="button" class="btn sm outline" data-edit-wh="${esc(w.warehouseId)}">Edit</button></td>
      </tr>`
    )
    .join('');

  warehousesBody.querySelectorAll('[data-edit-wh]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-edit-wh');
      const found = allWarehouses.find((w) => w.warehouseId === id);
      if (found) openWarehouseModal(found, false);
    });
  });
}

function renderPackages() {
  if (!packagesBody) return;
  const term = (document.getElementById('adm-pkg-search')?.value || '').trim().toLowerCase();
  const statusVal = document.getElementById('adm-pkg-filter')?.value || '';
  const whVal = document.getElementById('adm-pkg-wh-filter')?.value || '';

  const filtered = allPackages.filter((p) => {
    if (statusVal && p.status !== statusVal) return false;
    if (whVal && p.warehouseId !== whVal) return false;
    if (!term) return true;
    const hay = `${p.packageCode} ${p.customerCode} ${p.customerName} ${p.customerEmail} ${p.sellerTrackingNumber} ${p.description} ${p.warehouseName}`.toLowerCase();
    return hay.includes(term);
  });

  if (filtered.length === 0) {
    packagesBody.innerHTML =
      '<tr><td colspan="9" style="text-align:center;color:var(--muted)">No packages match your filter. Click "+ Receive Package" to register an incoming parcel.</td></tr>';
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
        <td><div><strong>${esc(p.customerCode)}</strong> · ${esc(p.customerName)}</div><div style="font-size:12px;color:var(--muted)">${esc(p.customerEmail)}</div></td>
        <td>${esc(p.warehouseName)}</td>
        <td>${esc(p.sellerTrackingNumber)}</td>
        <td>${esc(p.description)}</td>
        <td>${esc(dimWeight)}</td>
        <td><span class="status-text ${statusClass(p.status)}">${esc(p.status)}</span> (${esc(p.progress)}%)</td>
        <td>${photoCount > 0 ? `${photoCount} photo${photoCount > 1 ? 's' : ''}` : '—'}</td>
        <td><button type="button" class="btn sm outline" data-edit-pkg="${esc(p.packageCode)}">Update / Photos</button></td>
      </tr>`;
    })
    .join('');

  packagesBody.querySelectorAll('[data-edit-pkg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.getAttribute('data-edit-pkg');
      const found = allPackages.find((p) => p.packageCode === code);
      if (found) openPackageModal(found, false);
    });
  });
}

function appendEventRow(ev = { title: '', location: '', time: '', state: 'done' }) {
  if (!eventsListEl) return;
  const row = document.createElement('div');
  row.className = 'ev-row';
  row.style.cssText = 'display:grid;grid-template-columns:1.5fr 1fr 1fr 110px auto;gap:8px;align-items:center';
  row.innerHTML = `
    <input type="text" class="ev-title" placeholder="Milestone title" maxlength="140" value="${esc(ev.title)}" required>
    <input type="text" class="ev-loc" placeholder="Location" maxlength="120" value="${esc(ev.location)}">
    <input type="text" class="ev-time" placeholder="Time / ETA" maxlength="60" value="${esc(ev.time)}">
    <select class="ev-state">
      <option value="done" ${ev.state === 'done' ? 'selected' : ''}>Done</option>
      <option value="current" ${ev.state === 'current' ? 'selected' : ''}>Current</option>
      <option value="pending" ${ev.state === 'pending' ? 'selected' : ''}>Pending</option>
    </select>
    <button type="button" class="btn sm outline ev-remove" aria-label="Remove milestone">Remove</button>
  `;
  row.querySelector('.ev-remove')?.addEventListener('click', () => row.remove());
  eventsListEl.appendChild(row);
}

function collectEvents() {
  if (!eventsListEl) return [];
  return Array.from(eventsListEl.querySelectorAll('.ev-row'))
    .map((row) => ({
      title: row.querySelector('.ev-title').value.trim(),
      location: row.querySelector('.ev-loc').value.trim(),
      time: row.querySelector('.ev-time').value.trim(),
      state: row.querySelector('.ev-state').value,
    }))
    .filter((ev) => ev.title.length > 0);
}

function openShipmentModal(s, isNew) {
  editingShipmentIsNew = isNew;
  deleteArmed = false;
  document.getElementById('ship-modal-title').textContent = isNew ? 'Create Shipment' : `Edit Shipment ${s.trackingNumber}`;
  const trackingInput = document.getElementById('sh-tracking');
  trackingInput.value = s.trackingNumber || `SM-${Math.floor(100000 + Math.random() * 900000)}`;
  trackingInput.disabled = !isNew;

  document.getElementById('sh-mode').value = s.mode || 'Ocean Freight';
  document.getElementById('sh-status').value = s.status || 'Booked';
  document.getElementById('sh-progress').value = String(s.progress ?? 25);
  document.getElementById('sh-origin').value = s.origin || '';
  document.getElementById('sh-dest').value = s.destination || '';
  document.getElementById('sh-loc').value = s.currentLocation || '';
  document.getElementById('sh-eta').value = s.eta || '';
  document.getElementById('sh-cust-name').value = s.customerName || '';
  document.getElementById('sh-cust-email').value = s.customerEmail || '';
  document.getElementById('sh-cust-uid').value = s.customerUid || activeAdmin?.uid || '';
  document.getElementById('sh-weight').value = String(s.weightKg ?? 0);
  document.getElementById('sh-carrier').value = s.carrierRef || '';
  document.getElementById('sh-cargo').value = s.cargoDescription || '';

  if (eventsListEl) eventsListEl.innerHTML = '';
  const events = s.events && s.events.length > 0 ? s.events : [
    { title: 'Booking confirmed', location: s.origin || '', time: 'Confirmed', state: 'done' },
  ];
  events.forEach(appendEventRow);

  if (deleteShipBtn) {
    deleteShipBtn.hidden = isNew;
    deleteShipBtn.textContent = 'Delete Shipment';
  }
  shipmentModal?.classList.add('open');
}

document.getElementById('new-shipment-btn')?.addEventListener('click', () => {
  openShipmentModal(
    {
      trackingNumber: `SM-${Math.floor(100000 + Math.random() * 900000)}`,
      mode: 'Ocean Freight',
      status: 'Booked',
      progress: 25,
      origin: 'Lagos (NGAPP)',
      destination: 'Rotterdam (NLRTM)',
      currentLocation: 'Apapa Port Terminal',
      eta: '14 Dec 2026',
      customerName: 'SwiftMove Client',
      customerEmail: activeAdmin?.email || 'client@swiftmovelogistics.com',
      customerUid: activeAdmin?.uid || '',
      weightKg: 1000,
      events: [{ title: 'Booking confirmed', location: 'Lagos, NG', time: 'Today', state: 'current' }],
    },
    true
  );
});

document.getElementById('add-event-btn')?.addEventListener('click', () => {
  appendEventRow({ title: '', location: '', time: '', state: 'current' });
});

document.getElementById('close-ship-modal')?.addEventListener('click', () => {
  shipmentModal?.classList.remove('open');
});
shipmentModal?.addEventListener('click', (e) => {
  if (e.target === shipmentModal) shipmentModal.classList.remove('open');
});

document.getElementById('shipment-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('save-ship-btn');
  if (btn) btn.disabled = true;
  showMsg(adminMsg, '');
  try {
    const trackingNumber = document.getElementById('sh-tracking').value.trim().toUpperCase();
    await adminApiFetch('save-shipment', {
      method: 'POST',
      body: {
        isNew: editingShipmentIsNew,
        shipment: {
          trackingNumber,
          customerUid: document.getElementById('sh-cust-uid').value,
          customerName: document.getElementById('sh-cust-name').value,
          customerEmail: document.getElementById('sh-cust-email').value,
          mode: document.getElementById('sh-mode').value,
          origin: document.getElementById('sh-origin').value,
          destination: document.getElementById('sh-dest').value,
          currentLocation: document.getElementById('sh-loc').value,
          status: document.getElementById('sh-status').value,
          progress: Number(document.getElementById('sh-progress').value) || 0,
          eta: document.getElementById('sh-eta').value,
          weightKg: Number(document.getElementById('sh-weight').value) || 0,
          carrierRef: document.getElementById('sh-carrier').value,
          cargoDescription: document.getElementById('sh-cargo').value,
          events: collectEvents(),
        },
      },
    });
    shipmentModal?.classList.remove('open');
    showMsg(adminMsg, `Shipment ${trackingNumber} saved and synced to live public tracking.`, 'ok');
    await loadAdminWorkspace();
  } catch (err) {
    showMsg(adminMsg, err?.message || 'Failed to save shipment.', 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
});

deleteShipBtn?.addEventListener('click', async () => {
  const id = document.getElementById('sh-tracking').value.trim().toUpperCase();
  if (!deleteArmed) {
    deleteArmed = true;
    deleteShipBtn.textContent = 'Confirm Delete';
    return;
  }
  deleteShipBtn.disabled = true;
  try {
    await adminApiFetch('delete-shipment', {
      method: 'POST',
      body: { trackingNumber: id },
    });
    shipmentModal?.classList.remove('open');
    showMsg(adminMsg, `Shipment ${id} deleted.`, 'ok');
    await loadAdminWorkspace();
  } catch (err) {
    showMsg(adminMsg, err?.message || 'Failed to delete shipment.', 'err');
  } finally {
    deleteShipBtn.disabled = false;
    deleteArmed = false;
  }
});

document.getElementById('seed-shipments-btn')?.addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  showMsg(adminMsg, '');
  try {
    const res = await adminApiFetch('seed-shipments', { method: 'POST', body: {} });
    showMsg(adminMsg, `Seeded ${res.seeded || 3} initial shipments (SM-204817, SM-883410, SM-519024) into Firestore.`, 'ok');
    await loadAdminWorkspace();
  } catch (err) {
    showMsg(adminMsg, err?.message || 'Seeding failed.', 'err');
  } finally {
    btn.disabled = false;
  }
});

// Quote modal
function openQuoteModal(q) {
  editingQuoteId = q.referenceId;
  document.getElementById('quote-modal-title').textContent = `Quote ${q.referenceId}`;
  document.getElementById('quote-summary').innerHTML = `
    <p style="margin:0 0 6px"><strong>${esc(q.name)}</strong> (${esc(q.email)})${q.company ? ` · ${esc(q.company)}` : ''}</p>
    <p style="margin:0 0 6px;font-size:14px;color:var(--muted)"><strong>Service:</strong> ${esc(q.service)} · <strong>Route:</strong> ${esc(q.origin || '—')} &rarr; ${esc(q.destination || '—')}${q.weight ? ` · <strong>Weight:</strong> ${esc(q.weight)}` : ''}</p>
    <p style="margin:0;font-size:14px">${esc(q.message)}</p>
  `;
  document.getElementById('qm-status').value = q.status || 'New';
  document.getElementById('qm-amount').value = q.quotedAmount || '';
  document.getElementById('qm-notes').value = q.adminNotes || '';
  quoteModal?.classList.add('open');
}

document.getElementById('close-quote-modal')?.addEventListener('click', () => {
  quoteModal?.classList.remove('open');
});
quoteModal?.addEventListener('click', (e) => {
  if (e.target === quoteModal) quoteModal.classList.remove('open');
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    shipmentModal?.classList.remove('open');
    quoteModal?.classList.remove('open');
    warehouseModal?.classList.remove('open');
    packageModal?.classList.remove('open');
  }
});

// Warehouse Modal
function openWarehouseModal(wh, isNew) {
  editingWarehouseIsNew = isNew;
  deleteWhArmed = false;
  document.getElementById('wh-modal-title').textContent = isNew ? 'Add Warehouse Location' : `Edit ${wh.name}`;
  document.getElementById('wh-id').value = wh.warehouseId || '';
  document.getElementById('wh-name').value = wh.name || '';
  document.getElementById('wh-code').value = wh.code || '';
  document.getElementById('wh-country').value = wh.country || '';
  document.getElementById('wh-city').value = wh.city || '';
  document.getElementById('wh-street').value = wh.streetAddress || '';
  document.getElementById('wh-postal').value = wh.postalCode || '';
  document.getElementById('wh-phone').value = wh.phone || '';
  document.getElementById('wh-contact').value = wh.contactName || '';
  document.getElementById('wh-instructions').value = wh.instructions || '';
  document.getElementById('wh-active').checked = wh.active !== false;

  if (deleteWhBtn) {
    deleteWhBtn.hidden = isNew;
    deleteWhBtn.textContent = 'Delete Warehouse';
  }
  warehouseModal?.classList.add('open');
}

document.getElementById('new-warehouse-btn')?.addEventListener('click', () => {
  openWarehouseModal({ active: true }, true);
});
document.getElementById('close-wh-modal')?.addEventListener('click', () => {
  warehouseModal?.classList.remove('open');
});
warehouseModal?.addEventListener('click', (e) => {
  if (e.target === warehouseModal) warehouseModal.classList.remove('open');
});

document.getElementById('warehouse-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('save-wh-btn');
  if (btn) btn.disabled = true;
  showMsg(adminMsg, '');
  try {
    const code = document.getElementById('wh-code').value.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
    const existingId = document.getElementById('wh-id').value.trim();
    const warehouseId = existingId || `wh-${code.toLowerCase()}-${Date.now().toString(36).slice(-4)}`;
    await adminApiFetch('save-warehouse', {
      method: 'POST',
      body: {
        isNew: editingWarehouseIsNew,
        warehouse: {
          warehouseId,
          name: document.getElementById('wh-name').value,
          code,
          country: document.getElementById('wh-country').value,
          city: document.getElementById('wh-city').value,
          streetAddress: document.getElementById('wh-street').value,
          postalCode: document.getElementById('wh-postal').value,
          phone: document.getElementById('wh-phone').value,
          contactName: document.getElementById('wh-contact').value,
          instructions: document.getElementById('wh-instructions').value,
          active: document.getElementById('wh-active').checked,
        },
      },
    });
    warehouseModal?.classList.remove('open');
    showMsg(adminMsg, 'Warehouse location saved.', 'ok');
    await loadAdminWorkspace();
  } catch (err) {
    showMsg(adminMsg, err?.message || 'Failed to save warehouse.', 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
});

deleteWhBtn?.addEventListener('click', async () => {
  const warehouseId = document.getElementById('wh-id').value.trim();
  if (!warehouseId) return;
  if (!deleteWhArmed) {
    deleteWhArmed = true;
    deleteWhBtn.textContent = 'Confirm Delete';
    return;
  }
  deleteWhBtn.disabled = true;
  try {
    await adminApiFetch('delete-warehouse', {
      method: 'POST',
      body: { warehouseId },
    });
    warehouseModal?.classList.remove('open');
    showMsg(adminMsg, 'Warehouse removed.', 'ok');
    await loadAdminWorkspace();
  } catch (err) {
    showMsg(adminMsg, err?.message || 'Failed to delete warehouse.', 'err');
  } finally {
    deleteWhBtn.disabled = false;
    deleteWhArmed = false;
  }
});

// Package Receiving & Status Modal
function appendPackageEventRow(ev = { title: '', location: '', time: '', state: 'done' }) {
  if (!pkEventsListEl) return;
  const row = document.createElement('div');
  row.className = 'ev-row';
  row.style.cssText = 'display:grid;grid-template-columns:1.5fr 1fr 1fr 110px auto;gap:8px;align-items:center';
  row.innerHTML = `
    <input type="text" class="ev-title" placeholder="Milestone title" maxlength="140" value="${esc(ev.title)}" required>
    <input type="text" class="ev-loc" placeholder="Location" maxlength="120" value="${esc(ev.location)}">
    <input type="text" class="ev-time" placeholder="Time / ETA" maxlength="60" value="${esc(ev.time)}">
    <select class="ev-state">
      <option value="done" ${ev.state === 'done' ? 'selected' : ''}>Done</option>
      <option value="current" ${ev.state === 'current' ? 'selected' : ''}>Current</option>
      <option value="pending" ${ev.state === 'pending' ? 'selected' : ''}>Pending</option>
    </select>
    <button type="button" class="btn sm outline ev-remove" aria-label="Remove milestone">Remove</button>
  `;
  row.querySelector('.ev-remove')?.addEventListener('click', () => row.remove());
  pkEventsListEl.appendChild(row);
}

function collectPackageEvents() {
  if (!pkEventsListEl) return [];
  return Array.from(pkEventsListEl.querySelectorAll('.ev-row'))
    .map((row) => ({
      title: row.querySelector('.ev-title').value.trim(),
      location: row.querySelector('.ev-loc').value.trim(),
      time: row.querySelector('.ev-time').value.trim(),
      state: row.querySelector('.ev-state').value,
    }))
    .filter((ev) => ev.title.length > 0);
}

function renderPackagePhotoPreview() {
  if (!pkPhotoPreviewEl) return;
  const safe = editingPackagePhotos.filter((src) => SAFE_PHOTO_RE.test(src));
  editingPackagePhotos = safe;
  if (safe.length === 0) {
    pkPhotoPreviewEl.innerHTML = '<span class="fine">No photos attached yet.</span>';
    return;
  }
  pkPhotoPreviewEl.innerHTML = safe
    .map(
      (src, idx) => `
      <div class="photo-thumb">
        <img src="${src}" alt="Package photo ${idx + 1}">
        <button type="button" data-rm-photo="${idx}" aria-label="Remove photo">&times;</button>
      </div>`
    )
    .join('');

  pkPhotoPreviewEl.querySelectorAll('[data-rm-photo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-rm-photo'));
      editingPackagePhotos = editingPackagePhotos.filter((_, i) => i !== idx);
      renderPackagePhotoPreview();
    });
  });
}

function compressImageToDataUri(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const maxDim = 800;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        let quality = 0.72;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > 210000 && quality > 0.35) {
          quality -= 0.12;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        if (dataUrl.length > 215000) {
          reject(new Error('Photo is still too large after compression. Please choose a smaller image.'));
          return;
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

document.getElementById('pk-photo-input')?.addEventListener('change', async (e) => {
  const input = e.target;
  const files = Array.from(input.files || []);
  if (!files.length) return;
  showMsg(adminMsg, '');
  for (const file of files) {
    if (editingPackagePhotos.length >= 3) {
      showMsg(adminMsg, 'Maximum of 3 package photos allowed per parcel.', 'warn');
      break;
    }
    try {
      const dataUri = await compressImageToDataUri(file);
      if (SAFE_PHOTO_RE.test(dataUri)) {
        editingPackagePhotos.push(dataUri);
      }
    } catch (err) {
      showMsg(adminMsg, err?.message || 'Failed to process image.', 'err');
    }
  }
  input.value = '';
  renderPackagePhotoPreview();
});

function populatePackageModalSelects() {
  const custSelect = document.getElementById('pk-customer-select');
  if (custSelect) {
    custSelect.innerHTML =
      '<option value="">Choose registered customer (or enter Customer ID below)...</option>' +
      allCustomers
        .map(
          (c) =>
            `<option value="${esc(c.uid)}">${esc(c.customerCode || 'SM-?')} — ${esc(c.displayName)} (${esc(c.email)})</option>`
        )
        .join('');
  }
  const whSelect = document.getElementById('pk-warehouse');
  if (whSelect) {
    if (allWarehouses.length === 0) {
      whSelect.innerHTML = '<option value="">Configure a warehouse first</option>';
    } else {
      whSelect.innerHTML = allWarehouses
        .map((w) => `<option value="${esc(w.warehouseId)}">${esc(w.name)} (${esc(w.code)})</option>`)
        .join('');
    }
  }
}

document.getElementById('pk-customer-select')?.addEventListener('change', (e) => {
  const uid = e.target.value;
  const found = allCustomers.find((c) => c.uid === uid);
  if (!found) return;
  document.getElementById('pk-cust-code').value = found.customerCode || '';
  document.getElementById('pk-cust-name').value = found.displayName || '';
  document.getElementById('pk-cust-email').value = found.email || '';
  document.getElementById('pk-cust-uid').value = found.uid || '';
});

document.getElementById('pk-cust-code')?.addEventListener('input', (e) => {
  const typed = e.target.value.trim().toUpperCase();
  const found = allCustomers.find((c) => (c.customerCode || '').toUpperCase() === typed);
  if (found) {
    document.getElementById('pk-cust-name').value = found.displayName || '';
    document.getElementById('pk-cust-email').value = found.email || '';
    document.getElementById('pk-cust-uid').value = found.uid || '';
    const sel = document.getElementById('pk-customer-select');
    if (sel) sel.value = found.uid;
  }
});

document.getElementById('pk-status')?.addEventListener('change', (e) => {
  const st = e.target.value;
  if (PACKAGE_STATUS_PROGRESS && st in PACKAGE_STATUS_PROGRESS) {
    document.getElementById('pk-progress').value = String(PACKAGE_STATUS_PROGRESS[st]);
  }
  if (st === 'Arrived in Ghana') {
    document.getElementById('pk-location').value = 'Accra / Tema Hub, Ghana';
  }
});

function openPackageModal(p, isNew) {
  if (allWarehouses.length === 0) {
    showMsg(adminMsg, 'Please add at least one warehouse location in the "Warehouses" tab first.', 'err');
    return;
  }
  editingPackageIsNew = isNew;
  deletePkgArmed = false;
  populatePackageModalSelects();

  document.getElementById('pkg-modal-title').textContent = isNew
    ? 'Receive / Register Incoming Package'
    : `Update Package ${p.packageCode}`;

  const codeInput = document.getElementById('pk-code');
  codeInput.value = p.packageCode || `PKG-${Math.floor(100000 + Math.random() * 900000)}`;
  codeInput.disabled = !isNew;

  const firstWh = allWarehouses[0];
  document.getElementById('pk-customer-select').value = p.customerUid || '';
  document.getElementById('pk-cust-code').value = p.customerCode || '';
  document.getElementById('pk-cust-name').value = p.customerName || '';
  document.getElementById('pk-cust-email').value = p.customerEmail || '';
  document.getElementById('pk-cust-uid').value = p.customerUid || '';
  document.getElementById('pk-warehouse').value = p.warehouseId || firstWh?.warehouseId || '';
  document.getElementById('pk-seller-tracking').value = p.sellerTrackingNumber || '';
  const defaultStatus = p.status || 'Received at Warehouse';
  document.getElementById('pk-status').value = defaultStatus;
  document.getElementById('pk-progress').value = String(
    p.progress ?? PACKAGE_STATUS_PROGRESS[defaultStatus] ?? 20
  );
  document.getElementById('pk-location').value =
    p.currentLocation || firstWh?.name || 'SwiftMove Warehouse';
  document.getElementById('pk-eta').value = p.eta || 'Pending dispatch schedule';
  document.getElementById('pk-weight').value = String(p.weightKg ?? 0);
  document.getElementById('pk-dimensions').value = p.dimensions || '';
  document.getElementById('pk-description').value = p.description || '';
  document.getElementById('pk-notes').value = p.notes || '';

  editingPackagePhotos = Array.isArray(p.photos) ? [...p.photos] : [];
  renderPackagePhotoPreview();

  if (pkEventsListEl) pkEventsListEl.innerHTML = '';
  const nowStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const events =
    p.events && p.events.length > 0
      ? p.events
      : [{ title: defaultStatus, location: firstWh?.name || 'Warehouse', time: nowStr, state: 'current' }];
  events.forEach(appendPackageEventRow);

  if (deletePkgBtn) {
    deletePkgBtn.hidden = isNew;
    deletePkgBtn.textContent = 'Delete Package';
  }
  packageModal?.classList.add('open');
}

document.getElementById('new-package-btn')?.addEventListener('click', () => {
  openPackageModal({}, true);
});
document.getElementById('add-pk-event-btn')?.addEventListener('click', () => {
  appendPackageEventRow({ title: '', location: '', time: '', state: 'current' });
});
document.getElementById('close-pkg-modal')?.addEventListener('click', () => {
  packageModal?.classList.remove('open');
});
packageModal?.addEventListener('click', (e) => {
  if (e.target === packageModal) packageModal.classList.remove('open');
});

document.getElementById('package-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('save-pkg-btn');
  if (btn) btn.disabled = true;
  showMsg(adminMsg, '');
  try {
    const packageCode = document.getElementById('pk-code').value.trim().toUpperCase();
    const whId = document.getElementById('pk-warehouse').value;
    const wh = allWarehouses.find((w) => w.warehouseId === whId);
    const res = await adminApiFetch('save-package', {
      method: 'POST',
      body: {
        pkg: {
          packageCode,
          customerUid: document.getElementById('pk-cust-uid').value.trim(),
          customerCode: document.getElementById('pk-cust-code').value.trim().toUpperCase(),
          customerName: document.getElementById('pk-cust-name').value.trim(),
          customerEmail: document.getElementById('pk-cust-email').value.trim(),
          warehouseId: whId,
          warehouseName: wh ? wh.name : '',
          sellerTrackingNumber: document.getElementById('pk-seller-tracking').value.trim(),
          status: document.getElementById('pk-status').value,
          progress: Number(document.getElementById('pk-progress').value) || 0,
          currentLocation: document.getElementById('pk-location').value.trim(),
          eta: document.getElementById('pk-eta').value.trim(),
          weightKg: Number(document.getElementById('pk-weight').value) || 0,
          dimensions: document.getElementById('pk-dimensions').value.trim(),
          description: document.getElementById('pk-description').value.trim(),
          notes: document.getElementById('pk-notes').value.trim(),
          photos: editingPackagePhotos,
          events: collectPackageEvents(),
        },
      },
    });
    packageModal?.classList.remove('open');
    showMsg(
      adminMsg,
      `Package ${packageCode} saved & synced to live tracking${res.notified ? ' (customer notified).' : '.'}`,
      'ok'
    );
    await loadAdminWorkspace();
  } catch (err) {
    showMsg(adminMsg, err?.message || 'Failed to save package.', 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
});

deletePkgBtn?.addEventListener('click', async () => {
  const packageCode = document.getElementById('pk-code').value.trim().toUpperCase();
  if (!packageCode) return;
  if (!deletePkgArmed) {
    deletePkgArmed = true;
    deletePkgBtn.textContent = 'Confirm Delete';
    return;
  }
  deletePkgBtn.disabled = true;
  try {
    await adminApiFetch('delete-package', {
      method: 'POST',
      body: { packageCode },
    });
    packageModal?.classList.remove('open');
    showMsg(adminMsg, `Package ${packageCode} deleted.`, 'ok');
    await loadAdminWorkspace();
  } catch (err) {
    showMsg(adminMsg, err?.message || 'Failed to delete package.', 'err');
  } finally {
    deletePkgBtn.disabled = false;
    deletePkgArmed = false;
  }
});

document.getElementById('quote-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!editingQuoteId) return;
  const btn = document.getElementById('save-quote-btn');
  if (btn) btn.disabled = true;
  showMsg(adminMsg, '');
  try {
    await adminApiFetch('update-quote', {
      method: 'POST',
      body: {
        referenceId: editingQuoteId,
        status: document.getElementById('qm-status').value,
        quotedAmount: document.getElementById('qm-amount').value,
        adminNotes: document.getElementById('qm-notes').value,
      },
    });
    quoteModal?.classList.remove('open');
    showMsg(adminMsg, `Quote ${editingQuoteId} updated.`, 'ok');
    await loadAdminWorkspace();
  } catch (err) {
    showMsg(adminMsg, err?.message || 'Failed to update quote.', 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
});

// CMS form save
document.getElementById('cms-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('save-cms-btn');
  if (btn) btn.disabled = true;
  showMsg(adminMsg, '');
  try {
    await adminApiFetch('save-site-content', {
      method: 'POST',
      body: {
        heroHeadlinePrefix: document.getElementById('cms-prefix').value,
        heroHeadlineAccent: document.getElementById('cms-accent').value,
        heroSubtitle: document.getElementById('cms-subtitle').value,
        announcementActive: document.getElementById('cms-announce-active').checked,
        announcementText: document.getElementById('cms-announce-text').value,
        statShipments: document.getElementById('cms-stat-shipments').value,
        statCountries: document.getElementById('cms-stat-countries').value,
        statOnTime: document.getElementById('cms-stat-ontime').value,
        statSupport: document.getElementById('cms-stat-support').value,
      },
    });
    showMsg(adminMsg, 'Homepage content saved and published.', 'ok');
  } catch (err) {
    showMsg(adminMsg, err?.message || 'Failed to save homepage content.', 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
});

// Filters
document.getElementById('adm-ship-search')?.addEventListener('input', renderShipments);
document.getElementById('adm-ship-filter')?.addEventListener('change', renderShipments);
document.getElementById('adm-pkg-search')?.addEventListener('input', renderPackages);
document.getElementById('adm-pkg-filter')?.addEventListener('change', renderPackages);
document.getElementById('adm-pkg-wh-filter')?.addEventListener('change', renderPackages);
document.getElementById('adm-quote-filter')?.addEventListener('change', renderQuotes);
document.getElementById('adm-cust-search')?.addEventListener('input', renderCustomers);

function renderAdminNotifications() {
  if (!adminNotifBox || !adminNotifListEl) return;
  const unread = allNotifications.filter((n) => !n.read);
  if (adminNotifUnreadCountEl) adminNotifUnreadCountEl.textContent = String(unread.length);

  if (unread.length === 0) {
    adminNotifBox.hidden = true;
    return;
  }

  const visible = unread.slice(0, 6);
  adminNotifBox.hidden = false;
  adminNotifBox.style.removeProperty('display');
  adminNotifListEl.innerHTML = visible
    .map(
      (n) => `
      <div class="notif-item unread">
        <div>
          <strong style="color:var(--navy)">${esc(n.title)}</strong>
          <div style="color:var(--muted);margin-top:2px">${esc(n.message)}</div>
          <div style="font-size:12px;color:var(--muted);margin-top:4px">${esc(formatTimestamp(n.createdAt))}</div>
        </div>
        <div class="actions" style="flex-shrink:0">
          <button type="button" class="btn sm outline" data-adm-open-notif="${esc(n.packageCode || '')}" data-adm-notif-id="${esc(n.notificationId)}">View</button>
        </div>
      </div>`
    )
    .join('');

  adminNotifListEl.querySelectorAll('[data-adm-open-notif]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const refCode = btn.getAttribute('data-adm-open-notif') || '';
      const notifId = btn.getAttribute('data-adm-notif-id');
      if (notifId) {
        try {
          await adminMarkNotificationRead(notifId);
          allNotifications = allNotifications.map((n) =>
            n.notificationId === notifId ? { ...n, read: true } : n
          );
          renderAdminNotifications();
        } catch {
          // Non-blocking
        }
      }
      if (refCode.startsWith('Q-')) {
        document.querySelector('[data-admin-tab="quotes"]')?.click();
        const foundQuote = allQuotes.find((q) => q.referenceId === refCode);
        if (foundQuote) openQuoteModal(foundQuote);
        return;
      }
      if (refCode.startsWith('PKG-')) {
        document.querySelector('[data-admin-tab="packages"]')?.click();
        const foundPkg = allPackages.find((p) => p.packageCode === refCode);
        if (foundPkg) openPackageModal(foundPkg, false);
        return;
      }
      if (refCode === 'customers') {
        document.querySelector('[data-admin-tab="customers"]')?.click();
        return;
      }
      if (refCode) {
        document.querySelector('[data-admin-tab="shipments"]')?.click();
        const foundShip = allShipments.find((s) => s.trackingNumber === refCode);
        if (foundShip) openShipmentModal(foundShip, false);
      }
    });
  });
}

document.getElementById('adm-mark-all-notifs-btn')?.addEventListener('click', async () => {
  const unreadIds = allNotifications.filter((n) => !n.read).map((n) => n.notificationId);
  if (!unreadIds.length) return;
  try {
    await adminMarkAllNotificationsRead(unreadIds);
    allNotifications = allNotifications.map((n) => ({ ...n, read: true }));
    renderAdminNotifications();
  } catch (err) {
    showMsg(adminMsg, err?.message || 'Could not update notifications.', 'err');
  }
});

async function loadAdminWorkspace() {
  try {
    const data = await adminApiFetch('overview');

    allShipments = data.shipments || [];
    allQuotes = data.quotes || [];
    allCustomers = data.customers || [];
    allWarehouses = data.warehouses || [];
    allPackages = data.packages || [];
    allNotifications = data.notifications || [];
    const content = data.siteContent || null;

    const pendingQuotes = allQuotes.filter((q) => q.status === 'New' || q.status === 'Reviewed').length;
    const delivered = allShipments.filter((s) => s.status === 'Delivered').length;

    document.getElementById('adm-kpi-shipments').textContent = String(allShipments.length);
    document.getElementById('adm-kpi-quotes').textContent = String(pendingQuotes);
    document.getElementById('adm-kpi-customers').textContent = String(allCustomers.length);
    document.getElementById('adm-kpi-delivered').textContent = String(delivered);

    if (content) {
      document.getElementById('cms-prefix').value = content.heroHeadlinePrefix || 'Moving Your World.';
      document.getElementById('cms-accent').value = content.heroHeadlineAccent || 'Delivering Confidence.';
      document.getElementById('cms-subtitle').value = content.heroSubtitle || '';
      document.getElementById('cms-announce-active').checked = Boolean(content.announcementActive);
      document.getElementById('cms-announce-text').value = content.announcementText || '';
      if (content.statShipments) document.getElementById('cms-stat-shipments').value = content.statShipments;
      if (content.statCountries) document.getElementById('cms-stat-countries').value = content.statCountries;
      if (content.statOnTime) document.getElementById('cms-stat-ontime').value = content.statOnTime;
      if (content.statSupport) document.getElementById('cms-stat-support').value = content.statSupport;
    }

    renderAdminNotifications();
    renderShipments();
    renderWarehouses();
    renderPackages();
    renderQuotes();
    renderCustomers();
  } catch (err) {
    showMsg(adminMsg, err?.message || 'Error loading admin data.', 'err');
  }
}

const adminSoundToggleBtn = document.getElementById('admin-sound-toggle');
function syncAdminSoundToggleUi() {
  if (!adminSoundToggleBtn) return;
  const enabled = isNotificationSoundEnabled();
  adminSoundToggleBtn.textContent = enabled ? 'Sound Alerts: On' : 'Sound Alerts: Off';
  adminSoundToggleBtn.setAttribute('aria-pressed', String(enabled));
}
syncAdminSoundToggleUi();
adminSoundToggleBtn?.addEventListener('click', () => {
  const next = !isNotificationSoundEnabled();
  setNotificationSoundEnabled(next, 'admin');
  syncAdminSoundToggleUi();
});

startRealtimeNotifications((event) => {
  if (event.audience === 'admin' && activeAdmin) {
    void loadAdminWorkspace();
  }
});

subscribeSiteStatsUpdates((content) => {
  if (!content || !activeAdmin) return;
  if (content.statShipments) document.getElementById('cms-stat-shipments').value = content.statShipments;
  if (content.statCountries) document.getElementById('cms-stat-countries').value = content.statCountries;
  if (content.statOnTime) document.getElementById('cms-stat-ontime').value = content.statOnTime;
  if (content.statSupport) document.getElementById('cms-stat-support').value = content.statSupport;
});

subscribeAuth(async (user) => {
  activeAdmin = user;
  if (loadingBox) {
    loadingBox.hidden = true;
    loadingBox.style.setProperty('display', 'none', 'important');
  }

  if (!user) {
    allShipments = [];
    allQuotes = [];
    allCustomers = [];
    allWarehouses = [];
    allPackages = [];
    allNotifications = [];
    renderAdminNotifications();
    if (authView) {
      authView.hidden = false;
      authView.style.removeProperty('display');
    }
    if (deniedView) {
      deniedView.hidden = true;
      deniedView.style.setProperty('display', 'none', 'important');
    }
    if (adminView) {
      adminView.hidden = true;
      adminView.style.setProperty('display', 'none', 'important');
    }
    return;
  }

  const [clientIsAdmin, serverIsAdmin] = await Promise.all([
    checkIsAdmin(user),
    verifyAdminViaApi(),
  ]);

  if (!clientIsAdmin || !serverIsAdmin) {
    redirectUnauthorized();
    return;
  }

  if (authView) {
    authView.hidden = true;
    authView.style.setProperty('display', 'none', 'important');
  }
  if (deniedView) {
    deniedView.hidden = true;
    deniedView.style.setProperty('display', 'none', 'important');
  }
  if (adminView) {
    adminView.hidden = false;
    adminView.style.removeProperty('display');
  }
  const meta = document.getElementById('admin-user-meta');
  if (meta) meta.textContent = `Signed in as ${user.email} (Verified Administrator)`;
  await loadAdminWorkspace();
});
