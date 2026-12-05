window.AdminApp = (() => {
  const { escapeHtml, formatINR, renderLockup, statusBadge, toast, formatDateDisplay } = window.TEDxBrand;
  const SB = window.TEDxSupabase;

  let currentUser = null;
  let dashboardData = null;
  let bookingFilter = 'PENDING_VERIFICATION';
  let cameraStream = null;
  let cameraScanTimer = null;

  async function init() {
    document.getElementById('nav-brand').innerHTML = renderLockup({});
    document.getElementById('admin-gate-lockup').innerHTML = renderLockup({});
    document.getElementById('admin-google-btn-wrap').innerHTML = SB.renderGoogleButton('Sign in with Google', 'admin-google-btn');

    document.getElementById('booking-search').addEventListener('input', renderBookingsTable);
    document.getElementById('db-search').addEventListener('input', renderTicketsTable);
    document.getElementById('db-filter-status').addEventListener('change', renderTicketsTable);
    document.getElementById('db-filter-category').addEventListener('change', renderTicketsTable);
    document.getElementById('gate-scan-form').addEventListener('submit', (e) => {
      e.preventDefault();
      verifyGateScan(document.getElementById('gate-code-input').value.trim());
    });
    document.getElementById('cfg-qr-file').addEventListener('change', uploadCustomQr);

    const session = await SB.getSession();
    await handleAuth(session?.user || null);

    SB.client.auth.onAuthStateChange(async (_event, nextSession) => {
      await handleAuth(nextSession?.user || null);
    });
  }

  async function handleAuth(user) {
    currentUser = user;
    SB.renderNavUserChip(user, 'nav-user-slot');

    const loginView = document.getElementById('login-view');
    const dashView = document.getElementById('dashboard-view');
    const deniedBox = document.getElementById('admin-denied-box');

    if (!user) {
      loginView.style.display = 'block';
      dashView.style.display = 'none';
      deniedBox.style.display = 'none';
      return;
    }

    if (!SB.isAdminUser(user)) {
      loginView.style.display = 'block';
      dashView.style.display = 'none';
      deniedBox.style.display = 'block';
      deniedBox.innerHTML = `
        <strong>Access Denied:</strong> <code style="font-family:var(--font-mono);color:#fff;">${escapeHtml(user.email)}</code> is not authorized for Organizer Admin access.
        <div style="margin-top:12px;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.TEDxSupabase.signOut()">Sign out &amp; Switch Google Account</button>
        </div>
      `;
      return;
    }

    deniedBox.style.display = 'none';
    loginView.style.display = 'none';
    dashView.style.display = 'block';

    const hashTab = (window.location.hash || '').replace('#', '');
    if (['payments', 'database', 'scanner', 'settings', 'audit'].includes(hashTab)) {
      switchTab(hashTab);
    }

    await loadDashboard();
  }

  function logout() {
    stopCameraScanner();
    SB.signOut();
  }

  async function loadDashboard() {
    if (!currentUser || !SB.isAdminUser(currentUser)) return;
    try {
      const [
        { data: bookings, error: bkErr },
        { data: ticketsRaw, error: tkErr },
        { data: auditLogs },
        { data: settingsRows, error: stErr }
      ] = await Promise.all([
        SB.client.from('bookings').select('*').order('id', { ascending: false }),
        SB.client
          .from('tickets')
          .select('*, bookings(utr_number, payment_method, screenshot_path, total_amount, rejection_reason, verified_at)')
          .order('id', { ascending: false }),
        SB.client.from('audit_logs').select('*').order('id', { ascending: false }).limit(50),
        SB.client.from('settings').select('key, value')
      ]);

      if (bkErr || tkErr || stErr) {
        const msg = (bkErr || tkErr || stErr).message;
        throw new Error(`Supabase error: ${msg}. Make sure you ran supabase/schema.sql in your Supabase SQL Editor.`);
      }

      const tickets = (ticketsRaw || []).map((t) => {
        const b = Array.isArray(t.bookings) ? t.bookings[0] : t.bookings || {};
        return {
          ...t,
          utr_number: b.utr_number || '',
          payment_method: b.payment_method || '',
          screenshot_path: b.screenshot_path || '',
          total_amount: b.total_amount || 0,
          rejection_reason: b.rejection_reason || '',
          verified_at: b.verified_at || null
        };
      });

      const cfgMap = {};
      for (const r of settingsRows || []) cfgMap[r.key] = r.value;
      const event = cfgMap.event || {};
      const bank = cfgMap.bank || {};
      const tiers = cfgMap.tiers || [];
      const outroom = cfgMap.outroom || { enabled: false, eventUrl: '' };

      let verifiedRevenue = 0;
      let pendingRevenue = 0;
      let pendingBookings = 0;
      let verifiedBookings = 0;
      let rejectedBookings = 0;

      for (const b of bookings || []) {
        if (b.status === 'VERIFIED') {
          verifiedRevenue += Number(b.total_amount || 0);
          verifiedBookings++;
        } else if (b.status === 'PENDING_VERIFICATION') {
          pendingRevenue += Number(b.total_amount || 0);
          pendingBookings++;
        } else if (b.status === 'REJECTED') {
          rejectedBookings++;
        }
      }

      let verifiedTickets = 0;
      let pendingTickets = 0;
      let checkedInCount = 0;
      const categoryBreakdown = {};
      const dietaryBreakdown = {};

      for (const t of tickets) {
        if (t.status === 'VERIFIED') verifiedTickets++;
        if (t.status === 'PENDING_VERIFICATION') pendingTickets++;
        if (t.checked_in) checkedInCount++;
        if (t.status !== 'REJECTED') {
          categoryBreakdown[t.category] = (categoryBreakdown[t.category] || 0) + 1;
          const cityKey = t.city || 'Coimbatore';
          dietaryBreakdown[cityKey] = (dietaryBreakdown[cityKey] || 0) + 1;
        }
      }

      dashboardData = {
        analytics: {
          verifiedRevenue,
          pendingRevenue,
          pendingBookings,
          verifiedBookings,
          rejectedBookings,
          totalTickets: verifiedTickets + pendingTickets,
          verifiedTickets,
          pendingTickets,
          checkedInCount,
          totalCapacity: Number(event.totalCapacity || 100),
          categoryBreakdown,
          dietaryBreakdown
        },
        bookings: bookings || [],
        tickets,
        auditLogs: auditLogs || [],
        config: {
          event,
          bank: { ...bank, customQrUrl: bank.customQrPath || '' },
          tiers,
          outroom
        }
      };

      document.getElementById('nav-brand').innerHTML = renderLockup(event);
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
                <button type="button" class="btn btn-success btn-sm" onclick="window.AdminApp.verifyBooking(${b.id}, '${escapeHtml(b.booking_ref)}')">✓ Verify</button>
                <button type="button" class="btn btn-danger btn-sm" onclick="window.AdminApp.rejectBooking(${b.id}, '${escapeHtml(b.booking_ref)}')">✕ Reject</button>
              </div>`
            : `
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${b.status === 'REJECTED' ? `<button type="button" class="btn btn-secondary btn-sm" onclick="window.AdminApp.verifyBooking(${b.id}, '${escapeHtml(b.booking_ref)}')">Approve</button>` : ''}
                <button type="button" class="btn btn-ghost btn-sm" onclick="window.AdminApp.deleteBooking(${b.id}, '${escapeHtml(b.booking_ref)}')">Delete</button>
              </div>`;

        return `
        <tr>
          <td>
            <div style="font-family:var(--font-mono);font-weight:800;">${escapeHtml(b.booking_ref)}</div>
            <div style="font-size:0.74rem;color:var(--text-muted);">${new Date(b.created_at).toLocaleString('en-IN')}</div>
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
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:28px;">No attendees match your search.</td></tr>`;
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
          <div style="font-size:0.76rem;color:var(--text-secondary);">${escapeHtml(t.institution || '—')}</div>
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

  function openBulkVerifyModal() {
    const pending = (dashboardData?.bookings || []).filter((b) => b.status === 'PENDING_VERIFICATION');
    document.getElementById('modal-title').textContent = '⚡ Bulk Auto-Verify Bank Statement / SMS';
    document.getElementById('modal-body').innerHTML = `
      <p style="margin:0 0 12px;font-size:0.86rem;color:var(--text-secondary);">
        Ask the bank account holder to copy-paste their bank statement rows (CSV/text) or forwarded SMS credit alerts below. We will automatically match every pending booking's <strong>UTR</strong> (${pending.length} pending).
      </p>
      <textarea id="bulk-stmt-text" class="textarea" rows="7" placeholder="Paste bank statement CSV, passbook lines, or UPI SMS alerts here..."></textarea>
      <div style="margin-top:12px;display:flex;gap:10px;flex-wrap:wrap;">
        <button type="button" class="btn btn-primary btn-sm" onclick="window.AdminApp.scanBulkStatement()">Find Matching UTRs</button>
      </div>
      <div id="bulk-match-results" style="margin-top:16px;"></div>
    `;
    document.getElementById('admin-modal').classList.add('open');
  }

  function scanBulkStatement() {
    const text = (document.getElementById('bulk-stmt-text').value || '').toUpperCase();
    const out = document.getElementById('bulk-match-results');
    if (!text.trim()) {
      out.innerHTML = '<div style="color:#fca5a5;font-size:0.85rem;">Paste bank statement or SMS text first.</div>';
      return;
    }

    const pending = (dashboardData?.bookings || []).filter((b) => b.status === 'PENDING_VERIFICATION');
    const matched = pending.filter((b) => {
      const utr = (b.utr_number || '').trim().toUpperCase();
      return utr.length >= 6 && text.includes(utr);
    });

    if (matched.length === 0) {
      out.innerHTML = '<div style="color:var(--amber);font-size:0.86rem;">No pending UTR numbers matched this text.</div>';
      return;
    }

    out.innerHTML = `
      <div style="margin-bottom:10px;font-weight:800;color:var(--green);">Found ${matched.length} matching pending booking(s):</div>
      <div style="display:grid;gap:8px;margin-bottom:14px;">
        ${matched
          .map(
            (b) => `
          <div style="padding:10px 12px;border-radius:10px;background:var(--bg-obsidian);border:1px solid var(--border-subtle);display:flex;justify-content:space-between;align-items:center;gap:10px;">
            <div>
              <strong>${escapeHtml(b.primary_name)}</strong> (${escapeHtml(b.booking_ref)})
              <div style="font-family:var(--font-mono);font-size:0.78rem;color:var(--text-secondary);">UTR: ${escapeHtml(b.utr_number)} • ${formatINR(b.total_amount)}</div>
            </div>
            <span class="status-pill status-VERIFIED">Matched</span>
          </div>`
          )
          .join('')}
      </div>
      <button type="button" class="btn btn-success" id="bulk-verify-confirm-btn" onclick="window.AdminApp.confirmBulkVerify([${matched.map((m) => m.id).join(',')}])">
        ✓ Verify All ${matched.length} Matched Booking(s)
      </button>
    `;
  }

  async function confirmBulkVerify(ids) {
    const btn = document.getElementById('bulk-verify-confirm-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Verifying...';
    }
    try {
      const now = new Date().toISOString();
      for (const id of ids) {
        await SB.client
          .from('bookings')
          .update({ status: 'VERIFIED', rejection_reason: null, verified_by: currentUser.email, verified_at: now })
          .eq('id', id);
        await SB.client.from('tickets').update({ status: 'VERIFIED' }).eq('booking_id', id);
      }
      await SB.client.from('audit_logs').insert({
        actor_id: currentUser.id,
        action: 'BULK_STATEMENT_VERIFIED',
        actor: currentUser.email,
        target_id: `${ids.length} bookings`,
        details: { ids }
      });
      toast(`Verified ${ids.length} booking(s)!`, 'success');
      closeModal();
      await loadDashboard();
    } catch (err) {
      toast(err.message);
    }
  }

  async function verifyBooking(id, ref) {
    try {
      const now = new Date().toISOString();
      const { error: e1 } = await SB.client
        .from('bookings')
        .update({ status: 'VERIFIED', rejection_reason: null, verified_by: currentUser.email, verified_at: now })
        .eq('id', id);
      if (e1) throw e1;

      const { error: e2 } = await SB.client
        .from('tickets')
        .update({ status: 'VERIFIED' })
        .eq('booking_id', id);
      if (e2) throw e2;

      await SB.client.from('audit_logs').insert({
        actor_id: currentUser.id,
        action: 'BOOKING_VERIFIED',
        actor: currentUser.email,
        target_id: ref || String(id),
        details: { verified_at: now }
      });

      toast('Payment verified! E-Tickets are now active.', 'success');
      await loadDashboard();
    } catch (err) {
      toast(err.message);
    }
  }

  async function rejectBooking(id, ref) {
    const reason = window.prompt('Reason for rejecting payment (shown to user):', 'UTR not found in bank statement. Please verify and contact desk.');
    if (reason === null) return;
    try {
      const now = new Date().toISOString();
      const { error: e1 } = await SB.client
        .from('bookings')
        .update({ status: 'REJECTED', rejection_reason: reason, verified_by: currentUser.email, verified_at: now })
        .eq('id', id);
      if (e1) throw e1;

      const { error: e2 } = await SB.client
        .from('tickets')
        .update({ status: 'REJECTED', checked_in: false, checked_in_at: null })
        .eq('booking_id', id);
      if (e2) throw e2;

      await SB.client.from('audit_logs').insert({
        actor_id: currentUser.id,
        action: 'BOOKING_REJECTED',
        actor: currentUser.email,
        target_id: ref || String(id),
        details: { reason }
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
      const { error } = await SB.client.from('bookings').delete().eq('id', id);
      if (error) throw error;
      await SB.client.from('audit_logs').insert({
        actor_id: currentUser.id,
        action: 'BOOKING_DELETED',
        actor: currentUser.email,
        target_id: ref
      });
      toast(`Deleted ${ref}.`);
      await loadDashboard();
    } catch (err) {
      toast(err.message);
    }
  }

  async function toggleCheckIn(ticketId, checkedIn) {
    try {
      const now = checkedIn ? new Date().toISOString() : null;
      const { error } = await SB.client
        .from('tickets')
        .update({ checked_in: checkedIn, checked_in_at: now })
        .eq('ticket_id', ticketId);
      if (error) throw error;

      await SB.client.from('audit_logs').insert({
        actor_id: currentUser.id,
        action: checkedIn ? 'GATE_CHECKIN' : 'GATE_CHECKIN_UNDO',
        actor: currentUser.email,
        target_id: ticketId
      });

      toast(checkedIn ? `${ticketId} checked in!` : `Check-in undone for ${ticketId}.`, 'success');
      await loadDashboard();
    } catch (err) {
      toast(err.message);
    }
  }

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
      // ignore
    }
  }

  async function verifyGateScan(code) {
    if (!code) return;
    const autoCheckIn = document.getElementById('gate-auto-checkin').checked;
    const body = document.getElementById('gate-result-body');

    try {
      let ticketIdQuery = code;
      let providedSig = null;

      if (code.startsWith('TEDXCSA|')) {
        const parts = code.split('|');
        ticketIdQuery = parts[1] || '';
        providedSig = parts[2] || null;
      } else if (code.includes('id=')) {
        try {
          const u = new URL(code.startsWith('http') ? code : `https://tedx.local/${code}`);
          ticketIdQuery = u.searchParams.get('id') || code;
        } catch {
          // ignore
        }
      }

      const norm = ticketIdQuery.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const { data: row } = await SB.client
        .from('tickets')
        .select('*')
        .or(`ticket_id.ilike.${ticketIdQuery},barcode_payload.ilike.${norm}`)
        .maybeSingle();

      if (!row) {
        playTone('err');
        body.innerHTML = `<div style="padding:18px;border-radius:14px;background:var(--crimson-bg);border:1px solid rgba(239,68,68,0.4);color:#fca5a5;font-weight:700;">✕ INVALID: Ticket ID not found in Supabase database.</div>`;
        return;
      }

      if (providedSig && providedSig !== row.signature) {
        playTone('err');
        body.innerHTML = `<div style="padding:18px;border-radius:14px;background:var(--crimson-bg);border:1px solid rgba(239,68,68,0.4);color:#fca5a5;font-weight:700;">✕ INVALID SIGNATURE: Counterfeit or altered QR code!</div>`;
        return;
      }

      let checkInChanged = false;
      if (autoCheckIn && row.status === 'VERIFIED' && !row.checked_in) {
        const now = new Date().toISOString();
        await SB.client.from('tickets').update({ checked_in: true, checked_in_at: now }).eq('id', row.id);
        row.checked_in = true;
        row.checked_in_at = now;
        checkInChanged = true;
        await SB.client.from('audit_logs').insert({
          actor_id: currentUser.id,
          action: 'GATE_CHECKIN',
          actor: currentUser.email,
          target_id: row.ticket_id,
          details: { name: row.full_name }
        });
      }

      const valid = row.status === 'VERIFIED';
      if (!valid) playTone('err');
      else if (row.checked_in && !checkInChanged) playTone('warn');
      else playTone('ok');

      body.innerHTML = `
        <div style="padding:18px;border-radius:14px;background:${valid ? 'rgba(16,185,129,0.1)' : 'var(--crimson-bg)'};border:1px solid ${valid ? 'rgba(16,185,129,0.4)' : 'rgba(239,68,68,0.4)'};margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
            <strong style="font-size:1.1rem;">${valid ? (checkInChanged ? '✓ VALID & CHECKED IN NOW' : row.checked_in ? '⚠ ALREADY CHECKED IN' : '✓ VALID VERIFIED PASS') : `✕ NOT VALID (${escapeHtml(row.status)})`}</strong>
            ${statusBadge(row.status, Boolean(row.checked_in))}
          </div>
        </div>

        <div style="display:grid;gap:8px;font-size:0.9rem;">
          <div><span style="color:var(--text-muted);">Delegate:</span> <strong style="font-size:1.1rem;">${escapeHtml(row.full_name)}</strong></div>
          <div><span style="color:var(--text-muted);">Ticket ID:</span> <code style="font-family:var(--font-mono);">${escapeHtml(row.ticket_id)}</code></div>
          <div><span style="color:var(--text-muted);">Category:</span> ${escapeHtml(row.category)} • ${escapeHtml(row.institution || '—')}</div>
          <div><span style="color:var(--text-muted);">Pass &amp; Zone:</span> <strong>${escapeHtml(row.tier_name)}</strong> — <span style="color:#ff5d77;">${escapeHtml(row.seat_zone)}</span></div>
          <div><span style="color:var(--text-muted);">DOB / City:</span> ${formatDateDisplay(row.dob)} (${row.age} yrs) • ${escapeHtml(row.city || 'Coimbatore')}</div>
          ${row.checked_in_at ? `<div><span style="color:var(--text-muted);">Checked In At:</span> ${new Date(row.checked_in_at).toLocaleString('en-IN')}</div>` : ''}
        </div>

        ${
          valid
            ? `<div style="margin-top:16px;">
                 <button type="button" class="btn btn-sm ${row.checked_in ? 'btn-secondary' : 'btn-success'}" onclick="window.AdminApp.toggleCheckIn('${escapeHtml(row.ticket_id)}', ${!row.checked_in}).then(() => window.AdminApp.verifyGateScan('${escapeHtml(row.ticket_id)}'))">
                   ${row.checked_in ? 'Undo Check-In' : 'Confirm Gate Check-In'}
                 </button>
               </div>`
            : ''
        }
      `;

      if (checkInChanged) await loadDashboard();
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
          // ignore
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

  function renderSettings() {
    const { event, bank, tiers, outroom } = dashboardData.config;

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
      qrPrev.src = bank.customQrUrl;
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
    document.getElementById('cfg-ev-map').value = event.venueMapUrl || 'https://share.google/V2NxaaXZuupWZ4OjQ';
    document.getElementById('cfg-ev-email').value = event.contactEmail || '';
    document.getElementById('cfg-ev-capacity').value = event.totalCapacity || 100;
    document.getElementById('cfg-ev-manual').checked = event.requireManualVerification !== false;

    document.getElementById('cfg-outroom-enabled').checked = Boolean(outroom?.enabled);
    document.getElementById('cfg-outroom-url').value = outroom?.eventUrl || '';
    document.getElementById('cfg-outroom-webhook').value = `${window.location.origin}/api/webhooks/outroom`;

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
          <div class="field">
            <label>Sale Window Start (ISO +05:30)</label>
            <input class="input tier-inp" data-k="saleStart" value="${escapeHtml(t.saleStart || '')}" placeholder="2026-12-06T00:00:00+05:30" style="font-family:var(--font-mono);font-size:0.8rem;" />
          </div>
          <div class="field">
            <label>Sale Window End (ISO +05:30)</label>
            <input class="input tier-inp" data-k="saleEnd" value="${escapeHtml(t.saleEnd || '')}" placeholder="2026-12-12T23:59:59+05:30" style="font-family:var(--font-mono);font-size:0.8rem;" />
          </div>
          <div class="field">
            <label>Window Label</label>
            <input class="input tier-inp" data-k="windowLabel" value="${escapeHtml(t.windowLabel || '')}" placeholder="Dec 6 – Dec 12" />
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
    try {
      const ext = (file.name.split('.').pop() || 'png').toLowerCase();
      const objectPath = `bank-qr/qr_${Date.now()}.${ext}`;
      const { error: upErr } = await SB.client.storage
        .from(SB.STORAGE_BUCKET)
        .upload(objectPath, file, { upsert: true, contentType: file.type });
      if (upErr) throw upErr;

      const { data: pub } = SB.client.storage.from(SB.STORAGE_BUCKET).getPublicUrl(objectPath);
      const nextBank = { ...(dashboardData.config.bank || {}), customQrPath: pub.publicUrl };
      delete nextBank.customQrUrl;

      const { error: stErr } = await SB.client
        .from('settings')
        .upsert({ key: 'bank', value: nextBank, updated_at: new Date().toISOString() });
      if (stErr) throw stErr;

      toast('Custom Bank QR code uploaded to Supabase Storage!', 'success');
      await loadDashboard();
    } catch (err) {
      toast(err.message);
    }
  }

  async function clearCustomQr() {
    try {
      const nextBank = { ...(dashboardData.config.bank || {}), customQrPath: '' };
      delete nextBank.customQrUrl;
      await SB.client.from('settings').upsert({ key: 'bank', value: nextBank, updated_at: new Date().toISOString() });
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

    const bankPayload = {
      ...(dashboardData.config.bank || {}),
      accountName: document.getElementById('cfg-bank-accname').value.trim(),
      bankName: document.getElementById('cfg-bank-name').value.trim(),
      branch: document.getElementById('cfg-bank-branch').value.trim(),
      accountNumber: document.getElementById('cfg-bank-accnum').value.trim(),
      ifsc: document.getElementById('cfg-bank-ifsc').value.trim(),
      upiId: document.getElementById('cfg-bank-upi').value.trim(),
      instructions: document.getElementById('cfg-bank-instructions').value.trim()
    };
    delete bankPayload.customQrUrl;

    const eventPayload = {
      ...(dashboardData.config.event || {}),
      themeTitle: document.getElementById('cfg-ev-theme').value.trim(),
      themeSubtitle: document.getElementById('cfg-ev-subtitle').value.trim(),
      dateDisplay: document.getElementById('cfg-ev-datedisp').value.trim(),
      dateISO: document.getElementById('cfg-ev-dateiso').value,
      timeDisplay: document.getElementById('cfg-ev-time').value.trim(),
      gatesOpen: document.getElementById('cfg-ev-gates').value.trim(),
      venueName: document.getElementById('cfg-ev-venue').value.trim(),
      venueAddress: document.getElementById('cfg-ev-addr').value.trim(),
      venueMapUrl: document.getElementById('cfg-ev-map').value.trim() || 'https://share.google/V2NxaaXZuupWZ4OjQ',
      contactEmail: document.getElementById('cfg-ev-email').value.trim(),
      totalCapacity: Number(document.getElementById('cfg-ev-capacity').value) || 100,
      requireManualVerification: document.getElementById('cfg-ev-manual').checked
    };

    const outroomPayload = {
      enabled: document.getElementById('cfg-outroom-enabled').checked,
      eventUrl: document.getElementById('cfg-outroom-url').value.trim(),
      autoVerifyWebhook: true
    };

    try {
      const now = new Date().toISOString();
      const { error } = await SB.client.from('settings').upsert([
        { key: 'bank', value: bankPayload, updated_at: now },
        { key: 'event', value: eventPayload, updated_at: now },
        { key: 'tiers', value: updatedTiers, updated_at: now },
        { key: 'outroom', value: outroomPayload, updated_at: now }
      ]);
      if (error) throw error;

      await SB.client.from('audit_logs').insert({
        actor_id: currentUser.id,
        action: 'SETTINGS_UPDATED',
        actor: currentUser.email,
        target_id: 'system'
      });

      toast('All Bank, Outroom, Event & Tier settings saved to Supabase!', 'success');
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
        <td style="white-space:nowrap;font-size:0.78rem;color:var(--text-muted);">${new Date(l.created_at).toLocaleString('en-IN')}</td>
        <td><strong style="font-family:var(--font-mono);font-size:0.8rem;">${escapeHtml(l.action)}</strong></td>
        <td>${escapeHtml(l.actor)}</td>
        <td style="font-family:var(--font-mono);font-size:0.8rem;">${escapeHtml(l.target_id || '—')}</td>
        <td style="font-size:0.78rem;color:var(--text-secondary);">${escapeHtml(l.details ? JSON.stringify(l.details) : '')}</td>
      </tr>`
      )
      .join('');
  }

  function downloadExport(kind) {
    if (!dashboardData) return;
    const tickets = dashboardData.tickets || [];
    const bookings = dashboardData.bookings || [];

    if (kind === 'json') {
      const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), bookings, tickets }, null, 2)], {
        type: 'application/json'
      });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'tedx-cs-academy-supabase-export.json';
      a.click();
      return;
    }

    const headers = [
      'ticket_id', 'booking_ref', 'status', 'checked_in', 'checked_in_at',
      'tier_name', 'seat_zone', 'full_name', 'dob', 'age', 'gender',
      'email', 'phone', 'category', 'institution', 'campus',
      'grade_or_role', 'roll_or_id', 'city', 'dietary', 'tshirt_size',
      'emergency_name', 'emergency_phone', 'referral_source',
      'payment_method', 'utr_number', 'total_amount', 'verified_at', 'created_at'
    ];
    const esc = (v) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [headers.join(','), ...tickets.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tedx-cs-academy-attendees.csv';
    a.click();
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    logout,
    refresh: loadDashboard,
    switchTab,
    setBookingFilter,
    viewProof,
    closeModal,
    openBulkVerifyModal,
    scanBulkStatement,
    confirmBulkVerify,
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
