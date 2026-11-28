import {
  subscribeAuth,
  signInWithGoogle,
  signInWithEmail,
  logoutUser,
  checkIsAdmin,
  loadSiteContent,
  adminListAllShipments,
  adminSaveShipment,
  adminDeleteShipment,
  adminListAllCustomers,
  adminListAllQuotes,
  adminUpdateQuote,
  adminSaveSiteContent,
  adminSeedDefaultShipments,
  formatTimestamp,
} from '/firebase-client.js';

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

const shipmentModal = document.getElementById('shipment-modal');
const quoteModal = document.getElementById('quote-modal');
const eventsListEl = document.getElementById('events-list');
const deleteShipBtn = document.getElementById('delete-ship-btn');

let activeAdmin = null;
let allShipments = [];
let allQuotes = [];
let allCustomers = [];
let editingShipmentIsNew = false;
let editingQuoteId = null;
let deleteArmed = false;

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
  if (s === 'delivered' || s === 'approved' || s === 'quoted') return 'ok';
  if (s === 'on hold' || s === 'archived') return 'err';
  if (s === 'customs clearance' || s === 'requested' || s === 'new') return 'warn';
  return 'info';
}

function friendlyAuthError(err) {
  const code = err && err.code ? String(err.code) : '';
  if (code === 'auth/operation-not-allowed') {
    return 'Email/Password sign-in is not enabled yet in Firebase Console (Authentication -> Sign-in method). Use "Continue with Google" or enable Email/Password.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid email or password.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Sign-in window was closed before completing authentication.';
  }
  return (err && err.message) || 'Sign-in failed.';
}

// Sign-in handlers
document.getElementById('admin-google-btn')?.addEventListener('click', async () => {
  showMsg(adminAuthMsg, '');
  try {
    await signInWithGoogle();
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
    ['shipments', 'quotes', 'customers', 'cms'].forEach((id) => {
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
    const hay = `${c.displayName} ${c.email} ${c.company || ''} ${c.country || ''}`.toLowerCase();
    return hay.includes(term);
  });

  if (filtered.length === 0) {
    customersBody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--muted)">No customers found.</td></tr>';
    return;
  }

  customersBody.innerHTML = filtered
    .map(
      (c) => `
      <tr>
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
    await adminSaveShipment(
      {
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
      editingShipmentIsNew
    );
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
    await adminDeleteShipment(id);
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
    const count = await adminSeedDefaultShipments();
    showMsg(adminMsg, `Seeded ${count} initial shipments (SM-204817, SM-883410, SM-519024) into Firestore.`, 'ok');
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
  }
});

document.getElementById('quote-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!editingQuoteId) return;
  const btn = document.getElementById('save-quote-btn');
  if (btn) btn.disabled = true;
  showMsg(adminMsg, '');
  try {
    await adminUpdateQuote(editingQuoteId, {
      status: document.getElementById('qm-status').value,
      quotedAmount: document.getElementById('qm-amount').value,
      adminNotes: document.getElementById('qm-notes').value,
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
    await adminSaveSiteContent({
      heroHeadlinePrefix: document.getElementById('cms-prefix').value,
      heroHeadlineAccent: document.getElementById('cms-accent').value,
      heroSubtitle: document.getElementById('cms-subtitle').value,
      announcementActive: document.getElementById('cms-announce-active').checked,
      announcementText: document.getElementById('cms-announce-text').value,
      statShipments: document.getElementById('cms-stat-shipments').value,
      statCountries: document.getElementById('cms-stat-countries').value,
      statOnTime: document.getElementById('cms-stat-ontime').value,
      statSupport: document.getElementById('cms-stat-support').value,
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
document.getElementById('adm-quote-filter')?.addEventListener('change', renderQuotes);
document.getElementById('adm-cust-search')?.addEventListener('input', renderCustomers);

async function loadAdminWorkspace() {
  try {
    const [shipments, quotes, customers, content] = await Promise.all([
      adminListAllShipments(),
      adminListAllQuotes(),
      adminListAllCustomers(),
      loadSiteContent(),
    ]);

    allShipments = shipments;
    allQuotes = quotes;
    allCustomers = customers;

    const pendingQuotes = quotes.filter((q) => q.status === 'New' || q.status === 'Reviewed').length;
    const delivered = shipments.filter((s) => s.status === 'Delivered').length;

    document.getElementById('adm-kpi-shipments').textContent = String(shipments.length);
    document.getElementById('adm-kpi-quotes').textContent = String(pendingQuotes);
    document.getElementById('adm-kpi-customers').textContent = String(customers.length);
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

    renderShipments();
    renderQuotes();
    renderCustomers();
  } catch (err) {
    showMsg(adminMsg, err?.message || 'Error loading admin data.', 'err');
  }
}

subscribeAuth(async (user) => {
  activeAdmin = user;
  if (loadingBox) loadingBox.hidden = true;

  if (!user) {
    if (authView) authView.hidden = false;
    if (deniedView) deniedView.hidden = true;
    if (adminView) adminView.hidden = true;
    return;
  }

  const isAdmin = await checkIsAdmin(user);
  if (!isAdmin) {
    if (authView) authView.hidden = true;
    if (deniedView) deniedView.hidden = false;
    if (adminView) adminView.hidden = true;
    const detail = document.getElementById('denied-detail');
    if (detail) {
      detail.textContent = user.emailVerified
        ? `Signed in as ${user.email}, which does not hold verified administrator permissions.`
        : `Signed in as ${user.email}, but your email address must be verified before administrator access can be granted.`;
    }
    return;
  }

  if (authView) authView.hidden = true;
  if (deniedView) deniedView.hidden = true;
  if (adminView) adminView.hidden = false;
  const meta = document.getElementById('admin-user-meta');
  if (meta) meta.textContent = `Signed in as ${user.email} (Verified Administrator)`;
  await loadAdminWorkspace();
});
