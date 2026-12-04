window.AdminApp = (() => {
  const { escapeHtml, formatINR, renderLockup, statusBadge, toast, formatDateDisplay } = window.TEDxBrand;

  const TOKEN_KEY = 'tedx_csa_admin_token';
  let token = localStorage.getItem(TOKEN_KEY) || '';
  let dashboardData = null;
  let bookingFilter = 'PENDING_VERIFICATION';
  let cameraStream = null;
  let cameraScanTimer = null;

  async function init() {
    try {
      const res = await fetch('/api/config');
      const cfg = await res.json();
      document.getElementById('nav-brand').innerHTML = renderLockup(cfg.event);
    } catch {
      document.getElementById('nav-brand').innerHTML = renderLockup({});
    }

    document.getElementById('admin-login-form').addEventListener('submit', handleLogin);
    document.getElementById('booking-search').addEventListener('input', renderBookingsTable);
    document.getElementById('db-search').addEventListener('input', renderTicketsTable);
    document.getElementById('db-filter-status').addEventListener('change', renderTicketsTable);
    document.getElementById('db-filter-category').addEventListener('change', renderTicketsTable);
    document.getElementById('gate-scan-form').addEventListener('submit', (e) => {
      e.preventDefault();
      verifyGateScan(document.getElementById('gate-code-input').value.trim());
    });
    document.getElementById('cfg-qr-file').addEventListener('change', uploadCustomQr);

    if (token) {
      await loadDashboard();
    }
  }

  async function handleLogin(e) {
    e.preventDefault();
    const passcode = document.getElementById('admin-passcode').value;
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Login failed.');
      token = data.token;
      localStorage.setItem(TOKEN_KEY, token);
      document.getElementById('admin-passcode').value = '';
      await loadDashboard();
      toast('Admin portal unlocked.', 'success');
    } catch (err) {
      toast(err.message || 'Invalid passcode.');
    }
  }

  function logout() {
    token = '';
    localStorage.removeItem(TOKEN_KEY);
    stopCameraScanner();
    document.getElementById('dashboard-view').style.display = 'none';
    document.getElementById('login-view').style.display = 'block';
    document.getElementById('logout-btn').style.display = 'none';
  }

  async function apiFetch(url, options = {}) {
    const headers = { ...(options.headers || {}), Authorization: `Bearer ${token}` };
    const res = await fetch(url, { ...options, headers });
    if (res.status === 401) {
      logout();
      throw new Error('Session expired. Please log in again.');
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed.');
    return data;
  }

  async function loadDashboard() {
    try {
      dashboardData = await apiFetch('/api/admin/dashboard');
      document.getElementById('login-view').style.display = 'none';
      document.getElementById('dashboard-view').style.display = 'block';
      document.getElementById('logout-btn').style.display = 'inline-flex';
      renderAll();
    } catch (err) {
      toast(err.message);
    }
  }

  function renderAll() {
    if (!dashboardData) return;
    renderStats();
    renderBookingsTable();
    renderTicketsTable();
    renderSettings();
    renderAuditAndAnalytics();
  }

  function renderStats() {
    const a = dashboardData.analytics;
    document.getElementById('pending-count-pill').textContent = a.pendingBookings;

    document.getElementById('admin-stats-row').innerHTML = `
      <div class="stat-card">
        <div class="stat-label">Verified Revenue</div>
        <div class="stat-value" style="color:var(--green);">${formatINR(a.verifiedRevenue)}</div>
        <div style="font-size:0.78rem;color:var(--text-muted);margin-top:4px;">+${formatINR(a.pendingRevenue)} pending review</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Pending Payments</div>
        <div class="stat-value" style="color:var(--amber);">${a.pendingBookings}</div>
        <div style="font-size:0.78rem;color:var(--text-muted);margin-top:4px;">${a.pendingTickets} awaiting verification</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Active Verified Passes</div>
        <div class="stat-value">${a.verifiedTickets} <span style="font-size:0.95rem;color:var(--text-muted);font-weight:600;">/ ${a.totalCapacity}</span></div>
        <div style="font-size:0.78rem;color:var(--text-muted);margin-top:4px;">${a.verifiedBookings} approved bookings</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Gate Checked-In</div>
        <div class="stat-value" style="color:#38bdf8;">${a.checkedInCount}</div>
        <div style="font-size:0.78rem;color:var(--text-muted);margin-top:4px;">of ${a.verifiedTickets} verified delegates</div>
      </div>
    `;
  }

  function switchTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
    document.querySelectorAll('.admin-tab-panel').forEach((p) => {
      p.style.display = p.id === `tab-${tabName}` ? 'block' : 'none';
    });
    if (tabName !== 'scanner') stopCameraScanner();
  }

  function setBookingFilter(filter) {
    bookingFilter = filter;
    document.querySelectorAll('.pay-filter-btn').forEach((b) => {
      const active = b.dataset.filter === filter;
      b.classList.toggle('btn-primary', active);
      b.classList.toggle('btn-secondary', !active);
    });
    renderBookingsTable();
  }

  function renderBookingsTable() {
    const q = (document.getElementById('booking-search').value || '').trim().toLowerCase();
    const list = (dashboardData.bookings || []).filter((b) => {
      if (bookingFilter !== 'ALL' && b.status !== bookingFilter) return false;
      if (!q) return true;
      return (
        b.booking_ref.toLowerCase().includes(q) ||
        b.primary_name.toLowerCase().includes(q) ||
        b.primary_email.toLowerCase().includes(q) ||
        b.primary_phone.toLowerCase().includes(q) ||
        b.utr_number.toLowerCase().includes(q)
      );
    });

    const tbody = document.getElementById('bookings-tbody');
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:28px;">No bookings match this filter.</td></tr>`;
      return;
    }

    tbody.innerHTML = list
      .map((b) => {
        const proofHtml = b.screenshot_path
          ? `<button type="button" class="btn btn-ghost btn-sm" onclick="window.AdminApp.viewProof('${escapeHtml(b.screenshot_path)}', '${escapeHtml(b.booking_ref)}', '${escapeHtml(b.utr_number)}')">View Proof</button>`
          : `<span style="color:var(--text-muted);font-size:0.78rem;">No image</span>`;

        const actionsHtml =
          b.status === 'PENDING_VERIFICATION'
            ? `
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn btn-success btn-sm" onclick="window.AdminApp.verifyBooking(${b.id})">✓ Verify</button>
                <button type="button" class="btn btn-danger btn-sm" onclick="window.AdminApp.rejectBooking(${b.id})">✕ Reject</button>
              </div>`
            : `
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${b.status === 'REJECTED' ? `<button type="button" class="btn btn-secondary btn-sm" onclick="window.AdminApp.verifyBooking(${b.id})">Approve</button>` : ''}
                <button type="button" class="btn btn-ghost btn-sm" onclick="window.AdminApp.deleteBooking(${b.id}, '${escapeHtml(b.booking_ref)}')">Delete</button>
              </div>`;

        return `
        <tr>
          <td>
            <div style="font-family:var(--font-mono);font-weight:800;">${escapeHtml(b.booking_ref)}</div>
            <div style="font-size:0.74rem;color:var(--text-muted);">${new Date(b.created_at + 'Z').toLocaleString('en-IN')}</div>
          </td>
          <td>
            <div style="font-weight:700;">${escapeHtml(b.primary_name)}</div>
            <div style="font-size:0.78rem;color:var(--text-secondary);">${escapeHtml(b.primary_email)}</div>
            <div style="font-size:0.78rem;color:var(--text-muted);">${escapeHtml(b.primary_phone)}</div>
          </td>
          <td>
            <div style="font-weight:700;">${escapeHtml(b.tier_name)}</div>
            <div style="font-size:0.78rem;color:var(--text-secondary);">${b.quantity} ticket(s)</div>
          </td>
          <td style="font-weight:800;font-size:0.98rem;">${formatINR(b.total_amount)}</td>
          <td>
            <div style="font-family:var(--font-mono);font-weight:700;">${escapeHtml(b.utr_number)}</div>
            <div style="font-size:0.76rem;color:var(--text-secondary);">${escapeHtml(b.payment_method)}</div>
            ${b.payment_note ? `<div style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(b.payment_note)}</div>` : ''}
          </td>
          <td>${proofHtml}</td>
          <td>
            ${statusBadge(b.status)}
            ${b.rejection_reason ? `<div style="font-size:0.74rem;color:#fca5a5;margin-top:4px;">${escapeHtml(b.rejection_reason)}</div>` : ''}
          </td>
          <td>${actionsHtml}</td>
        </tr>`;
      })
      .join('');
  }

  function renderTicketsTable() {
    const q = (document.getElementById('db-search').value || '').trim().toLowerCase();
    const stFilter = document.getElementById('db-filter-status').value;
    const catFilter = document.getElementById('db-filter-category').value;

    const list = (dashboardData.tickets || []).filter((t) => {
      if (stFilter === 'CHECKED_IN' && !t.checked_in) return false;
      if (stFilter !== 'ALL' && stFilter !== 'CHECKED_IN' && t.status !== stFilter) return false;
      if (catFilter !== 'ALL' && t.category !== catFilter) return false;
      if (!q) return true;
      return (
        t.ticket_id.toLowerCase().includes(q) ||
        t.booking_ref.toLowerCase().includes(q) ||
        t.full_name.toLowerCase().includes(q) ||
        t.email.toLowerCase().includes(q) ||
        t.phone.toLowerCase().includes(q) ||
        (t.institution || '').toLowerCase().includes(q) ||
        (t.roll_or_id || '').toLowerCase().includes(q) ||
        (t.utr_number || '').toLowerCase().includes(q)
      );
    });

    const tbody = document.getElementById('tickets-tbody');
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;color:var(--text-muted);padding:28px;">No attendees match your search.</td></tr>`;
      return;
    }

    tbody.innerHTML = list
      .map(
        (t) => `
      <tr>
        <td>
          <a href="/ticket.html?id=${encodeURIComponent(t.ticket_id)}" target="_blank" style="font-family:var(--font-mono);font-weight:800;color:#ff627d;">${escapeHtml(t.ticket_id)}</a>
          <div style="font-size:0.72rem;color:var(--text-muted);">${escapeHtml(t.booking_ref)}</div>
        </td>
        <td>
          <div style="font-weight:700;">${escapeHtml(t.full_name)}</div>
          <div style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(t.gender || '')} • ${escapeHtml(t.city || '')}</div>
        </td>
        <td>
          <div>${formatDateDisplay(t.dob)}</div>
          <div style="font-size:0.76rem;color:var(--text-secondary);">${t.age} yrs</div>
        </td>
        <td>
          <div>${escapeHtml(t.email)}</div>
          <div style="font-size:0.76rem;color:var(--text-secondary);">${escapeHtml(t.phone)}</div>
        </td>
        <td>
          <div style="font-weight:700;">${escapeHtml(t.category)}</div>
          <div style="font-size:0.76rem;color:var(--text-secondary);">${escapeHtml([t.institution, t.campus, t.grade_or_role].filter(Boolean).join(' • '))}</div>
        </td>
        <td style="font-family:var(--font-mono);font-size:0.8rem;">${escapeHtml(t.roll_or_id || '—')}</td>
        <td>
          <div>${escapeHtml(t.dietary)}</div>
          <div style="font-size:0.74rem;color:var(--text-muted);">Shirt: ${escapeHtml(t.tshirt_size || 'M')}</div>
        </td>
        <td>
          <div>${escapeHtml(t.emergency_name)}</div>
          <div style="font-size:0.76rem;color:var(--text-secondary);">${escapeHtml(t.emergency_phone)}</div>
        </td>
        <td>
          <div>${escapeHtml(t.tier_name)}</div>
          <div style="font-family:var(--font-mono);font-size:0.74rem;color:var(--text-muted);">UTR: ${escapeHtml(t.utr_number)}</div>
        </td>
        <td>${statusBadge(t.status, Boolean(t.checked_in))}</td>
        <td>
          <div style="display:flex;flex-direction:column;gap:5px;">
            <a href="/ticket.html?id=${encodeURIComponent(t.ticket_id)}" target="_blank" class="btn btn-ghost btn-sm">E-Ticket</a>
            ${
              t.status === 'VERIFIED'
                ? `<button type="button" class="btn btn-sm ${t.checked_in ? 'btn-secondary' : 'btn-success'}" onclick="window.AdminApp.toggleCheckIn('${escapeHtml(t.ticket_id)}', ${!t.checked_in})">${t.checked_in ? 'Undo Check-In' : 'Check In'}</button>`
                : ''
            }
          </div>
        </td>
      </tr>`
      )
      .join('');
  }

  function viewProof(path, bookingRef, utr) {
    document.getElementById('modal-title').textContent = `Payment Proof • ${bookingRef}`;
    const isPdf = path.toLowerCase().endsWith('.pdf');
    document.getElementById('modal-body').innerHTML = `
      <div style="margin-bottom:12px;font-size:0.9rem;">UTR / Reference: <strong style="font-family:var(--font-mono);">${escapeHtml(utr)}</strong></div>
      ${
        isPdf
          ? `<iframe src="${escapeHtml(path)}" style="width:100%;height:500px;border:none;border-radius:12px;background:#fff;"></iframe>`
          : `<img src="${escapeHtml(path)}" alt="Payment Screenshot" style="max-width:100%;border-radius:12px;border:1px solid var(--border-subtle);" />`
      }
    `;
    document.getElementById('admin-modal').classList.add('open');
  }

  function closeModal() {
    document.getElementById('admin-modal').classList.remove('open');
  }

  async function verifyBooking(id) {
    try {
      await apiFetch(`/api/admin/bookings/${id}/verify`, { method: 'POST' });
      toast('Payment verified! E-Tickets are now active.', 'success');
      await loadDashboard();
    } catch (err) {
      toast(err.message);
    }
  }

  async function rejectBooking(id) {
    const reason = window.prompt('Reason for rejecting payment (shown to user):', 'UTR not found in bank statement. Please verify and contact desk.');
    if (reason === null) return;
    try {
      await apiFetch(`/api/admin/bookings/${id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason })
      });
      toast('Booking rejected.');
      await loadDashboard();
    } catch (err) {
      toast(err.message);
    }
  }

  async function deleteBooking(id, ref) {
    if (!window.confirm(`Permanently delete booking ${ref} and all its tickets?`)) return;
    try {
      await apiFetch(`/api/admin/bookings/${id}`, { method: 'DELETE' });
      toast(`Deleted ${ref}.`);
      await loadDashboard();
    } catch (err) {
      toast(err.message);
    }
  }

  async function toggleCheckIn(ticketId, checkedIn) {
    try {
      await apiFetch(`/api/admin/tickets/${encodeURIComponent(ticketId)}/checkin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checkedIn })
      });
      toast(checkedIn ? `${ticketId} checked in!` : `Check-in undone for ${ticketId}.`, 'success');
      await loadDashboard();
    } catch (err) {
      toast(err.message);
    }
  }

  // Gate Scanner & WebAudio Chimes
  function playTone(type) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      if (type === 'ok') {
        osc.frequency.setValueAtTime(660, ctx.currentTime);
        osc.frequency.setValueAtTime(880, ctx.currentTime + 0.08);
      } else if (type === 'warn') {
        osc.frequency.setValueAtTime(440, ctx.currentTime);
      } else {
        osc.frequency.setValueAtTime(220, ctx.currentTime);
      }
      gain.gain.setValueAtTime(0.14, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
      osc.start();
      osc.stop(ctx.currentTime + 0.28);
    } catch {
      // AudioContext unavailable
    }
  }

  async function verifyGateScan(code) {
    if (!code) return;
    const autoCheckIn = document.getElementById('gate-auto-checkin').checked;
    const body = document.getElementById('gate-result-body');

    try {
      const res = await fetch('/api/admin/verify-scan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ code, autoCheckIn })
      });
      const data = await res.json();
      const t = data.ticket;

      if (!t) {
        playTone('err');
        body.innerHTML = `<div style="padding:18px;border-radius:14px;background:var(--crimson-bg);border:1px solid rgba(239,68,68,0.4);color:#fca5a5;font-weight:700;">✕ INVALID: ${escapeHtml(data.reason || 'Ticket not found.')}</div>`;
        return;
      }

      if (!data.valid) {
        playTone('err');
      } else if (t.checked_in && !data.checkInChanged) {
        playTone('warn');
      } else {
        playTone('ok');
      }

      body.innerHTML = `
        <div style="padding:18px;border-radius:14px;background:${data.valid ? 'rgba(16,185,129,0.1)' : 'var(--crimson-bg)'};border:1px solid ${data.valid ? 'rgba(16,185,129,0.4)' : 'rgba(239,68,68,0.4)'};margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
            <strong style="font-size:1.1rem;">${data.valid ? (data.checkInChanged ? '✓ VALID & CHECKED IN NOW' : t.checked_in ? '⚠ ALREADY CHECKED IN' : '✓ VALID VERIFIED PASS') : `✕ NOT VALID (${escapeHtml(t.status)})`}</strong>
            ${statusBadge(t.status, Boolean(t.checked_in))}
          </div>
          ${data.reason ? `<div style="margin-top:6px;color:#fca5a5;">${escapeHtml(data.reason)}</div>` : ''}
        </div>

        <div style="display:grid;gap:8px;font-size:0.9rem;">
          <div><span style="color:var(--text-muted);">Delegate:</span> <strong style="font-size:1.1rem;">${escapeHtml(t.full_name)}</strong></div>
          <div><span style="color:var(--text-muted);">Ticket ID:</span> <code style="font-family:var(--font-mono);">${escapeHtml(t.ticket_id)}</code></div>
          <div><span style="color:var(--text-muted);">Category:</span> ${escapeHtml(t.category)} • ${escapeHtml([t.institution, t.grade_or_role, t.roll_or_id].filter(Boolean).join(' • '))}</div>
          <div><span style="color:var(--text-muted);">Pass &amp; Zone:</span> <strong>${escapeHtml(t.tier_name)}</strong> — <span style="color:#ff5d77;">${escapeHtml(t.seat_zone)}</span></div>
          <div><span style="color:var(--text-muted);">DOB / Dietary:</span> ${formatDateDisplay(t.dob)} (${t.age} yrs) • ${escapeHtml(t.dietary)}</div>
          ${t.checked_in_at ? `<div><span style="color:var(--text-muted);">Checked In At:</span> ${new Date(t.checked_in_at).toLocaleString('en-IN')}</div>` : ''}
        </div>

        ${
          t.status === 'VERIFIED'
            ? `<div style="margin-top:16px;">
                 <button type="button" class="btn btn-sm ${t.checked_in ? 'btn-secondary' : 'btn-success'}" onclick="window.AdminApp.toggleCheckIn('${escapeHtml(t.ticket_id)}', ${!t.checked_in}).then(() => window.AdminApp.verifyGateScan('${escapeHtml(t.ticket_id)}'))">
                   ${t.checked_in ? 'Undo Check-In' : 'Confirm Gate Check-In'}
                 </button>
               </div>`
            : ''
        }
      `;

      if (data.checkInChanged) {
        await loadDashboard();
      }
      document.getElementById('gate-code-input').value = '';
    } catch (err) {
      playTone('err');
      toast(err.message);
    }
  }

  async function startCameraScanner() {
    const video = document.getElementById('scanner-video');
    const note = document.getElementById('scanner-cam-note');
    if (!('BarcodeDetector' in window)) {
      note.textContent = 'Browser BarcodeDetector is unavailable in this browser; please use a USB scanner or enter the Ticket ID above.';
      return;
    }
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      video.srcObject = cameraStream;
      video.style.display = 'block';
      document.getElementById('btn-start-cam').style.display = 'none';
      document.getElementById('btn-stop-cam').style.display = 'inline-flex';
      note.textContent = 'Camera active — point at QR code or Code128 barcode.';

      const detector = new window.BarcodeDetector({ formats: ['qr_code', 'code_128'] });
      let lastCode = '';
      let lastAt = 0;

      cameraScanTimer = setInterval(async () => {
        if (video.readyState < 2) return;
        try {
          const codes = await detector.detect(video);
          if (codes.length > 0) {
            const val = codes[0].rawValue;
            if (val && (val !== lastCode || Date.now() - lastAt > 3500)) {
              lastCode = val;
              lastAt = Date.now();
              verifyGateScan(val);
            }
          }
        } catch {
          // ignore frame error
        }
      }, 350);
    } catch (err) {
      note.textContent = `Camera permission error: ${err.message}`;
    }
  }

  function stopCameraScanner() {
    if (cameraScanTimer) {
      clearInterval(cameraScanTimer);
      cameraScanTimer = null;
    }
    if (cameraStream) {
      cameraStream.getTracks().forEach((tr) => tr.stop());
      cameraStream = null;
    }
    const video = document.getElementById('scanner-video');
    if (video) {
      video.srcObject = null;
      video.style.display = 'none';
    }
    const startBtn = document.getElementById('btn-start-cam');
    const stopBtn = document.getElementById('btn-stop-cam');
    if (startBtn) startBtn.style.display = 'inline-flex';
    if (stopBtn) stopBtn.style.display = 'none';
  }

  // Settings
  function renderSettings() {
    const { event, bank, tiers } = dashboardData.config;

    document.getElementById('cfg-bank-accname').value = bank.accountName || '';
    document.getElementById('cfg-bank-name').value = bank.bankName || '';
    document.getElementById('cfg-bank-branch').value = bank.branch || '';
    document.getElementById('cfg-bank-accnum').value = bank.accountNumber || '';
    document.getElementById('cfg-bank-ifsc').value = bank.ifsc || '';
    document.getElementById('cfg-bank-upi').value = bank.upiId || '';
    document.getElementById('cfg-bank-instructions').value = bank.instructions || '';

    const qrPrev = document.getElementById('cfg-qr-preview');
    const qrEmpty = document.getElementById('cfg-qr-empty');
    const qrClear = document.getElementById('cfg-qr-clear');
    if (bank.customQrUrl) {
      qrPrev.src = bank.customQrUrl + '?t=' + Date.now();
      qrPrev.style.display = 'block';
      qrEmpty.style.display = 'none';
      qrClear.style.display = 'inline-flex';
    } else {
      qrPrev.style.display = 'none';
      qrEmpty.style.display = 'block';
      qrClear.style.display = 'none';
    }

    document.getElementById('cfg-ev-theme').value = event.themeTitle || '';
    document.getElementById('cfg-ev-subtitle').value = event.themeSubtitle || '';
    document.getElementById('cfg-ev-datedisp').value = event.dateDisplay || '';
    document.getElementById('cfg-ev-dateiso').value = event.dateISO || '';
    document.getElementById('cfg-ev-time').value = event.timeDisplay || '';
    document.getElementById('cfg-ev-gates').value = event.gatesOpen || '';
    document.getElementById('cfg-ev-venue').value = event.venueName || '';
    document.getElementById('cfg-ev-addr').value = event.venueAddress || '';
    document.getElementById('cfg-ev-email').value = event.contactEmail || '';
    document.getElementById('cfg-ev-capacity').value = event.totalCapacity || 300;
    document.getElementById('cfg-ev-manual').checked = event.requireManualVerification !== false;

    document.getElementById('cfg-tiers-list').innerHTML = (tiers || [])
      .map(
        (t, idx) => `
      <div class="attendee-box" style="margin-bottom:0;" data-tier-idx="${idx}">
        <div class="form-grid-3">
          <div class="field">
            <label>Tier Name</label>
            <input class="input tier-inp" data-k="name" value="${escapeHtml(t.name)}" />
          </div>
          <div class="field">
            <label>Price (INR ₹)</label>
            <input type="number" class="input tier-inp" data-k="price" value="${Number(t.price)}" />
          </div>
          <div class="field">
            <label>Seat Quota</label>
            <input type="number" class="input tier-inp" data-k="quota" value="${Number(t.quota)}" />
          </div>
          <div class="field">
            <label>Badge Label</label>
            <input class="input tier-inp" data-k="badge" value="${escapeHtml(t.badge || '')}" />
          </div>
          <div class="field">
            <label>Seat Zone</label>
            <input class="input tier-inp" data-k="seatZone" value="${escapeHtml(t.seatZone || '')}" />
          </div>
          <div class="field" style="justify-content:flex-end;">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:22px;">
              <input type="checkbox" class="tier-inp" data-k="active" ${t.active !== false ? 'checked' : ''} />
              Active on Booking Page
            </label>
          </div>
        </div>
      </div>`
      )
      .join('');
  }

  async function uploadCustomQr(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('qrImage', file);
    try {
      const res = await fetch('/api/admin/payment-qr', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed.');
      toast('Custom Bank QR code uploaded!', 'success');
      await loadDashboard();
    } catch (err) {
      toast(err.message);
    }
  }

  async function clearCustomQr() {
    try {
      await apiFetch('/api/admin/payment-qr', { method: 'DELETE' });
      toast('Removed custom QR (reverted to auto-generated UPI QR).');
      await loadDashboard();
    } catch (err) {
      toast(err.message);
    }
  }

  async function saveAllSettings() {
    const currentTiers = dashboardData.config.tiers || [];
    const updatedTiers = Array.from(document.querySelectorAll('[data-tier-idx]')).map((box, idx) => {
      const base = { ...currentTiers[idx] };
      box.querySelectorAll('.tier-inp').forEach((inp) => {
        const k = inp.dataset.k;
        if (inp.type === 'checkbox') base[k] = inp.checked;
        else if (inp.type === 'number') base[k] = Number(inp.value) || 0;
        else base[k] = inp.value;
      });
      return base;
    });

    const payload = {
      bank: {
        accountName: document.getElementById('cfg-bank-accname').value.trim(),
        bankName: document.getElementById('cfg-bank-name').value.trim(),
        branch: document.getElementById('cfg-bank-branch').value.trim(),
        accountNumber: document.getElementById('cfg-bank-accnum').value.trim(),
        ifsc: document.getElementById('cfg-bank-ifsc').value.trim(),
        upiId: document.getElementById('cfg-bank-upi').value.trim(),
        instructions: document.getElementById('cfg-bank-instructions').value.trim()
      },
      event: {
        themeTitle: document.getElementById('cfg-ev-theme').value.trim(),
        themeSubtitle: document.getElementById('cfg-ev-subtitle').value.trim(),
        dateDisplay: document.getElementById('cfg-ev-datedisp').value.trim(),
        dateISO: document.getElementById('cfg-ev-dateiso').value,
        timeDisplay: document.getElementById('cfg-ev-time').value.trim(),
        gatesOpen: document.getElementById('cfg-ev-gates').value.trim(),
        venueName: document.getElementById('cfg-ev-venue').value.trim(),
        venueAddress: document.getElementById('cfg-ev-addr').value.trim(),
        contactEmail: document.getElementById('cfg-ev-email').value.trim(),
        totalCapacity: Number(document.getElementById('cfg-ev-capacity').value) || 300,
        requireManualVerification: document.getElementById('cfg-ev-manual').checked
      },
      tiers: updatedTiers
    };

    const newPass = document.getElementById('cfg-new-passcode').value.trim();
    if (newPass) payload.newPasscode = newPass;

    try {
      await apiFetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      document.getElementById('cfg-new-passcode').value = '';
      toast('All bank, QR & event settings saved to SQLite!', 'success');
      await loadDashboard();
    } catch (err) {
      toast(err.message);
    }
  }

  function renderAuditAndAnalytics() {
    const a = dashboardData.analytics;
    const renderBreakdown = (elId, map) => {
      const entries = Object.entries(map || {});
      document.getElementById(elId).innerHTML =
        entries.length === 0
          ? '<div style="color:var(--text-muted);font-size:0.85rem;">No attendees yet.</div>'
          : entries
              .map(
                ([k, v]) => `
            <div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px dashed var(--border-subtle);font-size:0.9rem;">
              <span>${escapeHtml(k)}</span>
              <strong>${v}</strong>
            </div>`
              )
              .join('');
    };

    renderBreakdown('breakdown-category', a.categoryBreakdown);
    renderBreakdown('breakdown-dietary', a.dietaryBreakdown);

    const logs = dashboardData.auditLogs || [];
    document.getElementById('audit-tbody').innerHTML = logs
      .map(
        (l) => `
      <tr>
        <td style="white-space:nowrap;font-size:0.78rem;color:var(--text-muted);">${new Date(l.created_at + 'Z').toLocaleString('en-IN')}</td>
        <td><strong style="font-family:var(--font-mono);font-size:0.8rem;">${escapeHtml(l.action)}</strong></td>
        <td>${escapeHtml(l.actor)}</td>
        <td style="font-family:var(--font-mono);font-size:0.8rem;">${escapeHtml(l.target_id || '—')}</td>
        <td style="font-size:0.78rem;color:var(--text-secondary);">${escapeHtml(l.details || '')}</td>
      </tr>`
      )
      .join('');
  }

  function downloadExport(kind) {
    window.open(`/api/admin/export/${kind}?token=${encodeURIComponent(token)}`, '_blank');
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    logout,
    refresh: loadDashboard,
    switchTab,
    setBookingFilter,
    viewProof,
    closeModal,
    verifyBooking,
    rejectBooking,
    deleteBooking,
    toggleCheckIn,
    verifyGateScan,
    startCameraScanner,
    stopCameraScanner,
    clearCustomQr,
    saveAllSettings,
    downloadExport
  };
})();
