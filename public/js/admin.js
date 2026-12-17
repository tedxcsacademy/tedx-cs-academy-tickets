window.AdminApp = (() => {
  const { escapeHtml, formatINR, renderLockup, statusBadge, toast, formatDateDisplay } = window.TEDxBrand;
  const SB = window.TEDxSupabase;

  let currentUser = null;
  let dashboardData = null;
  let bookingFilter = 'ALL';
  let userFilter = 'ALL';
  let googleUsersList = [];
  let html5QrScanner = null;
  let scannerActive = false;
  let scannerPaused = false;
  let availableCameras = [];
  let currentCameraIdx = 0;
  let torchEnabled = false;
  let soundEnabled = true;
  let scanInFlight = false;
  let lastScannedCode = '';
  let lastScannedAt = 0;

  async function init() {
    document.getElementById('nav-brand').innerHTML = renderLockup({});
    document.getElementById('admin-gate-lockup').innerHTML = renderLockup({});
    document.getElementById('admin-google-btn-wrap').innerHTML = SB.renderGoogleButton('Sign in with Google', 'admin-google-btn');

    document.getElementById('booking-search').addEventListener('input', renderBookingsTable);
    document.getElementById('users-search')?.addEventListener('input', renderGoogleUsers);
    document.getElementById('db-search').addEventListener('input', renderTicketsTable);
    document.getElementById('db-filter-source')?.addEventListener('change', renderTicketsTable);
    document.getElementById('db-filter-status').addEventListener('change', renderTicketsTable);
    document.getElementById('db-filter-category').addEventListener('change', renderTicketsTable);
    document.getElementById('gate-scan-form').addEventListener('submit', (e) => {
      e.preventDefault();
      verifyGateScan(document.getElementById('gate-code-input').value.trim());
    });
    document.getElementById('scanner-file-input')?.addEventListener('change', scanPhotoFile);
    document.getElementById('scan-overlay')?.addEventListener('click', (e) => {
      if (e.target.id === 'scan-overlay' && !scanInFlight) dismissScanOverlay();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && document.getElementById('scan-overlay')?.classList.contains('open') && !scanInFlight) {
        dismissScanOverlay();
      }
    });
    document.getElementById('cfg-qr-file').addEventListener('change', uploadCustomQr);

    const session = await SB.getSession();
    await handleAuth(session?.user || null);

    SB.client.auth.onAuthStateChange(async (event, nextSession) => {
      if (event === 'INITIAL_SESSION') return;
      await handleAuth(nextSession?.user || null);
    });
  }

  let lastAdminAuthKey;

  async function handleAuth(user) {
    const authKey = user ? `${user.id}:${user.email || ''}` : 'guest';
    if (authKey === lastAdminAuthKey) return;
    lastAdminAuthKey = authKey;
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
    if (['payments', 'database', 'scanner', 'users', 'settings', 'audit'].includes(hashTab)) {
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
        { data: settingsRows, error: stErr },
        { data: usersRpc, error: usersErr }
      ] = await Promise.all([
        SB.client.from('bookings').select('*').order('id', { ascending: false }),
        SB.client
          .from('tickets')
          .select('*, bookings(utr_number, payment_method, screenshot_path, total_amount, rejection_reason, verified_at)')
          .order('id', { ascending: false }),
        SB.client.from('audit_logs').select('*').order('id', { ascending: false }).limit(50),
        SB.client.from('settings').select('key, value'),
        SB.client.rpc('admin_get_google_users')
      ]);

      googleUsersList = !usersErr && Array.isArray(usersRpc) ? usersRpc : [];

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
        if (getTicketSource(t) === 'LUNCH_COUPON') continue;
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

      // Self-heal legacy Lunch/Snack/Hostel rows whose tier_id was saved under early-bird/standard
      const legacyCouponTickets = tickets.filter((t) => {
        const src = getTicketSource(t);
        return (src === 'LUNCH_COUPON' || src === 'HOSTEL_BULK') && (t.tier_id === 'early-bird' || t.tier_id === 'standard');
      });
      if (legacyCouponTickets.length > 0) {
        try {
          const updatesByTier = {
            'lunch-coupon': [],
            'snack-coupon': [],
            'hostel-pass': []
          };
          const bookingUpdatesByTier = {
            'lunch-coupon': new Set(),
            'snack-coupon': new Set(),
            'hostel-pass': new Set()
          };
          for (const t of legacyCouponTickets) {
            const targetTier = getTicketSource(t) === 'LUNCH_COUPON' ? (isSnackCoupon(t) ? 'snack-coupon' : 'lunch-coupon') : 'hostel-pass';
            t.tier_id = targetTier;
            updatesByTier[targetTier].push(t.id);
            if (t.booking_id) bookingUpdatesByTier[targetTier].add(t.booking_id);
          }
          for (const [targetTier, ids] of Object.entries(updatesByTier)) {
            for (let i = 0; i < ids.length; i += 100) {
              await SB.client.from('tickets').update({ tier_id: targetTier }).in('id', ids.slice(i, i + 100));
            }
          }
          for (const [targetTier, bSet] of Object.entries(bookingUpdatesByTier)) {
            const bIds = Array.from(bSet);
            for (let i = 0; i < bIds.length; i += 100) {
              await SB.client.from('bookings').update({ tier_id: targetTier }).in('id', bIds.slice(i, i + 100));
            }
          }
        } catch {
          // non-fatal background cleanup
        }
      }

      document.getElementById('nav-brand').innerHTML = renderLockup(event);
      renderAll();
    } catch (err) {
      toast(err.message);
    }
  }

  function isSnackCoupon(item) {
    const tid = String(item?.ticket_id || '').toUpperCase();
    const ref = String(item?.booking_ref || '').toUpperCase();
    const pm = String(item?.payment_method || '').toUpperCase();
    const rs = String(item?.referral_source || '').toLowerCase();
    const cat = String(item?.category || '').toLowerCase();
    return (
      tid.startsWith('TEDXSNACK') ||
      ref.startsWith('TEDX-SN-') ||
      pm === 'SNACK_COUPON' ||
      rs.includes('snack') ||
      cat.includes('snack')
    );
  }

  function getBookingSource(b) {
    const pm = String(b?.payment_method || '').toUpperCase();
    const ref = String(b?.booking_ref || '').toUpperCase();
    if (pm === 'LUNCH_COUPON' || pm === 'SNACK_COUPON' || ref.startsWith('TEDX-LN-') || ref.startsWith('TEDX-SN-')) {
      return 'LUNCH_COUPON';
    }
    if (pm === 'HOSTEL_BULK' || ref.startsWith('TEDX-HS-')) return 'HOSTEL_BULK';
    if (pm.includes('SCEENE') || ref.startsWith('SC-') || ref.startsWith('TEDX-SC-')) return 'SCEENE';
    return 'UPI_MANUAL';
  }

  function getTicketSource(t) {
    const rs = String(t?.referral_source || '').toLowerCase();
    const ref = String(t?.booking_ref || '').toUpperCase();
    const tid = String(t?.ticket_id || '').toUpperCase();
    if (
      rs.includes('lunch') ||
      rs.includes('snack') ||
      ref.startsWith('TEDX-LN-') ||
      ref.startsWith('TEDX-SN-') ||
      tid.startsWith('TEDXLUNCH') ||
      tid.startsWith('TEDXSNACK')
    ) {
      return 'LUNCH_COUPON';
    }
    if (rs.includes('hostel') || ref.startsWith('TEDX-HS-')) return 'HOSTEL_BULK';
    if (rs.includes('sceene') || ref.startsWith('SC-') || ref.startsWith('TEDX-SC-')) return 'SCEENE';
    const b = (dashboardData?.bookings || []).find((x) => x.id === t.booking_id || x.booking_ref === t.booking_ref);
    return b ? getBookingSource(b) : 'UPI_MANUAL';
  }

  function renderAll() {
    if (!dashboardData) return;
    renderStats();
    renderHostelWorkspace();
    renderLunchWorkspace();
    renderBookingsTable();
    renderTicketsTable();
    renderGoogleUsers();
    renderSettings();
    renderAuditAndAnalytics();
  }

  /** Group verified passes or coupons by institution/batch name and render shared management cards. */
  function buildBatchWorkspaceCards(tickets, opts) {
    const groupsMap = new Map();
    for (const t of tickets) {
      const grp = (t.institution || opts.defaultGroup).trim() || opts.defaultGroup;
      if (!groupsMap.has(grp)) groupsMap.set(grp, { groupName: grp, tickets: [], doneCount: 0 });
      const entry = groupsMap.get(grp);
      entry.tickets.push(t);
      if (t.checked_in) entry.doneCount++;
    }

    return Array.from(groupsMap.values())
      .map((g) => {
        const total = g.tickets.length;
        const pct = total > 0 ? Math.round((g.doneCount / total) * 100) : 0;
        const encGrp = escapeHtml(g.groupName);
        const rowsHtml = g.tickets
          .map(
            (t) => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 8px;border-radius:8px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.06);">
              <div style="min-width:0;">
                <div style="font-size:0.8rem;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(t.full_name)}</div>
                <div style="font-family:var(--font-mono);font-size:0.7rem;color:var(--text-muted);">${escapeHtml(t.ticket_id)} • ${t.checked_in ? `<span style="color:${opts.accentColor};">${opts.doneLabel}</span>` : opts.pendingLabel}</div>
              </div>
              <button type="button" class="btn btn-danger btn-sm" style="padding:4px 8px;font-size:0.72rem;" onclick="window.AdminApp.deleteTicket('${escapeHtml(t.ticket_id)}')">🗑 Delete</button>
            </div>`
          )
          .join('');
        return `
          <div class="hostel-batch-card">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
              <div>
                <div style="font-weight:800;color:#fff;font-size:0.98rem;">${opts.icon} ${encGrp}</div>
                <div style="font-size:0.78rem;color:var(--text-secondary);margin-top:2px;">
                  ${opts.summaryLine(total)} • <strong style="color:${opts.accentColor};">${g.doneCount} / ${total} ${opts.doneLabel}</strong> (${pct}%)
                </div>
              </div>
              <span class="${opts.badgeClass}" style="${opts.badgeStyle}">${opts.badgeText}</span>
            </div>
            <div class="hostel-progress-track">
              <div class="${opts.progressClass}" style="width:${pct}%;${opts.progressStyle || ''}"></div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary btn-sm" data-group="${encGrp}" onclick="window.AdminApp.${opts.printFn}(this.dataset.group)">${opts.printLabel}</button>
              <button type="button" class="btn btn-secondary btn-sm" data-group="${encGrp}" onclick="window.AdminApp.${opts.csvFn}(this.dataset.group)">⬇ CSV</button>
              <button type="button" class="btn btn-ghost btn-sm" data-group="${encGrp}" onclick="window.AdminApp.filterDatabaseByGroup(this.dataset.group)">Inspect List →</button>
              <button type="button" class="btn btn-danger btn-sm" data-group="${encGrp}" onclick="window.AdminApp.${opts.deleteFn}(this.dataset.group)">🗑 Delete Batch</button>
            </div>
            <details style="margin-top:4px;">
              <summary style="cursor:pointer;font-size:0.78rem;font-weight:700;color:var(--text-secondary);user-select:none;">${opts.manageLabel} (${total})</summary>
              <div style="display:grid;gap:6px;margin-top:8px;max-height:220px;overflow:auto;padding-right:2px;">
                ${rowsHtml}
              </div>
            </details>
          </div>`;
      })
      .join('');
  }

  function renderHostelWorkspace() {
    const listEl = document.getElementById('hostel-batches-list');
    const hostelTickets = (dashboardData?.tickets || []).filter((t) => t.status === 'VERIFIED' && getTicketSource(t) === 'HOSTEL_BULK');
    const pillEl = document.getElementById('hostel-count-pill');
    const delAllBtn = document.getElementById('delete-all-hostel-btn');
    if (pillEl) pillEl.textContent = hostelTickets.length;
    if (delAllBtn) delAllBtn.style.display = hostelTickets.length > 0 ? 'inline-flex' : 'none';
    if (!listEl) return;

    if (hostelTickets.length === 0) {
      listEl.innerHTML = `
        <div style="padding:18px;border-radius:14px;background:var(--bg-obsidian);border:1px dashed var(--border-subtle);text-align:center;">
          <div style="font-weight:800;color:#fff;margin-bottom:4px;">No Hostel QR Batches Yet</div>
          <div style="font-size:0.82rem;color:var(--text-secondary);">Use the form on the left to generate physical cut-ready QR passes for Hostel students.</div>
        </div>`;
      return;
    }

    listEl.innerHTML = buildBatchWorkspaceCards(hostelTickets, {
      defaultGroup: 'CS Academy Hostel',
      icon: '🏫',
      accentColor: '#38bdf8',
      doneLabel: 'Checked In',
      pendingLabel: 'Unused',
      badgeClass: 'status-pill status-VERIFIED',
      badgeStyle: 'font-size:0.7rem;',
      badgeText: 'READY TO PRINT',
      progressClass: 'hostel-progress-fill',
      summaryLine: (total) => `${total} Verified Pass${total === 1 ? '' : 'es'}`,
      printFn: 'printHostelGroup',
      printLabel: '🖨 Print Physical Passes',
      csvFn: 'downloadHostelGroupCsv',
      deleteFn: 'deleteHostelGroup',
      manageLabel: 'Manage Individual Passes'
    });
  }

  function printHostelGroup(groupName) {
    const tickets = (dashboardData?.tickets || []).filter(
      (t) => t.status === 'VERIFIED' && getTicketSource(t) === 'HOSTEL_BULK' && ((t.institution || 'CS Academy Hostel').trim() || 'CS Academy Hostel') === groupName
    );
    if (tickets.length === 0) {
      toast('No verified passes in this group.');
      return;
    }
    printTicketQrSheet(tickets, `TEDx CS Academy — ${groupName}`);
  }

  function downloadHostelGroupCsv(groupName) {
    const tickets = (dashboardData?.tickets || []).filter(
      (t) => t.status === 'VERIFIED' && getTicketSource(t) === 'HOSTEL_BULK' && ((t.institution || 'CS Academy Hostel').trim() || 'CS Academy Hostel') === groupName
    );
    if (tickets.length === 0) return;
    exportTicketQrCsv(tickets, `tedx-hostel-${groupName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`);
  }

  function printAllHostelOnly() {
    const tickets = (dashboardData?.tickets || []).filter((t) => t.status === 'VERIFIED' && getTicketSource(t) === 'HOSTEL_BULK');
    if (tickets.length === 0) {
      toast('No hostel passes generated yet.');
      return;
    }
    printTicketQrSheet(tickets, 'TEDx CS Academy — All Physical Hostel Passes');
  }

  function renderLunchWorkspace() {
    const listEl = document.getElementById('lunch-batches-list');
    const mealTickets = (dashboardData?.tickets || []).filter((t) => t.status === 'VERIFIED' && getTicketSource(t) === 'LUNCH_COUPON');
    const redeemedCount = mealTickets.filter((t) => t.checked_in).length;
    const pillEl = document.getElementById('lunch-count-pill');
    const delAllBtn = document.getElementById('delete-all-lunch-btn');
    if (pillEl) {
      pillEl.textContent = mealTickets.length > 0 ? `${redeemedCount}/${mealTickets.length}` : '0';
    }
    if (delAllBtn) delAllBtn.style.display = mealTickets.length > 0 ? 'inline-flex' : 'none';
    if (!listEl) return;

    if (mealTickets.length === 0) {
      listEl.innerHTML = `
        <div style="padding:18px;border-radius:14px;background:var(--bg-obsidian);border:1px dashed var(--border-subtle);text-align:center;">
          <div style="font-weight:800;color:#fff;margin-bottom:4px;">No Meal Coupons Generated Yet</div>
          <div style="font-size:0.82rem;color:var(--text-secondary);">Pick Lunch (Gold/Amber) or Snack (Teal/Mint) on the left to generate 10-per-A4 coupons.</div>
        </div>`;
      return;
    }

    const lunchTickets = mealTickets.filter((t) => !isSnackCoupon(t));
    const snackTickets = mealTickets.filter((t) => isSnackCoupon(t));

    const snackCards =
      snackTickets.length > 0
        ? buildBatchWorkspaceCards(snackTickets, {
            defaultGroup: 'TEDx Tea & Snack Break',
            icon: '☕',
            accentColor: '#2dd4bf',
            doneLabel: 'Redeemed',
            pendingLabel: 'Valid',
            badgeClass: 'status-pill',
            badgeStyle: 'font-size:0.7rem;background:rgba(20,184,166,0.18);color:#5eead4;border:1px solid rgba(45,212,191,0.45);',
            badgeText: 'SNACK • 10 PER A4',
            progressClass: 'lunch-progress-fill',
            progressStyle: 'background:linear-gradient(90deg,#0d9488,#2dd4bf);',
            summaryLine: (total) => `${total} Snack Coupon${total === 1 ? '' : 's'} (${Math.ceil(total / 10)} A4 page${Math.ceil(total / 10) === 1 ? '' : 's'})`,
            printFn: 'printSnackGroup',
            printLabel: '🖨 Print / Save Teal A4 PDF',
            csvFn: 'downloadSnackGroupCsv',
            deleteFn: 'deleteSnackGroup',
            manageLabel: 'Manage Individual Snack Coupons'
          })
        : '';

    const lunchCards =
      lunchTickets.length > 0
        ? buildBatchWorkspaceCards(lunchTickets, {
            defaultGroup: 'TEDx Official Lunch',
            icon: '🍽',
            accentColor: '#fbbf24',
            doneLabel: 'Redeemed',
            pendingLabel: 'Valid',
            badgeClass: 'status-pill',
            badgeStyle: 'font-size:0.7rem;background:rgba(245,158,11,0.16);color:#fcd34d;border:1px solid rgba(245,158,11,0.38);',
            badgeText: 'LUNCH • 10 PER A4',
            progressClass: 'lunch-progress-fill',
            summaryLine: (total) => `${total} Lunch Coupon${total === 1 ? '' : 's'} (${Math.ceil(total / 10)} A4 page${Math.ceil(total / 10) === 1 ? '' : 's'})`,
            printFn: 'printLunchGroup',
            printLabel: '🖨 Print / Save Gold A4 PDF',
            csvFn: 'downloadLunchGroupCsv',
            deleteFn: 'deleteLunchGroup',
            manageLabel: 'Manage Individual Lunch Coupons'
          })
        : '';

    listEl.innerHTML = snackCards + lunchCards;
  }

  function printLunchGroup(groupName) {
    const tickets = (dashboardData?.tickets || []).filter(
      (t) =>
        t.status === 'VERIFIED' &&
        getTicketSource(t) === 'LUNCH_COUPON' &&
        !isSnackCoupon(t) &&
        ((t.institution || 'TEDx Official Lunch').trim() || 'TEDx Official Lunch') === groupName
    );
    if (tickets.length === 0) {
      toast('No lunch coupons in this batch.');
      return;
    }
    printLunchCouponSheet(tickets, `TEDx Lunch Coupons — ${groupName}`);
  }

  function printSnackGroup(groupName) {
    const tickets = (dashboardData?.tickets || []).filter(
      (t) =>
        t.status === 'VERIFIED' &&
        getTicketSource(t) === 'LUNCH_COUPON' &&
        isSnackCoupon(t) &&
        ((t.institution || 'TEDx Tea & Snack Break').trim() || 'TEDx Tea & Snack Break') === groupName
    );
    if (tickets.length === 0) {
      toast('No snack coupons in this batch.');
      return;
    }
    printLunchCouponSheet(tickets, `TEDx Snack Coupons — ${groupName}`);
  }

  function downloadLunchGroupCsv(groupName) {
    const tickets = (dashboardData?.tickets || []).filter(
      (t) =>
        t.status === 'VERIFIED' &&
        getTicketSource(t) === 'LUNCH_COUPON' &&
        !isSnackCoupon(t) &&
        ((t.institution || 'TEDx Official Lunch').trim() || 'TEDx Official Lunch') === groupName
    );
    if (tickets.length === 0) return;
    exportTicketQrCsv(tickets, `tedx-lunch-coupons-${groupName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`);
  }

  function downloadSnackGroupCsv(groupName) {
    const tickets = (dashboardData?.tickets || []).filter(
      (t) =>
        t.status === 'VERIFIED' &&
        getTicketSource(t) === 'LUNCH_COUPON' &&
        isSnackCoupon(t) &&
        ((t.institution || 'TEDx Tea & Snack Break').trim() || 'TEDx Tea & Snack Break') === groupName
    );
    if (tickets.length === 0) return;
    exportTicketQrCsv(tickets, `tedx-snack-coupons-${groupName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`);
  }

  function printAllLunchCoupons() {
    const tickets = (dashboardData?.tickets || []).filter((t) => t.status === 'VERIFIED' && getTicketSource(t) === 'LUNCH_COUPON');
    if (tickets.length === 0) {
      toast('No meal coupons generated yet.');
      return;
    }
    printLunchCouponSheet(tickets, 'TEDx CS Academy — Lunch & Snack Coupons');
  }

  function printBookingQrBatch(bookingRef) {
    const tickets = (dashboardData?.tickets || []).filter((t) => t.booking_ref === bookingRef && t.status === 'VERIFIED');
    if (tickets.length === 0) {
      toast('No verified tickets found for this batch.');
      return;
    }
    if (getTicketSource(tickets[0]) === 'LUNCH_COUPON') {
      printLunchCouponSheet(tickets, `TEDx Lunch Coupons — ${bookingRef}`);
      return;
    }
    printTicketQrSheet(tickets, `TEDx CS Academy — Batch ${bookingRef}`);
  }

  function filterDatabaseByGroup(groupName) {
    const inp = document.getElementById('db-search');
    const src = document.getElementById('db-filter-source');
    if (inp) inp.value = groupName || '';
    if (src) src.value = 'HOSTEL_BULK';
    renderTicketsTable();
    switchTab('database');
  }

  function renderStats() {
    const a = dashboardData.analytics;
    const allBookings = dashboardData.bookings || [];
    const allTickets = dashboardData.tickets || [];

    const sceeneTicketsList = allTickets.filter((t) => t.status === 'VERIFIED' && getTicketSource(t) === 'SCEENE');
    const hostelTicketsList = allTickets.filter((t) => t.status === 'VERIFIED' && getTicketSource(t) === 'HOSTEL_BULK');
    const lunchTicketsList = allTickets.filter((t) => t.status === 'VERIFIED' && getTicketSource(t) === 'LUNCH_COUPON');
    const directTicketsList = allTickets.filter((t) => t.status === 'VERIFIED' && getTicketSource(t) === 'UPI_MANUAL');
    const sceeneCount = sceeneTicketsList.length;
    const hostelCount = hostelTicketsList.length;
    const hostelCheckedIn = hostelTicketsList.filter((t) => t.checked_in).length;
    const otherTicketsCount = directTicketsList.length;
    const delegateTotal = sceeneCount + hostelCount + otherTicketsCount;

    const verifiedBks = allBookings.filter((b) => b.status === 'VERIFIED');
    const sceeneBks = verifiedBks.filter((b) => getBookingSource(b) === 'SCEENE');
    const sceeneRevenue = sceeneBks.reduce((sum, b) => sum + Number(b.total_amount || 0), 0);
    const otherRevenue = Math.max(0, a.verifiedRevenue - sceeneRevenue);
    const sceeneQuota = Number(dashboardData?.config?.event?.totalCapacity || 100);

    const pillEl = document.getElementById('pending-count-pill');
    if (pillEl) {
      pillEl.textContent = a.pendingBookings > 0 ? `${sceeneCount} • ${a.pendingBookings} pending` : `${sceeneCount}`;
    }
    const scanCheckedEl = document.getElementById('scan-stat-checkedin');
    const scanVerEl = document.getElementById('scan-stat-verified');
    if (scanCheckedEl) scanCheckedEl.textContent = hostelCheckedIn;
    if (scanVerEl) scanVerEl.textContent = hostelCount;
    renderRecentCheckIns();

    document.getElementById('admin-stats-row').innerHTML = `
      <div class="stat-card">
        <div class="stat-label">🎟 Sceene Registrations</div>
        <div class="stat-value" style="color:var(--green);">${sceeneCount} <span style="font-size:0.95rem;color:var(--text-muted);font-weight:600;">/ ${sceeneQuota}</span></div>
        <div style="font-size:0.78rem;color:var(--text-muted);margin-top:4px;">${sceeneBks.length} synced order${sceeneBks.length === 1 ? '' : 's'} • ${formatINR(sceeneRevenue)} on Sceene</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">🏫 Hostel Desk Passes</div>
        <div class="stat-value">${hostelCount}</div>
        <div style="font-size:0.78rem;color:var(--text-muted);margin-top:4px;"><strong style="color:#38bdf8;">${hostelCheckedIn} checked in</strong> • ${Math.max(0, hostelCount - hostelCheckedIn)} awaiting desk</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">👥 Combined Attendance</div>
        <div class="stat-value">${delegateTotal}</div>
        <div style="font-size:0.78rem;color:var(--text-muted);margin-top:4px;">${sceeneCount} Sceene + ${hostelCount} Hostel${otherTicketsCount > 0 ? ` + ${otherTicketsCount} Direct` : ''}${lunchTicketsList.length > 0 ? ` • ${lunchTicketsList.length} Meal Coupons` : ''}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">💰 Accounts Summary</div>
        <div class="stat-value" style="color:var(--green);">${formatINR(a.verifiedRevenue)}</div>
        <div style="font-size:0.78rem;color:var(--text-muted);margin-top:4px;">${formatINR(sceeneRevenue)} Sceene${otherRevenue > 0 ? ` • ${formatINR(otherRevenue)} Direct` : ''}${a.pendingBookings > 0 ? ` • ${a.pendingBookings} pending` : ''}</div>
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

  function setUserFilter(filter) {
    userFilter = filter;
    document.querySelectorAll('.user-filter-btn').forEach((b) => {
      const active = b.dataset.ufilter === filter;
      b.classList.toggle('btn-primary', active);
      b.classList.toggle('btn-secondary', !active);
    });
    renderGoogleUsers();
  }

  function filterDatabaseByEmail(email) {
    const inp = document.getElementById('db-search');
    if (inp) inp.value = email || '';
    renderTicketsTable();
    switchTab('database');
  }

  /** Recompute each signed-in account's true booking/ticket counts excluding admin-fallback Hostel/Meal batches. */
  function getGoogleUsersWithTrueCounts() {
    const rawList = Array.isArray(googleUsersList) ? googleUsersList : [];
    const allBookings = dashboardData?.bookings || [];
    const allTickets = dashboardData?.tickets || [];
    return rawList.map((u) => {
      const uEmail = String(u.email || '').trim().toLowerCase();
      const ownedBookings = allBookings.filter((b) => {
        const src = getBookingSource(b);
        if (src === 'LUNCH_COUPON') return false;
        if (src === 'HOSTEL_BULK') return false;
        const bEmail = String(b.primary_email || '').trim().toLowerCase();
        if (uEmail && bEmail && bEmail === uEmail) return true;
        return b.user_id === u.user_id && src === 'UPI_MANUAL';
      });
      const ownedTickets = allTickets.filter((t) => {
        const src = getTicketSource(t);
        if (src === 'LUNCH_COUPON') return false;
        const tEmail = String(t.email || '').trim().toLowerCase();
        if (src === 'HOSTEL_BULK') {
          return Boolean(uEmail && uEmail !== 'tedxcsacademy@gmail.com' && tEmail && tEmail === uEmail);
        }
        if (uEmail && tEmail && tEmail === uEmail) return true;
        return t.user_id === u.user_id && src === 'UPI_MANUAL';
      });
      return {
        ...u,
        bookings_count: ownedBookings.length,
        verified_bookings: ownedBookings.filter((b) => b.status === 'VERIFIED').length,
        pending_bookings: ownedBookings.filter((b) => b.status === 'PENDING_VERIFICATION').length,
        active_tickets: ownedTickets.filter((t) => t.status === 'PENDING_VERIFICATION' || t.status === 'VERIFIED').length
      };
    });
  }

  function renderGoogleUsers() {
    const list = getGoogleUsersWithTrueCounts();
    const pill = document.getElementById('users-count-pill');
    if (pill) pill.textContent = list.length;

    const allTickets = dashboardData?.tickets || [];
    const totalConfirmedPasses = allTickets.filter(
      (t) => t.status === 'VERIFIED' && getTicketSource(t) !== 'LUNCH_COUPON'
    ).length;

    const totalUsers = list.length;
    const bookedUsers = list.filter((u) => Number(u.bookings_count || 0) > 0 || Number(u.active_tickets || 0) > 0).length;
    const onlySignedIn = Math.max(0, totalUsers - bookedUsers);
    const linkedPassesTotal = list.reduce((sum, u) => sum + Number(u.active_tickets || 0), 0);
    const unlinkedPasses = Math.max(0, totalConfirmedPasses - linkedPassesTotal);

    const statsRow = document.getElementById('users-stats-row');
    if (statsRow) {
      statsRow.innerHTML = `
        <div class="stat-card">
          <div class="stat-label">Total Google Logins</div>
          <div class="stat-value">${totalUsers}</div>
          <div style="font-size:0.78rem;color:var(--text-muted);margin-top:4px;">Unique Google accounts</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Confirmed Passes</div>
          <div class="stat-value" style="color:var(--green);">${totalConfirmedPasses}</div>
          <div style="font-size:0.78rem;color:var(--text-muted);margin-top:4px;">${bookedUsers} Google accounts matched${unlinkedPasses > 0 ? ` • ${unlinkedPasses} non-login/guest` : ''}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Signed In Only</div>
          <div class="stat-value" style="color:var(--amber);">${onlySignedIn}</div>
          <div style="font-size:0.78rem;color:var(--text-muted);margin-top:4px;">No pass linked to account</div>
        </div>
      `;
    }

    const q = (document.getElementById('users-search')?.value || '').trim().toLowerCase();
    const filtered = list.filter((u) => {
      const hasBooking = Number(u.bookings_count || 0) > 0 || Number(u.active_tickets || 0) > 0;
      if (userFilter === 'BOOKED' && !hasBooking) return false;
      if (userFilter === 'NOT_BOOKED' && hasBooking) return false;
      if (!q) return true;
      return (
        String(u.email || '').toLowerCase().includes(q) ||
        String(u.full_name || '').toLowerCase().includes(q)
      );
    });

    const tbody = document.getElementById('users-tbody');
    if (!tbody) return;
    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:28px;">No Google sign-ins match this filter yet.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((u) => {
        const verifiedBk = Number(u.verified_bookings || 0);
        const pendingBk = Number(u.pending_bookings || 0);
        const activeTk = Number(u.active_tickets || 0);
        const totalBk = Number(u.bookings_count || 0);
        const badges = [];
        if (verifiedBk > 0) {
          badges.push(`<span class="status-pill status-VERIFIED">✓ ${verifiedBk} Verified (${activeTk} pass)</span>`);
        }
        if (pendingBk > 0) {
          badges.push(`<span class="status-pill status-PENDING_VERIFICATION">◷ ${pendingBk} Pending</span>`);
        }
        if (totalBk === 0 && activeTk === 0) {
          badges.push(`<span class="status-pill" style="background:rgba(255,255,255,0.06);color:var(--text-secondary);border:1px solid var(--border-subtle);">Signed In Only</span>`);
        } else if (verifiedBk === 0 && pendingBk === 0 && activeTk === 0 && totalBk > 0) {
          badges.push(`<span class="status-pill status-REJECTED">✕ Rejected Booking</span>`);
        } else if (verifiedBk === 0 && activeTk > 0) {
          badges.push(`<span class="status-pill status-VERIFIED">✓ ${activeTk} Pass</span>`);
        }

        const initial = escapeHtml((u.full_name || u.email || '?').trim().charAt(0).toUpperCase());
        const avatarHtml = u.avatar_url
          ? `<img src="${escapeHtml(u.avatar_url)}" alt="" style="width:34px;height:34px;border-radius:50%;object-fit:cover;flex-shrink:0;" referrerpolicy="no-referrer" />`
          : `<div style="width:34px;height:34px;border-radius:50%;background:rgba(235,0,40,0.18);border:1px solid rgba(235,0,40,0.45);color:#ff6b84;display:grid;place-items:center;font-weight:800;font-size:0.85rem;flex-shrink:0;">${initial}</div>`;

        const firstSign = u.created_at ? new Date(u.created_at).toLocaleString('en-IN') : '—';
        const lastSign = u.last_sign_in_at ? new Date(u.last_sign_in_at).toLocaleString('en-IN') : firstSign;

        return `
          <tr>
            <td>
              <div style="display:flex;align-items:center;gap:10px;">
                ${avatarHtml}
                <div>
                  <div style="font-weight:700;color:#fff;">${escapeHtml(u.full_name || 'Google User')}</div>
                  <div style="font-size:0.74rem;color:var(--text-muted);text-transform:capitalize;">via ${escapeHtml(u.provider || 'google')}</div>
                </div>
              </div>
            </td>
            <td style="font-family:var(--font-mono);font-size:0.84rem;">${escapeHtml(u.email || '—')}</td>
            <td><div style="display:flex;gap:6px;flex-wrap:wrap;">${badges.join('')}</div></td>
            <td style="font-size:0.8rem;color:var(--text-secondary);white-space:nowrap;">${escapeHtml(firstSign)}</td>
            <td style="font-size:0.8rem;color:#fff;white-space:nowrap;">${escapeHtml(lastSign)}</td>
            <td>
              ${
                totalBk > 0 || activeTk > 0
                  ? `<button type="button" class="btn btn-secondary btn-sm" onclick="window.AdminApp.filterDatabaseByEmail('${escapeHtml(u.email)}')">View Passes →</button>`
                  : `<span style="font-size:0.78rem;color:var(--text-muted);">No passes yet</span>`
              }
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function downloadUsersExport() {
    const rows = getGoogleUsersWithTrueCounts();
    const headers = [
      'email', 'full_name', 'provider', 'bookings_count',
      'verified_bookings', 'pending_bookings', 'active_tickets',
      'created_at', 'last_sign_in_at'
    ];
    const esc = (v) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [headers.join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tedx-cs-academy-google-signins.csv';
    a.click();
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

        const bkSrc = getBookingSource(b);
        const srcTagHtml =
          bkSrc === 'LUNCH_COUPON'
            ? '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.68rem;font-weight:800;background:rgba(245,158,11,0.18);color:#fcd34d;margin-bottom:4px;">🍽 LUNCH COUPON</span>'
            : bkSrc === 'HOSTEL_BULK'
            ? '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.68rem;font-weight:800;background:rgba(235,0,40,0.16);color:#ff6b84;margin-bottom:4px;">🏫 HOSTEL BULK</span>'
            : bkSrc === 'SCEENE'
            ? '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.68rem;font-weight:800;background:rgba(16,185,129,0.16);color:#6ee7b7;margin-bottom:4px;">🎟 SCEENE</span>'
            : '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.68rem;font-weight:800;background:rgba(255,255,255,0.08);color:var(--text-secondary);margin-bottom:4px;">UPI</span>';
        const printBtnHtml =
          bkSrc === 'HOSTEL_BULK' && b.status === 'VERIFIED'
            ? `<button type="button" class="btn btn-primary btn-sm" onclick="window.AdminApp.printBookingQrBatch('${escapeHtml(b.booking_ref)}')">🖨 Print QRs</button>`
            : '';

        const actionsHtml =
          b.status === 'PENDING_VERIFICATION'
            ? `
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn btn-success btn-sm" onclick="window.AdminApp.verifyBooking(${Number(b.id)}, '${escapeHtml(b.booking_ref)}')">✓ Verify</button>
                <button type="button" class="btn btn-danger btn-sm" onclick="window.AdminApp.rejectBooking(${Number(b.id)}, '${escapeHtml(b.booking_ref)}')">✕ Reject</button>
                <button type="button" class="btn btn-ghost btn-sm" onclick="window.AdminApp.deleteBooking(${Number(b.id)}, '${escapeHtml(b.booking_ref)}')">Remove</button>
              </div>`
            : b.status === 'VERIFIED'
            ? `
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${printBtnHtml}
                <button type="button" class="btn btn-secondary btn-sm" onclick="window.AdminApp.rejectBooking(${Number(b.id)}, '${escapeHtml(b.booking_ref)}')">Revoke</button>
                <button type="button" class="btn btn-danger btn-sm" onclick="window.AdminApp.deleteBooking(${Number(b.id)}, '${escapeHtml(b.booking_ref)}')">Remove</button>
              </div>`
            : `
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn btn-secondary btn-sm" onclick="window.AdminApp.verifyBooking(${Number(b.id)}, '${escapeHtml(b.booking_ref)}')">Approve</button>
                <button type="button" class="btn btn-danger btn-sm" onclick="window.AdminApp.deleteBooking(${Number(b.id)}, '${escapeHtml(b.booking_ref)}')">Remove</button>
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
            ${srcTagHtml}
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
    const srcFilter = document.getElementById('db-filter-source')?.value || 'ALL';
    const stFilter = document.getElementById('db-filter-status').value;
    const catFilter = document.getElementById('db-filter-category').value;

    const list = (dashboardData.tickets || []).filter((t) => {
      if (srcFilter !== 'ALL' && getTicketSource(t) !== srcFilter) return false;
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
          <a href="/ticket?id=${encodeURIComponent(t.ticket_id)}" target="_blank" style="font-family:var(--font-mono);font-weight:800;color:#ff627d;">${escapeHtml(t.ticket_id)}</a>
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
        <td>
          ${statusBadge(t.status, Boolean(t.checked_in))}
          ${
            t.status === 'VERIFIED'
              ? t.email_sent_at
                ? `<div style="font-size:0.72rem;color:#34d399;font-weight:700;margin-top:4px;">✉ Email Sent</div>`
                : `<div style="font-size:0.72rem;color:var(--amber);font-weight:700;margin-top:4px;">✉ Email Pending</div>`
              : ''
          }
        </td>
        <td>
          <div style="display:flex;flex-direction:column;gap:5px;">
            <a href="/ticket?id=${encodeURIComponent(t.ticket_id)}" target="_blank" class="btn btn-ghost btn-sm">E-Ticket</a>
            ${
              t.status === 'VERIFIED'
                ? `<button type="button" class="btn btn-sm ${t.checked_in ? 'btn-secondary' : 'btn-success'}" onclick="window.AdminApp.toggleCheckIn('${escapeHtml(t.ticket_id)}', ${!t.checked_in})">${t.checked_in ? 'Undo Check-In' : 'Check In'}</button>
                   <button type="button" class="btn btn-secondary btn-sm" onclick="window.AdminApp.printBookingQrBatch('${escapeHtml(t.booking_ref)}')">🖨 Print QR</button>
                   <button type="button" class="btn btn-primary btn-sm" onclick="window.AdminApp.sendTicketEmail({ ticketId: '${escapeHtml(t.ticket_id)}', forceResend: ${Boolean(t.email_sent_at)} })">${t.email_sent_at ? '↻ Resend Email' : '✉ Send E-Ticket'}</button>
                   <button type="button" class="btn btn-secondary btn-sm" onclick="window.AdminApp.revokeTicket(${Number(t.id)})">Revoke</button>`
                : ''
            }
            <button type="button" class="btn btn-danger btn-sm" onclick="window.AdminApp.deleteTicket(${Number(t.id)})">Remove</button>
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
        Paste bank statement rows (CSV/text) or forwarded SMS/email credit alerts below. Matches every pending booking by <strong>UTR</strong> or <strong>Unique Paise Amount</strong> (e.g. 1199.42) (${pending.length} pending).
      </p>
      <textarea id="bulk-stmt-text" class="textarea" rows="7" placeholder="Paste bank statement CSV, passbook lines, or UPI SMS alerts here..."></textarea>
      <div style="margin-top:12px;display:flex;gap:10px;flex-wrap:wrap;">
        <button type="button" class="btn btn-primary btn-sm" onclick="window.AdminApp.scanBulkStatement()">Find Matching UTRs / Amounts</button>
      </div>
      <div id="bulk-match-results" style="margin-top:16px;"></div>
    `;
    document.getElementById('admin-modal').classList.add('open');
  }

  function scanBulkStatement() {
    const raw = document.getElementById('bulk-stmt-text').value || '';
    const text = raw.toUpperCase();
    const compactText = raw.replace(/,/g, '');
    const out = document.getElementById('bulk-match-results');
    if (!text.trim()) {
      out.innerHTML = '<div style="color:#fca5a5;font-size:0.85rem;">Paste bank statement or SMS text first.</div>';
      return;
    }

    const pending = (dashboardData?.bookings || []).filter((b) => b.status === 'PENDING_VERIFICATION');
    const matched = pending.filter((b) => {
      const utr = (b.utr_number || '').trim().toUpperCase();
      if (utr.length >= 6 && !utr.startsWith('PAISE-') && text.includes(utr)) return true;

      const amt = Number(b.total_amount || 0);
      const hasPaise = Math.round(amt * 100) % 100 !== 0;
      if (hasPaise) {
        const dec = amt.toFixed(2);
        const amtRegex = new RegExp(`(^|[^0-9])${dec.replace('.', '\\.')}([^0-9]|$)`);
        if (amtRegex.test(compactText)) return true;
      }
      return false;
    });

    if (matched.length === 0) {
      out.innerHTML = '<div style="color:var(--amber);font-size:0.86rem;">No pending UTRs or unique paise amounts matched this text.</div>';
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
        const { error: e1 } = await SB.client
          .from('bookings')
          .update({ status: 'VERIFIED', rejection_reason: null, verified_by: currentUser.email, verified_at: now })
          .eq('id', id);
        if (e1) throw e1;
        const { error: e2 } = await SB.client.from('tickets').update({ status: 'VERIFIED' }).eq('booking_id', id);
        if (e2) throw e2;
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
      let sentCount = 0;
      let queuedCount = 0;
      for (const id of ids) {
        const res = await sendTicketEmail({ bookingId: id, silent: true, skipReload: true });
        sentCount += Number(res?.sent || 0);
        queuedCount += Number(res?.queued || 0);
      }
      if (sentCount > 0) {
        toast(`Verified ${ids.length} booking(s) & sent ${sentCount} E-Ticket email(s).`, 'success');
      } else if (queuedCount > 0) {
        toast(`Verified ${ids.length} booking(s); ${queuedCount} E-Ticket email(s) queued.`, 'success');
      } else {
        toast(`Verified ${ids.length} booking(s)!`, 'success');
      }
      await loadDashboard();
    } catch (err) {
      if (err?.message?.includes('idx_bookings_unique_verified_paise')) {
        toast('Another already-VERIFIED booking has this exact paise amount.');
      } else {
        toast(err.message);
      }
    }
  }

  let parsedSceeneOrders = [];
  let pendingSceeneReconcileBookings = [];
  let cachedSceenePreviewCounts = { ready: 0, stale: 0 };

  function parseCsvRows(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;
    const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"' && src[i + 1] === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\n') {
        row.push(cell.trim());
        if (row.some((c) => c !== '')) rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
    return rows;
  }

  function parseSceeneOrdersInput(rawText) {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) return [];
    const rows = parseCsvRows(trimmed);
    if (rows.length === 0) return [];

    const firstLower = rows[0].map((c) => c.trim().toLowerCase());
    const looksLikeHeader = firstLower.some((c) =>
      /(email|name|phone|mobile|order|ticket|qty|quantity|amount|total|registered)/.test(c)
    );
    const headers = looksLikeHeader ? firstLower : ['name', 'email', 'phone', 'quantity', 'amount', 'order_id', 'tier'];
    const dataRows = looksLikeHeader ? rows.slice(1) : rows;

    const findCol = (patterns) => headers.findIndex((h) => patterns.some((p) => p.test(h)));
    const iOrder = findCol([/order.?id/, /^id$/, /reference/, /payment.?id/, /txn/]);
    const iName = findCol([/full.?name/, /buyer.?name/, /attendee/, /customer/, /^name$/]);
    const iEmail = findCol([/e-?mail/]);
    const iPhone = findCol([/phone/, /mobile/, /contact/, /whatsapp/]);
    const iStatus = findCol([/^status$/]);
    const iQty = findCol([/^qty$/, /^quantity$/, /^seats?$/, /tickets?.?count/]);
    const iAmt = findCol([/amount.?paid/, /total.?amount/, /^amount$/, /^total$/, /^price$/, /^paid$/]);
    const iTier = findCol([/^ticket$/, /tier/, /pass/, /ticket.?type/]);
    const iRegAt = findCol([/registered.?at/, /created.?at/, /timestamp/]);
    const iCoupon = findCol([/coupon/, /promo/]);
    const iBookedBy = findCol([/booked.?by/]);
    const iRefund = findCol([/refund.?reason/, /^refund$/]);

    const CONFIRMED_STATUS_RE = /^(going|checked[\s_-]?in|confirmed|paid|success(?:ful)?|completed|approved|attending|accepted|valid|active|issued)$/i;
    const fileUsesStatus = iStatus >= 0 && dataRows.some((cols) => String(cols[iStatus] || '').trim() !== '');

    const seenStableKeys = new Map();
    const seenLegacyKeys = new Map();

    return dataRows
      .map((cols) => {
        const get = (idx, fallbackIdx = -1) => (idx >= 0 ? cols[idx] || '' : fallbackIdx >= 0 && !looksLikeHeader ? cols[fallbackIdx] || '' : '');
        const email = get(iEmail, 1).trim().toLowerCase().slice(0, 140);
        const name = (get(iName, 0).trim() || 'Sceene Attendee').slice(0, 100);
        const phone = get(iPhone, 2).trim().slice(0, 30);
        const status = get(iStatus).trim();
        const qtyRaw = Number(String(get(iQty, 3) || '1').replace(/[^0-9.]/g, '')) || 1;
        const amtRaw = Number(String(get(iAmt, 4) || '0').replace(/[^0-9.]/g, '')) || 0;
        const explicitOrderId = get(iOrder, 5).trim().slice(0, 80);
        const tierName = (get(iTier, 6).trim() || 'Early Bird Pass').slice(0, 80);
        const registeredAt = get(iRegAt).trim();
        const coupon = get(iCoupon).trim().slice(0, 40);
        const bookedBy = get(iBookedBy).trim();
        const refundReason = get(iRefund).trim();

        const tsSlug = (registeredAt || 'na').replace(/[^0-9]/g, '').slice(0, 14) || 'na';
        const parsedMs = registeredAt ? Date.parse(registeredAt) : NaN;
        const tsEpoch = Number.isFinite(parsedMs) ? String(Math.floor(parsedMs / 1000)) : tsSlug;
        const whoSlug = (email || phone || name).replace(/[^a-zA-Z0-9]/g, '').slice(0, 14).toLowerCase();
        const nameSlug = name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12).toLowerCase() || 'guest';

        let legacyOrderId = explicitOrderId;
        if (!legacyOrderId) {
          const legacyBase = `${tsSlug}-${whoSlug}`;
          const legacyOcc = (seenLegacyKeys.get(legacyBase) || 0) + 1;
          seenLegacyKeys.set(legacyBase, legacyOcc);
          legacyOrderId = legacyOcc > 1 ? `${legacyBase}-${legacyOcc}` : legacyBase;
        }

        let orderId = explicitOrderId;
        if (!orderId) {
          const stableBase = `${tsEpoch}-${nameSlug}-${whoSlug}`.slice(0, 64);
          const stableOcc = (seenStableKeys.get(stableBase) || 0) + 1;
          seenStableKeys.set(stableBase, stableOcc);
          orderId = stableOcc > 1 ? `${stableBase}-${stableOcc}` : stableBase;
        }

        const hasNonConfirmedStatus =
          iStatus >= 0 && (status ? !CONFIRMED_STATUS_RE.test(status) : fileUsesStatus);
        const isCancelled = Boolean(refundReason || hasNonConfirmedStatus);

        return {
          order_id: orderId,
          legacy_order_id: legacyOrderId,
          name,
          email,
          phone,
          status: status || (fileUsesStatus ? 'Not Going' : 'Going'),
          isCancelled,
          quantity: Math.max(1, Math.min(5, Math.round(qtyRaw))),
          amount: Math.round(amtRaw * 100) / 100,
          tier_name: tierName,
          registered_at: registeredAt,
          coupon,
          booked_by: bookedBy
        };
      })
      .filter((o) => o.email || o.phone);
  }

  /** Return all deterministic UTR keys associated with a parsed Sceene CSV order. */
  function getSceeneMatchKeys(order) {
    const keys = [];
    if (order.order_id) keys.push(`sceene-${order.order_id}`.toLowerCase());
    if (order.legacy_order_id) keys.push(`sceene-${order.legacy_order_id}`.toLowerCase());
    keys.push(`sceene-${(order.email || order.phone).replace(/[^a-zA-Z0-9]/g, '').slice(0, 18)}-${Math.round(order.amount || 0)}`.toLowerCase());
    return [...new Set(keys)];
  }

  /** Match a Sceene CSV row 1-to-1 against unconsumed VERIFIED Sceene DB bookings. */
  function findMatchingSceeneDbBooking(order, sceeneDbBookings, consumedIds) {
    const candidateKeys = getSceeneMatchKeys(order);
    for (const b of sceeneDbBookings) {
      if (consumedIds.has(b.id)) continue;
      const utr = String(b.utr_number || '').trim().toLowerCase();
      if (utr && candidateKeys.includes(utr)) return b;
    }

    const em = String(order.email || '').trim().toLowerCase();
    const nm = String(order.name || '').trim().toLowerCase();
    const amtRounded = Math.round(Number(order.amount || 0));
    if (em && em !== 'tedxcsacademy@gmail.com') {
      for (const b of sceeneDbBookings) {
        if (consumedIds.has(b.id)) continue;
        if (
          String(b.primary_email || '').trim().toLowerCase() === em &&
          String(b.primary_name || '').trim().toLowerCase() === nm &&
          Math.round(Number(b.total_amount || 0)) === amtRounded
        ) {
          return b;
        }
      }
      for (const b of sceeneDbBookings) {
        if (consumedIds.has(b.id)) continue;
        if (
          String(b.primary_email || '').trim().toLowerCase() === em &&
          Math.round(Number(b.total_amount || 0)) === amtRounded
        ) {
          return b;
        }
      }
    }
    return null;
  }

  /** Compute deterministic Sceene deduplication key stored in bookings.utr_number. */
  function getSceeneDedupeKey(order) {
    return order.order_id
      ? `SCEENE-${order.order_id}`
      : `SCEENE-${(order.email || order.phone).replace(/[^a-zA-Z0-9]/g, '').slice(0, 18)}-${Math.round(order.amount || 0)}`;
  }

  function loadSceeneCsvFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const box = document.getElementById('sceene-csv-input');
      if (box) box.value = String(ev.target?.result || '');
      const fileChip = document.getElementById('sceene-file-selected');
      const dropPrompt = document.getElementById('sceene-drop-prompt');
      if (fileChip && dropPrompt) {
        const nameEl = fileChip.querySelector('[data-file-name]');
        const metaEl = fileChip.querySelector('[data-file-meta]');
        const kb = file.size < 1024 ? `${file.size} B` : `${(file.size / 1024).toFixed(1)} KB`;
        if (nameEl) nameEl.textContent = file.name;
        if (metaEl) metaEl.textContent = `${kb} • CSV loaded`;
        dropPrompt.style.display = 'none';
        fileChip.style.display = 'flex';
      }
      previewSceeneImport();
    };
    reader.readAsText(file);
  }

  function clearSceeneCsv() {
    const fileInput = document.getElementById('sceene-csv-file');
    const box = document.getElementById('sceene-csv-input');
    const outEl = document.getElementById('sceene-import-results');
    const fileChip = document.getElementById('sceene-file-selected');
    const dropPrompt = document.getElementById('sceene-drop-prompt');
    if (fileInput) fileInput.value = '';
    if (box) box.value = '';
    if (outEl) outEl.innerHTML = '';
    if (fileChip) fileChip.style.display = 'none';
    if (dropPrompt) dropPrompt.style.display = 'flex';
    parsedSceeneOrders = [];
  }

  function openSceeneImportModal() {
    parsedSceeneOrders = [];
    document.getElementById('modal-title').textContent = 'Import Sceene Guests';
    document.getElementById('modal-body').innerHTML = `
      <div class="sceene-modal-shell">
        <div class="sceene-modal-intro">
          <span class="tier-badge" style="margin:0 0 8px;">SCEENE ATTENDEE SYNC • AUTO-VERIFIED</span>
          <p class="sceene-modal-desc">
            Upload the exported <strong>Guests / Orders CSV</strong> from your Sceene Organizer Dashboard to update your live <strong>Sceene counts &amp; accounts</strong> and mark guests confirmed on <strong>tedxcsacademy.com</strong>. Duplicate and cancelled rows are skipped automatically.
          </p>
        </div>

        <input type="file" id="sceene-csv-file" accept=".csv,.txt,text/csv" hidden />
        <label for="sceene-csv-file" class="sceene-dropzone" id="sceene-dropzone">
          <div id="sceene-drop-prompt" class="sceene-drop-prompt">
            <div class="sceene-drop-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                <polyline points="17 8 12 3 7 8"></polyline>
                <line x1="12" y1="3" x2="12" y2="15"></line>
              </svg>
            </div>
            <div class="sceene-drop-copy">
              <strong>Drop your Sceene Guests CSV here</strong>
              <span>or <span class="sceene-browse-link">click to browse</span> • Accepts .csv / .txt</span>
            </div>
          </div>

          <div id="sceene-file-selected" class="sceene-file-selected" style="display:none;">
            <div class="sceene-file-badge" aria-hidden="true">CSV</div>
            <div class="sceene-file-info">
              <strong data-file-name>guests.csv</strong>
              <span data-file-meta>Ready</span>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" id="sceene-clear-file-btn">Clear ✕</button>
          </div>
        </label>

        <details class="sceene-paste-details" id="sceene-paste-details">
          <summary class="sceene-paste-summary">
            <span>Or paste CSV rows manually</span>
            <span class="sceene-paste-hint">Name, Email, Phone, Status, Ticket… ▾</span>
          </summary>
          <div class="sceene-paste-body">
            <textarea id="sceene-csv-input" class="textarea sceene-csv-textarea" rows="4" placeholder="Paste raw Sceene CSV headers and guest rows here..."></textarea>
            <div style="display:flex;justify-content:flex-end;margin-top:10px;">
              <button type="button" class="btn btn-primary btn-sm" onclick="window.AdminApp.previewSceeneImport()">Preview Pasted Rows</button>
            </div>
          </div>
        </details>

        <div id="sceene-import-results"></div>

        <div class="sceene-webhook-bar">
          <div class="sceene-webhook-info">
            <span class="sceene-webhook-label">AUTO-SYNC WEBHOOK URL</span>
            <code class="sceene-webhook-url" id="sceene-webhook-url">https://tedxcsacademy.com/api/webhooks/sceene</code>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="sceene-copy-webhook-btn">Copy URL</button>
        </div>
      </div>
    `;

    const fileInput = document.getElementById('sceene-csv-file');
    const dropzone = document.getElementById('sceene-dropzone');
    const clearBtn = document.getElementById('sceene-clear-file-btn');
    const copyBtn = document.getElementById('sceene-copy-webhook-btn');

    if (fileInput) {
      fileInput.addEventListener('change', (e) => {
        const f = e.target.files?.[0];
        if (f) loadSceeneCsvFile(f);
      });
    }
    if (clearBtn) {
      clearBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        clearSceeneCsv();
      });
    }
    if (dropzone) {
      ['dragenter', 'dragover'].forEach((evt) => {
        dropzone.addEventListener(evt, (e) => {
          e.preventDefault();
          dropzone.classList.add('is-dragover');
        });
      });
      ['dragleave', 'drop'].forEach((evt) => {
        dropzone.addEventListener(evt, (e) => {
          e.preventDefault();
          dropzone.classList.remove('is-dragover');
        });
      });
      dropzone.addEventListener('drop', (e) => {
        const f = e.dataTransfer?.files?.[0];
        if (f) loadSceeneCsvFile(f);
      });
    }
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        const urlText = document.getElementById('sceene-webhook-url')?.textContent || 'https://tedxcsacademy.com/api/webhooks/sceene';
        try {
          await navigator.clipboard.writeText(urlText);
          copyBtn.textContent = 'Copied ✓';
          setTimeout(() => {
            copyBtn.textContent = 'Copy URL';
          }, 1800);
        } catch {
          toast('Copied URL: ' + urlText);
        }
      });
    }
    document.getElementById('admin-modal').classList.add('open');
  }

  function updateSceeneConfirmBtn() {
    const btn = document.getElementById('sceene-import-confirm-btn');
    const noteEl = document.getElementById('sceene-confirm-note');
    const reconcileChecked = Boolean(document.getElementById('sceene-reconcile-extras')?.checked);
    const addCount = cachedSceenePreviewCounts.ready;
    const remCount = reconcileChecked ? cachedSceenePreviewCounts.stale : 0;

    if (noteEl) {
      const parts = [];
      if (addCount > 0) parts.push(`import ${addCount} new guest${addCount === 1 ? '' : 's'}`);
      if (remCount > 0) parts.push(`remove ${remCount} extra/cancelled row${remCount === 1 ? '' : 's'}`);
      noteEl.textContent =
        parts.length > 0
          ? `Will ${parts.join(' & ')}.`
          : 'All valid guests are synced cleanly with Sceene.';
    }
    if (btn) {
      btn.disabled = addCount === 0 && remCount === 0;
      if (addCount > 0 && remCount > 0) {
        btn.textContent = `✓ Sync ${addCount} New & Remove ${remCount} Extra`;
      } else if (remCount > 0) {
        btn.textContent = `✓ Clean Up ${remCount} Extra Sceene Row${remCount === 1 ? '' : 's'}`;
      } else {
        btn.textContent = `✓ Sync ${addCount} Confirmed Guest${addCount === 1 ? '' : 's'}`;
      }
    }
  }

  function previewSceeneImport() {
    const outEl = document.getElementById('sceene-import-results');
    try {
      const raw = document.getElementById('sceene-csv-input')?.value || '';
      const orders = parseSceeneOrdersInput(raw);
      if (orders.length === 0) {
        outEl.innerHTML = `<div class="sceene-alert sceene-alert--error">No valid guest rows found. Make sure CSV headers include Email or Phone.</div>`;
        return;
      }

      const dbSceeneVerified = (dashboardData?.bookings || []).filter(
        (b) => b.status === 'VERIFIED' && getBookingSource(b) === 'SCEENE'
      );
      const consumedDbIds = new Set();
      const newOrders = [];
      let readyCount = 0;
      let dupCount = 0;
      let cancelledCount = 0;
      let activeRevenue = 0;
      let activeHeadcount = 0;

      const newRows = [];
      const skippedRows = [];
      const syncedRows = [];

      for (const o of orders) {
        let statusPill = '';
        let bucket = syncedRows;
        if (o.isCancelled) {
          cancelledCount++;
          statusPill = `<span class="status-pill status-REJECTED">Skipped (${escapeHtml(o.status)})</span>`;
          bucket = skippedRows;
        } else {
          activeHeadcount += Number(o.quantity || 1);
          activeRevenue += Number(o.amount || 0);
          const matchedDb = findMatchingSceeneDbBooking(o, dbSceeneVerified, consumedDbIds);
          if (matchedDb) {
            consumedDbIds.add(matchedDb.id);
            dupCount++;
            statusPill = '<span class="status-pill sceene-pill-muted">Already Synced</span>';
            bucket = syncedRows;
          } else {
            newOrders.push(o);
            readyCount++;
            statusPill = '<span class="status-pill status-VERIFIED">New • Ready</span>';
            bucket = newRows;
          }
        }
        const metaExtra = [
          o.coupon ? `Coupon: ${escapeHtml(o.coupon)}` : '',
          o.booked_by ? `By: ${escapeHtml(o.booked_by)}` : ''
        ]
          .filter(Boolean)
          .join(' • ');
        bucket.push(`
          <tr>
            <td>
              <strong>${escapeHtml(o.name)}</strong>
              <div class="sceene-row-sub">${escapeHtml(o.email || o.phone)}</div>
            </td>
            <td>
              <span>${o.quantity}× ${escapeHtml(o.tier_name)}</span>
              ${metaExtra ? `<div class="sceene-row-tag">${metaExtra}</div>` : ''}
            </td>
            <td style="font-family:var(--font-mono);white-space:nowrap;">${formatINR(o.amount)}</td>
            <td>${statusPill}</td>
          </tr>
        `);
      }

      const rowsHtml = newRows.concat(skippedRows, syncedRows).join('');

      const staleExtras = dbSceeneVerified.filter((b) => !consumedDbIds.has(b.id));
      parsedSceeneOrders = newOrders;
      pendingSceeneReconcileBookings = staleExtras;
      cachedSceenePreviewCounts = { ready: readyCount, stale: staleExtras.length };

      const staleRowsHtml = staleExtras
        .map(
          (b) => `
          <tr style="background:rgba(245,158,11,0.08);">
            <td>
              <strong>${escapeHtml(b.primary_name || 'Sceene Attendee')}</strong>
              <div class="sceene-row-sub">${escapeHtml(b.primary_email || b.primary_phone || b.booking_ref)}</div>
            </td>
            <td>
              <span>${Number(b.quantity || 1)}× ${escapeHtml(b.tier_name || 'Pass')}</span>
              <div class="sceene-row-tag" style="font-family:var(--font-mono);">${escapeHtml(b.booking_ref)}</div>
            </td>
            <td style="font-family:var(--font-mono);white-space:nowrap;">${formatINR(b.total_amount)}</td>
            <td><span class="status-pill status-REJECTED">Extra / Cancelled in DB</span></td>
          </tr>
        `
        )
        .join('');

      const isLikelyFullCsv = activeHeadcount >= 15;

      outEl.innerHTML = `
        <div class="sceene-preview-stats">
          <div class="sceene-stat-chip">
            <span>CSV Going</span>
            <strong>${activeHeadcount} (${formatINR(activeRevenue)})</strong>
          </div>
          <div class="sceene-stat-chip sceene-stat-chip--green">
            <span>New to Import</span>
            <strong>${readyCount}</strong>
          </div>
          <div class="sceene-stat-chip">
            <span>Already Synced</span>
            <strong>${dupCount}</strong>
          </div>
          ${
            cancelledCount > 0
              ? `<div class="sceene-stat-chip sceene-stat-chip--amber"><span>Skipped (Non-Going)</span><strong>${cancelledCount}</strong></div>`
              : ''
          }
          ${
            staleExtras.length > 0
              ? `<div class="sceene-stat-chip sceene-stat-chip--amber"><span>Extra in DB</span><strong>${staleExtras.length}</strong></div>`
              : ''
          }
        </div>

        <div class="table-wrap sceene-preview-table-wrap">
          <table class="data-table">
            <thead><tr><th>Guest</th><th>Pass</th><th>Paid</th><th>Status</th></tr></thead>
            <tbody>${staleRowsHtml}${rowsHtml}</tbody>
          </table>
        </div>

        ${
          staleExtras.length > 0
            ? `<label class="sceene-option-row" for="sceene-reconcile-extras" style="border-color:rgba(245,158,11,0.45);background:rgba(245,158,11,0.08);">
                <input type="checkbox" id="sceene-reconcile-extras" ${isLikelyFullCsv ? 'checked' : ''} onchange="window.AdminApp.updateSceeneConfirmBtn()" />
                <div>
                  <strong style="color:#fcd34d;">Remove ${staleExtras.length} extra/cancelled/duplicate Sceene row${staleExtras.length === 1 ? '' : 's'} not in this CSV</strong>
                  <span>Syncs your website count (${dbSceeneVerified.length} → ${activeHeadcount}) &amp; revenue cleanly to match Sceene. Never touches Hostel or Lunch batches.</span>
                </div>
              </label>`
            : ''
        }

        <label class="sceene-option-row" for="sceene-send-emails">
          <input type="checkbox" id="sceene-send-emails" />
          <div>
            <strong>Also email TEDx confirmation pass</strong>
            <span>Leave unchecked when Sceene sends attendees their own QR pass.</span>
          </div>
        </label>

        <div class="sceene-confirm-bar">
          <span class="sceene-confirm-note" id="sceene-confirm-note"></span>
          <button type="button" class="btn btn-success" id="sceene-import-confirm-btn" onclick="window.AdminApp.confirmSceeneImport()"></button>
        </div>
      `;
      updateSceeneConfirmBtn();
    } catch (err) {
      if (outEl) {
        outEl.innerHTML = `<div class="sceene-alert sceene-alert--error">Preview error: ${escapeHtml(err.message || String(err))}</div>`;
      }
    }
  }

  async function importSceeneOrdersDirectClient(orders, sendEmails = false) {
    let created = 0;
    let duplicates = 0;
    let emailsSent = 0;
    const errors = [];

    // Fetch fresh Sceene rows from DB so partial Worker imports never cause duplicates
    const { data: freshDbSceene } = await SB.client
      .from('bookings')
      .select('id, booking_ref, utr_number, primary_email, primary_name, total_amount, status')
      .or('payment_method.eq.SCEENE,utr_number.ilike.SCEENE-%');

    const sceeneDbRows = Array.isArray(freshDbSceene) ? freshDbSceene : [];
    const consumedIds = new Set();
    const now = new Date().toISOString();

    for (const o of orders) {
      const matched = findMatchingSceeneDbBooking(o, sceeneDbRows, consumedIds);
      if (matched) {
        consumedIds.add(matched.id);
        duplicates++;
        continue;
      }

      const dedupeKey = getSceeneDedupeKey(o);
      const bookingRef = `TEDX-SC-${SB.generateCode(6)}`;
      const qty = Math.max(1, Math.min(5, Number(o.quantity) || 1));
      const totalAmount = Number(o.amount || 0);
      const unitPrice = qty > 0 ? Math.round((totalAmount / qty) * 100) / 100 : totalAmount;
      const tierName = o.tier_name || 'Early Bird Pass';
      const lowerTier = tierName.toLowerCase();
      const tierId = lowerTier.includes('early') ? 'early-bird' : lowerTier.includes('standard') ? 'standard' : 'early-bird';

      const baseBookingPayload = {
        user_id: currentUser.id,
        user_email: o.email || currentUser.email,
        booking_ref: bookingRef,
        primary_name: o.name || 'Sceene Attendee',
        primary_email: o.email || currentUser.email,
        primary_phone: o.phone || 'Not provided',
        tier_id: tierId,
        tier_name: tierName,
        unit_price: unitPrice,
        quantity: qty,
        total_amount: totalAmount,
        payment_method: 'SCEENE',
        payment_provider: 'SCEENE',
        utr_number: dedupeKey,
        payment_date: (o.registered_at || now).slice(0, 16),
        payment_note: `Imported via Sceene CSV${o.coupon ? ` • Coupon ${o.coupon}` : ''}`,
        screenshot_path: '',
        status: 'PENDING_VERIFICATION'
      };

      let { data: bkRow, error: bkErr } = await SB.client
        .from('bookings')
        .insert(baseBookingPayload)
        .select()
        .single();

      if (bkErr || !bkRow) {
        errors.push(`${o.email || o.name}: ${bkErr?.message || 'Booking insert failed'}`);
        continue;
      }

      const { error: bkVerifyErr } = await SB.client
        .from('bookings')
        .update({ status: 'VERIFIED', verified_by: currentUser.email, verified_at: now })
        .eq('id', bkRow.id);

      if (bkVerifyErr && String(bkVerifyErr.message || '').includes('idx_bookings_unique_verified_paise')) {
        const roundedTotal = Math.round(totalAmount);
        const roundedUnit = qty > 0 ? Math.round(roundedTotal / qty) : roundedTotal;
        const { error: retryUpdErr } = await SB.client
          .from('bookings')
          .update({
            status: 'VERIFIED',
            total_amount: roundedTotal,
            unit_price: roundedUnit,
            payment_note: `${baseBookingPayload.payment_note} • Exact ₹${totalAmount}`,
            verified_by: currentUser.email,
            verified_at: now
          })
          .eq('id', bkRow.id);
        if (retryUpdErr) {
          await SB.client.from('bookings').delete().eq('id', bkRow.id);
          errors.push(`${o.email || o.name}: ${retryUpdErr.message}`);
          continue;
        }
      } else if (bkVerifyErr) {
        await SB.client.from('bookings').delete().eq('id', bkRow.id);
        errors.push(`${o.email || o.name}: ${bkVerifyErr.message}`);
        continue;
      }

      const ticketRows = [];
      for (let i = 0; i < qty; i++) {
        const ticketId = `TEDXCSA-26-${SB.generateCode(6)}`;
        ticketRows.push({
          user_id: currentUser.id,
          ticket_id: ticketId,
          booking_id: bkRow.id,
          booking_ref: bookingRef,
          barcode_payload: ticketId.replace(/-/g, ''),
          signature: SB.generateCode(12),
          tier_id: tierId,
          tier_name: tierName,
          seat_zone: 'CS Hall Main Arena',
          full_name: o.name || `Attendee ${i + 1}`,
          email: o.email || currentUser.email,
          phone: o.phone || 'Not provided',
          dob: '2008-01-01',
          age: 18,
          gender: null,
          category: 'General Guest / Professional',
          institution: 'Sceene Registration',
          campus: null,
          grade_or_role: null,
          roll_or_id: null,
          city: 'Coimbatore',
          dietary: 'Veg',
          tshirt_size: null,
          emergency_name: o.name || 'Sceene Attendee',
          emergency_phone: o.phone || 'Not provided',
          referral_source: 'Sceene',
          status: 'PENDING_VERIFICATION',
          checked_in: false
        });
      }

      const { error: tkErr } = await SB.client.from('tickets').insert(ticketRows);
      if (tkErr) {
        await SB.client.from('bookings').delete().eq('id', bkRow.id);
        errors.push(`${o.email || o.name} tickets: ${tkErr.message}`);
        continue;
      }
      const { error: tkVerErr } = await SB.client.from('tickets').update({ status: 'VERIFIED' }).eq('booking_id', bkRow.id);
      if (tkVerErr) {
        await SB.client.from('bookings').delete().eq('id', bkRow.id);
        errors.push(`${o.email || o.name} ticket verify: ${tkVerErr.message}`);
        continue;
      }

      sceeneDbRows.push(bkRow);
      consumedIds.add(bkRow.id);
      created++;
      if (sendEmails) {
        const mailRes = await sendTicketEmail({ bookingId: bkRow.id, silent: true, skipReload: true });
        emailsSent += Number(mailRes?.sent || 0);
      }
    }

    if (created > 0) {
      try {
        await SB.client.from('audit_logs').insert({
          actor_id: currentUser.id,
          action: 'SCEENE_ORDER_ISSUED',
          actor: currentUser.email,
          target_id: `${created} order(s)`,
          details: { created, duplicates }
        });
      } catch {
        // non-fatal audit write
      }
    }
    return { ok: errors.length === 0 || created > 0, created, duplicates, emailsSent, errors };
  }

  async function confirmSceeneImport() {
    const outEl = document.getElementById('sceene-import-results');
    const sendEmails = Boolean(document.getElementById('sceene-send-emails')?.checked);
    const reconcileExtras = Boolean(document.getElementById('sceene-reconcile-extras')?.checked);
    const btn = document.getElementById('sceene-import-confirm-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = sendEmails ? 'Syncing & Sending E-Tickets...' : 'Syncing with Sceene...';
    }
    try {
      const session = await SB.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Admin session expired — please refresh.');

      let totalCreated = 0;
      let totalDuplicates = 0;
      let totalEmailsSent = 0;
      let removedExtras = 0;
      let usedFallback = false;
      const allRowErrors = [];

      // Import only NEW orders, chunked in batches of 25 to avoid Worker subrequest timeouts
      for (let i = 0; i < parsedSceeneOrders.length; i += 25) {
        const chunk = parsedSceeneOrders.slice(i, i + 25);
        try {
          const res = await fetch('/api/admin/import-sceene-orders', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({ orders: chunk, fallbackUid: currentUser?.id, sendEmails })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || data.ok === false) {
            throw new Error(data.error || `HTTP ${res.status}`);
          }
          totalCreated += Number(data.created || 0);
          totalDuplicates += Number(data.duplicates || 0);
          totalEmailsSent += Number(data.emailsSent || 0);
          const chunkErrors = (data.results || []).filter((r) => r && r.ok === false).map((r) => r.error || 'Failed row');
          if (chunkErrors.length > 0 && Number(data.created || 0) === 0 && Number(data.duplicates || 0) === 0) {
            throw new Error(chunkErrors[0]);
          }
          allRowErrors.push(...chunkErrors);
        } catch (_workerErr) {
          usedFallback = true;
          const fb = await importSceeneOrdersDirectClient(chunk, sendEmails);
          totalCreated += Number(fb.created || 0);
          totalDuplicates += Number(fb.duplicates || 0);
          totalEmailsSent += Number(fb.emailsSent || 0);
          if (fb.errors?.length) allRowErrors.push(...fb.errors);
        }
      }

      if (reconcileExtras && pendingSceeneReconcileBookings.length > 0) {
        const removeIds = pendingSceeneReconcileBookings.map((b) => Number(b.id)).filter((id) => Number.isFinite(id));
        for (let i = 0; i < removeIds.length; i += 50) {
          const idChunk = removeIds.slice(i, i + 50);
          const { error: delErr } = await SB.client.from('bookings').delete().in('id', idChunk);
          if (delErr) {
            allRowErrors.push(`Cleanup failed: ${delErr.message}`);
          } else {
            removedExtras += idChunk.length;
          }
        }
        if (removedExtras > 0) {
          try {
            await SB.client.from('audit_logs').insert({
              actor_id: currentUser.id,
              action: 'SCEENE_CSV_RECONCILED',
              actor: currentUser.email,
              target_id: `${removedExtras} extra order(s)`,
              details: { refs: pendingSceeneReconcileBookings.map((b) => b.booking_ref) }
            });
          } catch {
            // non-fatal
          }
        }
      }

      if (totalCreated === 0 && totalDuplicates === 0 && removedExtras === 0 && allRowErrors.length > 0) {
        throw new Error(allRowErrors[0]);
      }

      const msgParts = [`Synced ${totalCreated} new Sceene guest(s)`];
      if (totalDuplicates > 0) msgParts.push(`${totalDuplicates} skipped duplicate`);
      if (removedExtras > 0) msgParts.push(`${removedExtras} stale/cancelled removed`);
      if (totalEmailsSent > 0) msgParts.push(`${totalEmailsSent} email(s) sent`);
      const summaryMsg = `${msgParts.join(' • ')}${usedFallback ? ' (via Admin RLS)' : ''}.`;

      toast(summaryMsg, 'success');
      if (allRowErrors.length > 0 && outEl) {
        outEl.innerHTML = `<div style="padding:10px 12px;border-radius:10px;background:var(--amber-bg);border:1px solid rgba(245,158,11,0.4);color:#fde68a;font-size:0.84rem;">${escapeHtml(summaryMsg)}<br/>Warnings: ${escapeHtml(allRowErrors.join('; '))}</div>`;
      } else {
        closeModal();
      }
      await loadDashboard();
    } catch (err) {
      toast(err.message || 'Import failed.');
      if (outEl) {
        const existingErr = outEl.querySelector('.sceene-alert--error');
        if (existingErr) existingErr.remove();
        const errBox = document.createElement('div');
        errBox.className = 'sceene-alert sceene-alert--error';
        errBox.style.marginTop = '10px';
        errBox.textContent = `Import error: ${err.message || 'Unknown error'}`;
        outEl.appendChild(errBox);
      }
      if (btn) {
        btn.disabled = false;
        btn.textContent = '✓ Retry Sync';
      }
    }
  }

  let lastGeneratedHostelTickets = [];

  function parseBulkHostelNames(rawText) {
    const lines = String(rawText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return lines.map((line) => {
      const parts = line.split(',').map((p) => p.trim());
      return {
        name: parts[0] || '',
        email: parts[1] && parts[1].includes('@') ? parts[1].toLowerCase() : '',
        phone: parts[2] || ''
      };
    });
  }

  function openBulkHostelModal() {
    document.getElementById('modal-title').textContent = '🏫 Bulk Hostel / Group QR Ticket Generator';
    document.getElementById('modal-body').innerHTML = `
      <p style="font-size:0.86rem;color:var(--text-secondary);margin-top:0;line-height:1.5;">
        Generate <strong>1 to 100 VERIFIED QR passes</strong> at once for hostels or school groups. Every pass works live in the <strong>Gate Scanner &amp; Verifier</strong>.
      </p>
      <div class="form-grid" style="margin-bottom:12px;">
        <div class="field">
          <label for="hostel-group-name">Hostel / Group Name *</label>
          <input id="hostel-group-name" class="input" value="CS Academy Hostel" placeholder="e.g. Boys Hostel Block A" />
        </div>
        <div class="field">
          <label for="hostel-pass-count">Number of QR Tickets (1–100) *</label>
          <input id="hostel-pass-count" type="number" min="1" max="100" value="10" class="input" />
        </div>
        <div class="field">
          <label for="hostel-tier-name">Pass Label</label>
          <input id="hostel-tier-name" class="input" value="Hostel Group Pass" placeholder="e.g. Hostel Pass / Early Bird" />
        </div>
        <div class="field">
          <label for="hostel-unit-price">Unit Price (₹)</label>
          <input id="hostel-unit-price" type="number" min="0" value="0" class="input" />
        </div>
        <div class="field col-span-full">
          <label for="hostel-names-list">Optional: Custom Names List (one per line, or <code>Name, Email, Phone</code> — overrides count if filled)</label>
          <textarea id="hostel-names-list" class="textarea" rows="4" placeholder="Leave blank to auto-number (CS Academy Hostel #01, #02, ...)&#10;Or paste names:&#10;Arjun K&#10;Vikram S, vikram@gmail.com, 9876543210"></textarea>
        </div>
        <div class="field col-span-full" style="flex-direction:row;align-items:center;gap:8px;">
          <input type="checkbox" id="hostel-send-emails" />
          <label for="hostel-send-emails" style="margin:0;cursor:pointer;">Also email E-Tickets to provided student emails (leave unchecked if printing QR sheets)</label>
        </div>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <button type="button" class="btn btn-primary" id="hostel-gen-btn" onclick="window.AdminApp.submitBulkHostelGenerate()">
          ⚡ Generate Verified Hostel QR Passes
        </button>
        <button type="button" class="btn btn-secondary" onclick="window.AdminApp.closeModal()">Close</button>
      </div>
      <div id="hostel-gen-output" style="margin-top:16px;"></div>
    `;
    document.getElementById('admin-modal').classList.add('open');
  }

  let lastGeneratedLunchCoupons = [];
  let lastHostelGroupName = 'CS Academy Hostel';
  let lastHostelOutputId = 'hostel-inline-output';
  let lastLunchGroupName = 'TEDx Official Lunch';

  async function runBulkHostelGenerate({
    mode = 'HOSTEL_BULK',
    groupName,
    tierName,
    seatZone,
    unitPrice,
    startNumber,
    count,
    parsedNames,
    sendEmails,
    outputId,
    btnId,
    defaultBtnLabel
  }) {
    const modeUpper = String(mode || '').toUpperCase();
    const isSnack = modeUpper === 'SNACK_COUPON';
    const isLunch = modeUpper === 'LUNCH_COUPON';
    const isMeal = isLunch || isSnack;
    const btn = document.getElementById(btnId);
    if (btn) {
      btn.disabled = true;
      btn.textContent = isSnack
        ? `Generating ${count} Unique Snack Coupons...`
        : isLunch
          ? `Generating ${count} Unique Lunch Coupons...`
          : `Generating ${count} Verified QR Passes...`;
    }

    try {
      const session = await SB.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Admin session expired — please refresh.');

      let data = null;
      try {
        const res = await fetch('/api/admin/generate-bulk-tickets', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            mode,
            groupName,
            startNumber,
            count,
            attendees: parsedNames,
            tierName,
            seatZone,
            unitPrice,
            sendEmails,
            fallbackUid: currentUser?.id
          })
        });
        data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok === false) {
          throw new Error(data.error || 'Worker bulk generator error.');
        }
      } catch (_workerErr) {
        // Direct Supabase Admin RLS fallback: insert as PENDING_VERIFICATION (passes bookings_insert_owner & tickets_insert_owner RLS),
        // then promote to VERIFIED via admin-only UPDATE policies in batched calls.
        const now = new Date().toISOString();
        const tierId = isSnack ? 'snack-coupon' : isLunch ? 'lunch-coupon' : 'hostel-pass';
        const list = [];
        for (let i = 0; i < count; i++) {
          const item = parsedNames[i] || {};
          const num = String(startNumber + i).padStart(2, '0');
          const defaultLabel = isSnack ? `SNACK COUPON #${num}` : isLunch ? `LUNCH COUPON #${num}` : `${groupName} #${num}`;
          list.push({
            fullName: item.name || defaultLabel,
            email: item.email || currentUser.email,
            phone: item.phone || '+91 96119 82418',
            campus: groupName
          });
        }

        const chunksMeta = [];
        const bookingPayloads = [];
        const bkPrefix = isSnack ? 'TEDX-SN-' : isLunch ? 'TEDX-LN-' : 'TEDX-HS-';
        const utrPrefix = isSnack ? 'SNACK-' : isLunch ? 'LUNCH-' : 'HOSTEL-';
        const payMethod = isSnack ? 'SNACK_COUPON' : isLunch ? 'LUNCH_COUPON' : 'HOSTEL_BULK';
        const notePrefix = isSnack ? 'Snack Coupon Batch' : isLunch ? 'Lunch Coupon Batch' : 'Bulk Hostel Pass Batch';
        for (let offset = 0; offset < list.length; offset += 5) {
          const chunk = list.slice(offset, offset + 5);
          const bookingRef = `${bkPrefix}${SB.generateCode(6)}`;
          const utrNumber = `${utrPrefix}${SB.generateCode(8)}`;
          chunksMeta.push({ bookingRef, chunk });
          bookingPayloads.push({
            user_id: currentUser.id,
            user_email: currentUser.email,
            booking_ref: bookingRef,
            primary_name: `${groupName} (${startNumber + offset}-${startNumber + offset + chunk.length - 1})`,
            primary_email: currentUser.email,
            primary_phone: '+91 96119 82418',
            tier_id: tierId,
            tier_name: tierName,
            unit_price: unitPrice,
            quantity: chunk.length,
            total_amount: Math.round(unitPrice * chunk.length),
            payment_method: payMethod,
            payment_provider: payMethod,
            utr_number: utrNumber,
            payment_date: now.slice(0, 16),
            payment_note: `${notePrefix}: ${groupName}`,
            screenshot_path: '',
            status: 'PENDING_VERIFICATION'
          });
        }

        const insertedBookings = [];
        for (let i = 0; i < bookingPayloads.length; i += 40) {
          const slice = bookingPayloads.slice(i, i + 40);
          const { data: bkRows, error: bkErr } = await SB.client.from('bookings').insert(slice).select();
          if (bkErr) throw new Error(bkErr.message);
          insertedBookings.push(...(bkRows || []));
        }

        const insertedBookingIds = insertedBookings.map((b) => b.id);
        if (insertedBookingIds.length > 0) {
          const { error: bkUpdErr } = await SB.client
            .from('bookings')
            .update({ status: 'VERIFIED', verified_by: currentUser.email, verified_at: now })
            .in('id', insertedBookingIds);
          if (bkUpdErr) throw new Error(bkUpdErr.message);
        }

        const bkMap = new Map(insertedBookings.map((b) => [b.booking_ref, b]));
        const allTicketPayloads = [];
        const tkPrefix = isSnack ? 'TEDXSNACK-26-' : isLunch ? 'TEDXLUNCH-26-' : 'TEDXCSA-26-';
        const qrPrefix = isSnack ? 'TEDXSNACK' : isLunch ? 'TEDXLUNCH' : 'TEDXCSA';
        const catLabel = isSnack ? 'Official Snack' : isLunch ? 'Official Lunch' : 'CS Academy Student';
        const roleLabel = isSnack ? 'Snack Coupon' : isLunch ? 'Lunch Coupon' : 'Hostel Pass';
        const refLabel = isSnack ? 'Snack Coupon' : isLunch ? 'Lunch Coupon' : 'Hostel Bulk';
        for (const { bookingRef, chunk } of chunksMeta) {
          const bkRow = bkMap.get(bookingRef);
          if (!bkRow) throw new Error(`Missing inserted booking row for ${bookingRef}`);
          for (const att of chunk) {
            const ticketId = `${tkPrefix}${SB.generateCode(6)}`;
            allTicketPayloads.push({
              user_id: currentUser.id,
              ticket_id: ticketId,
              booking_id: bkRow.id,
              booking_ref: bookingRef,
              barcode_payload: ticketId.replace(/-/g, ''),
              signature: SB.generateCode(12),
              tier_id: tierId,
              tier_name: tierName,
              seat_zone: seatZone || (isMeal ? 'Dining Counter • CS Hall' : 'CS Hall Main Arena'),
              full_name: att.fullName,
              email: att.email,
              phone: att.phone,
              dob: '2008-01-01',
              age: 18,
              gender: null,
              category: catLabel,
              institution: groupName,
              campus: att.campus,
              grade_or_role: roleLabel,
              roll_or_id: null,
              city: 'Coimbatore',
              dietary: 'Veg',
              tshirt_size: null,
              emergency_name: groupName,
              emergency_phone: '+91 96119 82418',
              referral_source: refLabel,
              status: 'PENDING_VERIFICATION',
              checked_in: false
            });
          }
        }

        const generated = [];
        const insertedTicketIds = [];
        for (let i = 0; i < allTicketPayloads.length; i += 80) {
          const tSlice = allTicketPayloads.slice(i, i + 80);
          const { data: tkInserted, error: tkErr } = await SB.client.from('tickets').insert(tSlice).select();
          if (tkErr) throw new Error(tkErr.message);
          for (const r of tkInserted || []) {
            insertedTicketIds.push(r.id);
            const qrPayload = `${qrPrefix}|${r.ticket_id}|${r.signature}`;
            generated.push({
              ...r,
              status: 'VERIFIED',
              qr_payload: qrPayload,
              qr_png_url: `/api/qr.png?text=${encodeURIComponent(qrPayload)}`
            });
          }
        }

        for (let i = 0; i < insertedTicketIds.length; i += 100) {
          const idSlice = insertedTicketIds.slice(i, i + 100);
          const { error: tkUpdErr } = await SB.client.from('tickets').update({ status: 'VERIFIED' }).in('id', idSlice);
          if (tkUpdErr) throw new Error(tkUpdErr.message);
        }

        let emailsSent = 0;
        if (sendEmails && !isMeal) {
          for (const bkId of insertedBookingIds) {
            const m = await sendTicketEmail({ bookingId: bkId, silent: true, skipReload: true });
            emailsSent += Number(m?.sent || 0);
          }
        }
        data = { ok: true, tickets: generated, emailsSent };
      }

      const items = Array.isArray(data.tickets) ? data.tickets : [];
      if (isMeal) {
        lastGeneratedLunchCoupons = items;
        lastLunchGroupName = groupName;
        renderLunchCouponOutput(items, groupName, outputId);
        toast(`Generated ${items.length} Unique ${isSnack ? 'Snack' : 'Lunch'} Coupon(s)!`, 'success');
      } else {
        lastGeneratedHostelTickets = items;
        lastHostelGroupName = groupName;
        lastHostelOutputId = outputId;
        renderBulkHostelOutput(items, groupName, data.emailsSent || 0, outputId);
        toast(`Generated ${items.length} Verified Hostel QR passes!`, 'success');
      }
      await loadDashboard();
    } catch (err) {
      toast(err.message || 'Bulk generation failed.');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = defaultBtnLabel;
      }
    }
  }

  async function submitBulkHostelGenerate() {
    const groupName = document.getElementById('hostel-group-name')?.value?.trim() || 'CS Academy Hostel';
    const rawNames = document.getElementById('hostel-names-list')?.value || '';
    const parsedNames = parseBulkHostelNames(rawNames);
    const countInput = Number(document.getElementById('hostel-pass-count')?.value || 10);
    const count = parsedNames.length > 0 ? Math.min(100, parsedNames.length) : Math.max(1, Math.min(100, countInput));
    const tierName = document.getElementById('hostel-tier-name')?.value?.trim() || 'Hostel Group Pass';
    const unitPrice = Number(document.getElementById('hostel-unit-price')?.value || 0);
    const sendEmails = Boolean(document.getElementById('hostel-send-emails')?.checked);

    await runBulkHostelGenerate({
      groupName,
      tierName,
      unitPrice,
      startNumber: 1,
      count,
      parsedNames,
      sendEmails,
      outputId: 'hostel-gen-output',
      btnId: 'hostel-gen-btn',
      defaultBtnLabel: '⚡ Generate Verified Hostel QR Passes'
    });
  }

  async function submitInlineHostelGenerate() {
    const groupName = document.getElementById('hostel-inline-group')?.value?.trim() || 'CS Academy Hostel';
    const tierName = document.getElementById('hostel-inline-tier')?.value?.trim() || 'Hostel Desk Pass';
    const startNumRaw = Number(document.getElementById('hostel-inline-start')?.value || 1);
    const startNumber = Number.isFinite(startNumRaw) && startNumRaw >= 1 ? Math.floor(startNumRaw) : 1;
    const rawNames = document.getElementById('hostel-inline-names')?.value || '';
    const parsedNames = parseBulkHostelNames(rawNames);
    const countInput = Number(document.getElementById('hostel-inline-count')?.value || 20);
    const count = parsedNames.length > 0 ? Math.min(100, parsedNames.length) : Math.max(1, Math.min(100, countInput));

    await runBulkHostelGenerate({
      groupName,
      tierName,
      unitPrice: 0,
      startNumber,
      count,
      parsedNames,
      sendEmails: false,
      outputId: 'hostel-inline-output',
      btnId: 'hostel-inline-gen-btn',
      defaultBtnLabel: '⚡ Generate & Prepare Printable QRs'
    });
  }

  function renderBulkHostelOutput(tickets, groupName, emailsSent = 0, targetId = 'hostel-gen-output') {
    const outEl = document.getElementById(targetId) || document.getElementById('hostel-gen-output');
    if (!outEl) return;
    if (!tickets || tickets.length === 0) {
      outEl.innerHTML = '';
      return;
    }

    const cardsHtml = tickets
      .map(
        (t) => `
        <div style="position:relative;padding:12px;border-radius:14px;background:#ffffff;color:#111;text-align:center;border:1px solid #e2e8f0;">
          <button type="button" title="Delete pass" onclick="window.AdminApp.deleteTicket('${escapeHtml(t.ticket_id)}')" style="position:absolute;top:6px;right:6px;width:22px;height:22px;border-radius:999px;border:1px solid #fecaca;background:#fee2e2;color:#b91c1c;font-weight:900;font-size:11px;cursor:pointer;line-height:1;">✕</button>
          <div style="font-size:0.68rem;font-weight:900;color:#eb0028;letter-spacing:0.06em;">TEDx CS ACADEMY</div>
          <div style="font-size:0.86rem;font-weight:800;margin:2px 0 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(t.full_name)}</div>
          <img src="${escapeHtml(t.qr_png_url)}" alt="${escapeHtml(t.ticket_id)}" style="width:136px;height:136px;display:block;margin:0 auto;border-radius:8px;" />
          <div style="font-family:var(--font-mono);font-size:0.74rem;font-weight:800;margin-top:6px;">${escapeHtml(t.ticket_id)}</div>
          <div style="font-size:0.68rem;color:#475569;">${escapeHtml(t.tier_name)}</div>
        </div>
      `
      )
      .join('');

    outEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <div style="font-weight:800;color:#6ee7b7;font-size:0.9rem;">
          ✓ Ready: ${tickets.length} QR Pass(es) for ${escapeHtml(groupName)}${emailsSent ? ` • ${emailsSent} email(s) sent` : ''}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary btn-sm" onclick="window.AdminApp.printGeneratedHostelSheet()">🖨 Print / Save Cut-Ready A4</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.AdminApp.downloadBulkHostelCsv()">⬇ Download CSV</button>
          <button type="button" class="btn btn-success btn-sm" onclick="window.AdminApp.closeModal(); window.AdminApp.switchTab('scanner');">📷 Open Scanner</button>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:10px;max-height:320px;overflow:auto;padding:4px;">
        ${cardsHtml}
      </div>
    `;
  }

  function printTicketQrSheet(tickets, title = 'TEDx CS Academy Hostel QR Passes') {
    if (!tickets || tickets.length === 0) {
      toast('No verified tickets to print.');
      return;
    }
    const origin = window.location.origin;
    const pages = [];
    for (let i = 0; i < tickets.length; i += 8) {
      const slice = tickets.slice(i, i + 8);
      const pageNum = Math.floor(i / 8) + 1;
      const totalPages = Math.ceil(tickets.length / 8);
      const cardsHtml = slice
        .map((t) => {
          const qrText = t.qr_payload || `TEDXCSA|${t.ticket_id}|${t.signature || ''}`;
          const qrUrl = t.qr_png_url
            ? `${origin}${t.qr_png_url}`
            : `${origin}/api/qr.png?text=${encodeURIComponent(qrText)}`;
          return `
            <div class="pass-card">
              <div class="pass-header">
                <div class="brand"><span class="ted">TED</span><span class="x">x</span> CS ACADEMY COIMBATORE</div>
                <span class="desk-badge">PHYSICAL PASS</span>
              </div>
              <div class="pass-body">
                <div class="qr-wrap">
                  <img src="${escapeHtml(qrUrl)}" alt="${escapeHtml(t.ticket_id)}" />
                </div>
                <div class="pass-info">
                  <div class="name">${escapeHtml(t.full_name || 'Hostel Student')}</div>
                  <div class="tid">${escapeHtml(t.ticket_id)}</div>
                  <div class="pill">${escapeHtml(t.tier_name || 'Hostel Desk Pass')}</div>
                  <div class="meta">${escapeHtml(t.institution || 'CS Academy Hostel')}</div>
                  <div class="meta">${escapeHtml(t.seat_zone || 'CS Hall Main Arena')} • Dec 18, 2026</div>
                  <div class="gates">Gates Open 08:15 AM • Scan at Desk</div>
                </div>
              </div>
            </div>
          `;
        })
        .join('');

      pages.push(`
        <section class="a4-page">
          <div class="page-head">
            <div><strong>${escapeHtml(title)}</strong> • Cut along dashed lines</div>
            <div>Page ${pageNum} of ${totalPages} (${slice.length} / 8 on A4)</div>
          </div>
          <div class="grid">${cardsHtml}</div>
        </section>
      `);
    }

    const w = window.open('', '_blank', 'width=980,height=860');
    if (!w) {
      toast('Allow popups to open the print sheet.');
      return;
    }
    w.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4 portrait; margin: 6mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; margin: 0; padding: 14px; background: #e2e8f0; color: #0f172a; }
    .toolbar {
      max-width: 198mm;
      margin: 0 auto 12px;
      padding: 10px 14px;
      background: #0f172a;
      color: #ffffff;
      border-radius: 10px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }
    .toolbar small { display: block; color: #cbd5e1; font-size: 11px; margin-top: 2px; }
    .a4-page {
      width: 198mm;
      min-height: 285mm;
      margin: 0 auto 14px;
      padding: 3mm;
      background: #ffffff;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
      page-break-after: always;
      break-after: page;
    }
    .a4-page:last-of-type { page-break-after: auto; break-after: auto; }
    .page-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 10px;
      color: #475569;
      padding-bottom: 1.5mm;
      margin-bottom: 2mm;
      border-bottom: 1.5px solid #eb0028;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-auto-rows: 66.5mm;
      gap: 0;
      border-top: 1px dashed #94a3b8;
      border-left: 1px dashed #94a3b8;
    }
    .pass-card {
      border-right: 1px dashed #94a3b8;
      border-bottom: 1px dashed #94a3b8;
      background: #ffffff;
      height: 66.5mm;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .pass-header { background:#0d0d12; color:#ffffff; padding:6px 10px; display:flex; justify-content:space-between; align-items:center; border-bottom:2px solid #eb0028; }
    .brand { font-size:9.5px; font-weight:800; letter-spacing:0.05em; }
    .brand .ted { color:#ffffff; font-weight:900; }
    .brand .x { color:#eb0028; font-weight:900; }
    .desk-badge { font-size:8px; font-weight:800; background:rgba(235,0,40,0.22); color:#ff7a90; border:1px solid rgba(235,0,40,0.5); padding:1.5px 6px; border-radius:999px; letter-spacing:0.04em; }
    .pass-body { flex:1; display:flex; align-items:center; gap:10px; padding:8px 10px; }
    .qr-wrap { flex-shrink:0; background:#fff; border:1px solid #e2e8f0; border-radius:6px; padding:3px; }
    .qr-wrap img { width:108px; height:108px; display:block; }
    .pass-info { min-width:0; flex:1; }
    .name { font-size:13.5px; font-weight:900; color:#0f172a; margin-bottom:2px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .tid { font-family: ui-monospace, SFMono-Regular, monospace; font-size:11px; font-weight:800; color:#eb0028; margin-bottom:4px; }
    .pill { display:inline-block; font-size:9px; font-weight:800; background:#f1f5f9; color:#1e293b; border:1px solid #cbd5e1; padding:1.5px 6px; border-radius:999px; margin-bottom:4px; }
    .meta { font-size:9.5px; color:#475569; line-height:1.35; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .gates { font-size:9px; font-weight:700; color:#0f172a; margin-top:4px; }
    @media print {
      .no-print { display:none !important; }
      body { padding: 0; background: #ffffff; }
      .a4-page { margin: 0; padding: 0; width: 100%; min-height: auto; box-shadow: none; }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <div>
      <strong>${escapeHtml(title)}</strong> — ${tickets.length} cut-ready passes (edge-to-edge 8 per A4, single dashed cut lines)
      <small>Cut straight along shared dashed lines (Paper Size: A4, Background graphics: On)</small>
    </div>
    <button onclick="window.print()" style="padding:8px 16px;background:#eb0028;color:#fff;border:0;border-radius:8px;font-weight:800;cursor:pointer;">🖨 Print / Save PDF</button>
  </div>
  ${pages.join('\n')}
</body>
</html>`);
    w.document.close();
  }

  const MEAL_COLOR_THEMES = {
    amber: {
      key: 'amber',
      label: 'Gold / Amber',
      cardBg: 'linear-gradient(135deg, #fef3c7 0%, #fffbeb 60%, #fde68a 100%)',
      previewBg: '#fef3c7',
      border: '#d97706',
      ribbonBg: '#78350f',
      ribbonStripe: '#f59e0b',
      validBg: '#f59e0b',
      validFg: '#111827',
      tagBg: '#fde68a',
      tagFg: '#78350f',
      accentFg: '#b45309'
    },
    crimson: {
      key: 'crimson',
      label: 'Rose / Crimson',
      cardBg: 'linear-gradient(135deg, #ffe4e6 0%, #fff1f2 60%, #fecdd3 100%)',
      previewBg: '#ffe4e6',
      border: '#e11d48',
      ribbonBg: '#881337',
      ribbonStripe: '#fb7185',
      validBg: '#fb7185',
      validFg: '#ffffff',
      tagBg: '#fecdd3',
      tagFg: '#881337',
      accentFg: '#be123c'
    },
    teal: {
      key: 'teal',
      label: 'Teal / Mint',
      cardBg: 'linear-gradient(135deg, #ccfbf1 0%, #f0fdfa 60%, #99f6e4 100%)',
      previewBg: '#ccfbf1',
      border: '#0d9488',
      ribbonBg: '#134e4a',
      ribbonStripe: '#14b8a6',
      validBg: '#14b8a6',
      validFg: '#042f2e',
      tagBg: '#99f6e4',
      tagFg: '#134e4a',
      accentFg: '#0f766e'
    },
    violet: {
      key: 'violet',
      label: 'Violet / Purple',
      cardBg: 'linear-gradient(135deg, #ede9fe 0%, #f5f3ff 60%, #ddd6fe 100%)',
      previewBg: '#ede9fe',
      border: '#7c3aed',
      ribbonBg: '#4c1d95',
      ribbonStripe: '#8b5cf6',
      validBg: '#a78bfa',
      validFg: '#2e1065',
      tagBg: '#ddd6fe',
      tagFg: '#4c1d95',
      accentFg: '#6d28d9'
    }
  };

  function getMealColorTheme(coupon) {
    const zone = String(coupon?.seat_zone || '').toLowerCase();
    for (const key of ['amber', 'crimson', 'teal', 'violet']) {
      if (zone.includes(key)) return MEAL_COLOR_THEMES[key];
    }
    return isSnackCoupon(coupon) ? MEAL_COLOR_THEMES.teal : MEAL_COLOR_THEMES.amber;
  }

  let selectedMealCouponKind = 'LUNCH_COUPON';
  let selectedMealColorSlot = 1;

  function renderMealColorSwatches() {
    const isSnack = selectedMealCouponKind === 'SNACK_COUPON';
    const c1 = document.getElementById('coupon-color-1');
    const c2 = document.getElementById('coupon-color-2');
    const c1Active = selectedMealColorSlot === 1;
    if (c1) {
      c1.textContent = isSnack ? '🟢 Colour 1: Teal / Mint' : '🟡 Colour 1: Gold / Amber';
      c1.style.color = isSnack ? '#99f6e4' : '#fde68a';
      c1.style.border = c1Active ? `2px solid ${isSnack ? '#14b8a6' : '#f59e0b'}` : '1px solid rgba(255,255,255,0.14)';
      c1.style.background = c1Active ? (isSnack ? 'rgba(20,184,166,0.22)' : 'rgba(245,158,11,0.22)') : 'rgba(255,255,255,0.03)';
    }
    if (c2) {
      c2.textContent = isSnack ? '🟣 Colour 2: Violet / Purple' : '🔴 Colour 2: Rose / Crimson';
      c2.style.color = isSnack ? '#ddd6fe' : '#fda4af';
      c2.style.border = !c1Active ? `2px solid ${isSnack ? '#8b5cf6' : '#fb7185'}` : '1px solid rgba(255,255,255,0.14)';
      c2.style.background = !c1Active ? (isSnack ? 'rgba(139,92,246,0.24)' : 'rgba(225,29,72,0.22)') : 'rgba(255,255,255,0.03)';
    }
  }

  function setMealCouponColor(slot) {
    selectedMealColorSlot = Number(slot) === 2 ? 2 : 1;
    renderMealColorSwatches();
  }

  function setMealCouponKind(kind) {
    selectedMealCouponKind = kind === 'SNACK_COUPON' ? 'SNACK_COUPON' : 'LUNCH_COUPON';
    const isSnack = selectedMealCouponKind === 'SNACK_COUPON';
    const lunchBtn = document.getElementById('coupon-kind-lunch');
    const snackBtn = document.getElementById('coupon-kind-snack');
    const badge = document.getElementById('meal-kind-badge');
    const grpInp = document.getElementById('lunch-batch-group');
    const lblInp = document.getElementById('lunch-meal-label');
    const genBtn = document.getElementById('lunch-gen-btn');

    if (lunchBtn) {
      lunchBtn.style.border = isSnack ? '1px solid rgba(245,158,11,0.3)' : '2px solid #f59e0b';
      lunchBtn.style.background = isSnack ? 'rgba(245,158,11,0.06)' : 'rgba(245,158,11,0.2)';
    }
    if (snackBtn) {
      snackBtn.style.border = isSnack ? '2px solid #14b8a6' : '1px solid rgba(45,212,191,0.35)';
      snackBtn.style.background = isSnack ? 'rgba(20,184,166,0.22)' : 'rgba(20,184,166,0.08)';
    }
    if (badge) {
      badge.textContent = isSnack ? 'SNACK COUNTER • 2 COLOURS • 10 PER A4' : 'DINING COUNTER • 2 COLOURS • 10 PER A4';
      badge.style.color = isSnack ? '#5eead4' : '#fcd34d';
      badge.style.borderColor = isSnack ? 'rgba(45,212,191,0.45)' : 'rgba(245,158,11,0.45)';
      badge.style.background = isSnack ? 'rgba(20,184,166,0.16)' : 'rgba(245,158,11,0.14)';
    }
    if (grpInp && (grpInp.value === 'TEDx Official Lunch' || grpInp.value === 'TEDx Tea & Snack Break' || !grpInp.value.trim())) {
      grpInp.value = isSnack ? 'TEDx Tea & Snack Break' : 'TEDx Official Lunch';
    }
    if (lblInp && (lblInp.value === 'Official Lunch Coupon' || lblInp.value === 'Official Snack Coupon' || !lblInp.value.trim())) {
      lblInp.value = isSnack ? 'Official Snack Coupon' : 'Official Lunch Coupon';
    }
    if (genBtn) {
      genBtn.textContent = isSnack ? '☕ Generate Unique Snack Coupons' : '🍽 Generate Unique Lunch Coupons';
      genBtn.style.background = isSnack ? 'linear-gradient(135deg,#0d9488,#0f766e)' : '';
    }
    renderMealColorSwatches();
  }

  async function submitLunchCouponGenerate() {
    const isSnack = selectedMealCouponKind === 'SNACK_COUPON';
    const defaultGrp = isSnack ? 'TEDx Tea & Snack Break' : 'TEDx Official Lunch';
    const defaultLbl = isSnack ? 'Official Snack Coupon' : 'Official Lunch Coupon';
    const defaultBtn = isSnack ? '☕ Generate Unique Snack Coupons' : '🍽 Generate Unique Lunch Coupons';
    const colorKey = isSnack ? (selectedMealColorSlot === 2 ? 'violet' : 'teal') : (selectedMealColorSlot === 2 ? 'crimson' : 'amber');
    const groupName = document.getElementById('lunch-batch-group')?.value?.trim() || defaultGrp;
    const tierName = document.getElementById('lunch-meal-label')?.value?.trim() || defaultLbl;
    const startNumRaw = Number(document.getElementById('lunch-start-num')?.value || 1);
    const startNumber = Number.isFinite(startNumRaw) && startNumRaw >= 1 ? Math.floor(startNumRaw) : 1;
    const rawNames = document.getElementById('lunch-custom-names')?.value || '';
    const parsedNames = parseBulkHostelNames(rawNames);
    const countInput = Number(document.getElementById('lunch-coupon-count')?.value || 10);
    const count = parsedNames.length > 0 ? Math.min(200, parsedNames.length) : Math.max(1, Math.min(200, countInput));

    await runBulkHostelGenerate({
      mode: selectedMealCouponKind,
      groupName,
      tierName,
      seatZone: `Dining Counter • ${colorKey}`,
      unitPrice: 0,
      startNumber,
      count,
      parsedNames,
      sendEmails: false,
      outputId: 'lunch-gen-output',
      btnId: 'lunch-gen-btn',
      defaultBtnLabel: defaultBtn
    });
  }

  function renderLunchCouponOutput(coupons, groupName, targetId = 'lunch-gen-output') {
    const outEl = document.getElementById(targetId);
    if (!outEl) return;
    if (!coupons || coupons.length === 0) {
      outEl.innerHTML = '';
      return;
    }

    const pagesCount = Math.ceil(coupons.length / 10);
    const allSnack = coupons.every((c) => isSnackCoupon(c));
    const cardsHtml = coupons
      .map((c) => {
        const snack = isSnackCoupon(c);
        const theme = getMealColorTheme(c);
        const tagLabel = snack ? '☕ SNACK COUPON' : '🍽 LUNCH COUPON';
        return `
        <div style="position:relative;padding:10px;border-radius:12px;background:${theme.previewBg};color:#0f172a;text-align:center;border:1.5px dashed ${theme.border};">
          <button type="button" title="Delete coupon" onclick="window.AdminApp.deleteTicket('${escapeHtml(c.ticket_id)}')" style="position:absolute;top:6px;right:6px;width:22px;height:22px;border-radius:999px;border:1px solid #fecaca;background:#fee2e2;color:#b91c1c;font-weight:900;font-size:11px;cursor:pointer;line-height:1;">✕</button>
          <div style="font-size:0.65rem;font-weight:900;color:${theme.accentFg};letter-spacing:0.06em;">${tagLabel}</div>
          <div style="font-size:0.84rem;font-weight:900;margin:2px 0 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(c.full_name)}</div>
          <img src="${escapeHtml(c.qr_png_url)}" alt="${escapeHtml(c.ticket_id)}" style="width:120px;height:120px;display:block;margin:0 auto;border-radius:8px;background:#fff;padding:4px;" />
          <div style="font-family:var(--font-mono);font-size:0.72rem;font-weight:800;color:${theme.accentFg};margin-top:6px;">${escapeHtml(c.ticket_id)}</div>
          <div style="font-size:0.66rem;color:${theme.tagFg};font-weight:700;">${escapeHtml(c.tier_name)}</div>
        </div>
      `;
      })
      .join('');

    outEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <div style="font-weight:800;color:${allSnack ? '#5eead4' : '#fcd34d'};font-size:0.9rem;">
          ✓ Ready: ${coupons.length} Unique ${allSnack ? 'Snack' : 'Lunch'} Coupon(s) • Fits on ${pagesCount} A4 PDF page${pagesCount === 1 ? '' : 's'} (10 edge-to-edge, no header/footer)
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary btn-sm" onclick="window.AdminApp.printGeneratedLunchSheet()">🖨 Save / Print 10-per-A4 PDF</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.AdminApp.downloadGeneratedLunchCsv()">⬇ Download CSV</button>
          <button type="button" class="btn btn-success btn-sm" onclick="window.AdminApp.switchTab('scanner');">📷 Verify at Counter</button>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px;max-height:300px;overflow:auto;padding:4px;">
        ${cardsHtml}
      </div>
    `;
  }

  function printLunchCouponSheet(coupons, title = 'TEDx CS Academy Unique Meal Coupons') {
    if (!coupons || coupons.length === 0) {
      toast('No meal coupons to print.');
      return;
    }
    const origin = window.location.origin;
    const pages = [];
    for (let i = 0; i < coupons.length; i += 10) {
      const slice = coupons.slice(i, i + 10);
      const cardsHtml = slice
        .map((c) => {
          const snack = isSnackCoupon(c);
          const theme = getMealColorTheme(c);
          const qrPrefix = snack ? 'TEDXSNACK' : 'TEDXLUNCH';
          const qrText = c.qr_payload || `${qrPrefix}|${c.ticket_id}|${c.signature || ''}`;
          const qrUrl = c.qr_png_url
            ? `${origin}${c.qr_png_url}`
            : `${origin}/api/qr.png?text=${encodeURIComponent(qrText)}`;
          return `
            <div class="coupon-stub theme-${theme.key}">
              <div class="coupon-left">
                <div class="coupon-ribbon">
                  <span class="c-brand"><span class="ted">TED</span><span class="x">x</span> CS ACADEMY</span>
                  <span class="c-valid">${snack ? '☕ SNACK • ONCE' : '🍽 LUNCH • ONCE'}</span>
                </div>
                <div class="c-title">${escapeHtml(c.full_name || (snack ? 'SNACK COUPON' : 'LUNCH COUPON'))}</div>
                <div class="c-meal">${escapeHtml(c.tier_name || (snack ? 'Official Snack Coupon' : 'Official Lunch Coupon'))}</div>
                <div class="c-batch">${escapeHtml(c.institution || (snack ? 'TEDx Tea & Snack Break' : 'TEDx Official Lunch'))} • Dec 18, 2026</div>
                <div class="c-footer-row">
                  <span class="c-id">${escapeHtml(c.ticket_id)}</span>
                  <span class="c-note">${snack ? 'Refreshments Counter' : 'CS Hall Dining'}</span>
                </div>
              </div>
              <div class="coupon-perf" aria-hidden="true"></div>
              <div class="coupon-right">
                <div class="c-qr-frame">
                  <img src="${escapeHtml(qrUrl)}" alt="${escapeHtml(c.ticket_id)}" />
                </div>
                <div class="c-scan-lbl">${snack ? 'SCAN FOR SNACK' : 'SCAN FOR LUNCH'}</div>
              </div>
            </div>
          `;
        })
        .join('');

      pages.push(`
        <section class="a4-page">
          <div class="coupon-grid">${cardsHtml}</div>
        </section>
      `);
    }

    const themeCss = Object.values(MEAL_COLOR_THEMES)
      .map(
        (th) => `
    .coupon-stub.theme-${th.key} { background: ${th.cardBg}; }
    .coupon-stub.theme-${th.key} .coupon-ribbon { background: ${th.ribbonBg}; border-left-color: ${th.ribbonStripe}; }
    .coupon-stub.theme-${th.key} .c-valid { background: ${th.validBg}; color: ${th.validFg}; }
    .coupon-stub.theme-${th.key} .c-meal { color: ${th.tagFg}; background: ${th.tagBg}; border-color: ${th.border}; }
    .coupon-stub.theme-${th.key} .c-id, .coupon-stub.theme-${th.key} .c-scan-lbl { color: ${th.accentFg}; }`
      )
      .join('\n');

    const w = window.open('', '_blank', 'width=980,height=860');
    if (!w) {
      toast('Allow popups to open the A4 Meal Coupon PDF sheet.');
      return;
    }
    w.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4 portrait; margin: 0; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      margin: 0;
      padding: 14px;
      background: #e2e8f0;
      color: #0f172a;
    }
    .toolbar {
      max-width: 210mm;
      margin: 0 auto 12px;
      padding: 10px 14px;
      background: #0f172a;
      color: #ffffff;
      border-radius: 10px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }
    .toolbar small { display: block; color: #cbd5e1; font-size: 11px; margin-top: 2px; }
    .a4-page {
      width: 210mm;
      min-height: 297mm;
      margin: 0 auto 14px;
      padding: 6mm;
      background: #ffffff;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
      page-break-after: always;
      break-after: page;
    }
    .a4-page:last-of-type {
      page-break-after: auto;
      break-after: auto;
    }
    .coupon-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-auto-rows: 56.5mm;
      gap: 0;
      border-top: 1px dashed #64748b;
      border-left: 1px dashed #64748b;
    }
    .coupon-stub {
      position: relative;
      display: flex;
      align-items: stretch;
      border-right: 1px dashed #64748b;
      border-bottom: 1px dashed #64748b;
      border-radius: 0;
      overflow: hidden;
      height: 56.5mm;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .coupon-left {
      flex: 1;
      min-width: 0;
      padding: 3mm 3.5mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .coupon-ribbon {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
      background: #111118;
      color: #ffffff;
      padding: 1.5mm 2.5mm;
      border-radius: 5px;
      border-left: 4px solid #eb0028;
    }
    .c-brand { font-size: 8.5px; font-weight: 900; letter-spacing: 0.05em; }
    .c-brand .ted { color: #ffffff; }
    .c-brand .x { color: #eb0028; }
    .c-valid {
      font-size: 7.5px;
      font-weight: 900;
      padding: 1px 5px;
      border-radius: 999px;
      letter-spacing: 0.04em;
    }
    .c-title {
      font-size: 14px;
      font-weight: 900;
      color: #0f172a;
      letter-spacing: -0.02em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-top: 1.5mm;
    }
    .c-meal {
      display: inline-block;
      align-self: flex-start;
      font-size: 9px;
      font-weight: 800;
      border: 1px solid #f59e0b;
      padding: 1.5px 6px;
      border-radius: 999px;
      max-width: 100%;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .c-batch {
      font-size: 8.5px;
      color: #334155;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .c-footer-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 4px;
      padding-top: 1.5mm;
      border-top: 1px dotted #94a3b8;
    }
    .c-id {
      font-family: ui-monospace, SFMono-Regular, monospace;
      font-size: 8px;
      font-weight: 900;
      white-space: nowrap;
    }
    .c-note {
      font-size: 7.4px;
      font-weight: 700;
      color: #475569;
      white-space: nowrap;
    }
    .coupon-perf {
      width: 0;
      border-left: 1.5px dashed #94a3b8;
      margin: 2.5mm 0;
    }
    .coupon-right {
      width: 35mm;
      flex-shrink: 0;
      padding: 2.5mm;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      background: rgba(255, 255, 255, 0.72);
    }
    .c-qr-frame {
      width: 29mm;
      height: 29mm;
      padding: 1.2mm;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 5px;
    }
    .c-qr-frame img {
      width: 100%;
      height: 100%;
      display: block;
    }
    .c-scan-lbl {
      margin-top: 1.5mm;
      font-size: 7.2px;
      font-weight: 900;
      letter-spacing: 0.05em;
      text-align: center;
    }
${themeCss}
    @media print {
      html, body { margin: 0; padding: 0; background: #ffffff; }
      .no-print { display: none !important; }
      .a4-page { margin: 0; padding: 6mm; width: 210mm; min-height: 0; height: 297mm; box-shadow: none; }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <div>
      <strong>${escapeHtml(title)}</strong> — ${coupons.length} unique coupons (${Math.ceil(coupons.length / 10)} A4 page${Math.ceil(coupons.length / 10) === 1 ? '' : 's'}, no header/footer, 10 edge-to-edge)
      <small>No page header or footer printed • Cut straight along dashed lines (Paper Size: A4, Background graphics: On)</small>
    </div>
    <button onclick="window.print()" style="padding:8px 16px;background:#eb0028;color:#fff;border:0;border-radius:8px;font-weight:800;cursor:pointer;">🖨 Save A4 PDF / Print</button>
  </div>
  ${pages.join('\n')}
</body>
</html>`);
    w.document.close();
  }

  function printGeneratedLunchSheet() {
    const allSnack = lastGeneratedLunchCoupons.length > 0 && lastGeneratedLunchCoupons.every((c) => isSnackCoupon(c));
    printLunchCouponSheet(
      lastGeneratedLunchCoupons,
      allSnack ? 'TEDx CS Academy Unique Snack Coupons' : 'TEDx CS Academy Unique Lunch Coupons'
    );
  }

  function downloadGeneratedLunchCsv() {
    if (!lastGeneratedLunchCoupons || lastGeneratedLunchCoupons.length === 0) {
      toast('Generate lunch coupons first.');
      return;
    }
    exportTicketQrCsv(lastGeneratedLunchCoupons, `tedx-lunch-coupons-${Date.now()}.csv`);
  }

  function printGeneratedHostelSheet() {
    printTicketQrSheet(lastGeneratedHostelTickets, 'TEDx CS Academy Hostel QR Passes');
  }

  function printAllHostelTickets() {
    const q = (document.getElementById('db-search')?.value || '').trim().toLowerCase();
    const srcFilter = document.getElementById('db-filter-source')?.value || 'ALL';
    const statusFilter = document.getElementById('db-filter-status')?.value || 'ALL';
    const catFilter = document.getElementById('db-filter-category')?.value || 'ALL';
    const verified = (dashboardData?.tickets || []).filter((t) => {
      if (t.status !== 'VERIFIED') return false;
      if (srcFilter !== 'ALL' && getTicketSource(t) !== srcFilter) return false;
      if (catFilter !== 'ALL' && t.category !== catFilter) return false;
      if (statusFilter === 'CHECKED_IN' && !t.checked_in) return false;
      if (q) {
        const hay = `${t.ticket_id} ${t.full_name} ${t.email} ${t.institution} ${t.booking_ref}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (verified.length === 0) {
      toast('No verified tickets matching current filter to print.');
      return;
    }
    printTicketQrSheet(verified, 'TEDx CS Academy Verified QR Passes');
  }

  function exportTicketQrCsv(tickets, filename) {
    const origin = window.location.origin;
    const headers = ['Ticket ID', 'Booking Ref', 'Name', 'Pass Tier', 'Group', 'Checked In', 'QR Payload', 'QR Image URL'];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = tickets.map((t) => {
      const qrPayload = t.qr_payload || `TEDXCSA|${t.ticket_id}|${t.signature || ''}`;
      const qrUrl = t.qr_png_url ? `${origin}${t.qr_png_url}` : `${origin}/api/qr.png?text=${encodeURIComponent(qrPayload)}`;
      return [t.ticket_id, t.booking_ref, t.full_name, t.tier_name, t.institution, t.checked_in ? 'YES' : 'NO', qrPayload, qrUrl]
        .map(esc)
        .join(',');
    });
    const blob = new Blob([[headers.map(esc).join(','), ...rows].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function downloadBulkHostelCsv() {
    if (!lastGeneratedHostelTickets || lastGeneratedHostelTickets.length === 0) return;
    exportTicketQrCsv(lastGeneratedHostelTickets, `tedx-hostel-qr-passes-${new Date().toISOString().slice(0, 10)}.csv`);
  }

  async function sendTicketEmail({ bookingId = null, ticketId = null, forceResend = false, silent = false, skipReload = false } = {}) {
    try {
      const session = await SB.getSession();
      const token = session?.access_token;
      if (!token) {
        if (!silent) toast('Admin session expired — please refresh.');
        return null;
      }
      const res = await fetch('/api/send-ticket-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ bookingId, ticketId, forceResend })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (!silent) toast(data.error || 'Could not trigger E-Ticket email.');
        return data;
      }
      if (!silent) {
        toast(data.message || 'E-Ticket email processed.', 'success');
        if (!skipReload) await loadDashboard();
      } else if (data.sent > 0 && !skipReload) {
        toast(data.message, 'success');
        await loadDashboard();
      }
      return data;
    } catch (err) {
      if (!silent) toast(err.message);
      return null;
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

      toast('Payment verified! Sending E-Ticket email...', 'success');
      const emailRes = await sendTicketEmail({ bookingId: id, silent: true, skipReload: true });
      if (emailRes?.sent > 0) {
        toast(emailRes.message || `Verified & sent ${emailRes.sent} E-Ticket email(s).`, 'success');
      } else if (emailRes?.queued > 0) {
        toast('Payment verified! E-Ticket email queued for Gmail sender.', 'success');
      }
      await loadDashboard();
    } catch (err) {
      if (err?.message?.includes('idx_bookings_unique_verified_paise')) {
        toast('Another already-VERIFIED booking has this exact paise amount.');
      } else {
        toast(err.message);
      }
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
    if (!window.confirm(`Permanently remove booking ${ref} and all its attendees/tickets? This will also free their seats.`)) return;
    try {
      const { error } = await SB.client.from('bookings').delete().eq('id', id);
      if (error) throw error;
      await SB.client.from('audit_logs').insert({
        actor_id: currentUser.id,
        action: 'BOOKING_DELETED',
        actor: currentUser.email,
        target_id: ref
      });
      toast(`Removed booking ${ref}.`, 'success');
      await loadDashboard();
    } catch (err) {
      toast(err.message);
    }
  }

  async function revokeTicket(ticketRowId) {
    const t = (dashboardData?.tickets || []).find((x) => Number(x.id) === Number(ticketRowId));
    if (!t) return;
    if (!window.confirm(`Revoke pass ${t.ticket_id} for "${t.full_name}"? Their E-Ticket will immediately become invalid.`)) return;
    try {
      const { error } = await SB.client
        .from('tickets')
        .update({ status: 'REJECTED', checked_in: false, checked_in_at: null })
        .eq('id', t.id);
      if (error) throw error;

      // If all siblings on the parent booking are now rejected, mark booking REJECTED too
      const { data: siblings } = await SB.client.from('tickets').select('id, status').eq('booking_id', t.booking_id);
      if (Array.isArray(siblings) && siblings.length > 0 && siblings.every((s) => s.status === 'REJECTED')) {
        await SB.client
          .from('bookings')
          .update({
            status: 'REJECTED',
            rejection_reason: 'Pass revoked by organizer.',
            verified_by: currentUser.email,
            verified_at: new Date().toISOString()
          })
          .eq('id', t.booking_id);
      }

      await SB.client.from('audit_logs').insert({
        actor_id: currentUser.id,
        action: 'TICKET_REVOKED',
        actor: currentUser.email,
        target_id: t.ticket_id,
        details: { name: t.full_name, bookingRef: t.booking_ref }
      });

      toast(`Revoked pass for ${t.full_name} (${t.ticket_id}).`);
      await loadDashboard();
    } catch (err) {
      toast(err.message);
    }
  }

  /** Delete specified ticket rows in chunks, prune empty parent bookings, and sync preview state. */
  async function deleteTicketRows(ticketsToDelete, { auditAction, confirmMessage, targetLabel, successMessage }) {
    if (!ticketsToDelete || ticketsToDelete.length === 0) {
      toast('No matching passes or coupons found to delete.');
      return;
    }
    if (!window.confirm(confirmMessage)) return;

    try {
      const rowIds = ticketsToDelete.map((t) => Number(t.id)).filter((id) => Number.isFinite(id));
      for (let i = 0; i < rowIds.length; i += 50) {
        const chunk = rowIds.slice(i, i + 50);
        const { error } = await SB.client.from('tickets').delete().in('id', chunk);
        if (error) throw error;
      }

      // Prune bookings whose tickets were all deleted, or update remaining quantity
      const affectedBookingIds = [...new Set(ticketsToDelete.map((t) => Number(t.booking_id)).filter((id) => Number.isFinite(id)))];
      if (affectedBookingIds.length > 0) {
        const { data: remainingRows } = await SB.client
          .from('tickets')
          .select('id, booking_id')
          .in('booking_id', affectedBookingIds);

        const countByBooking = new Map();
        for (const r of remainingRows || []) {
          const bid = Number(r.booking_id);
          countByBooking.set(bid, (countByBooking.get(bid) || 0) + 1);
        }

        const emptyBookingIds = affectedBookingIds.filter((bid) => !countByBooking.has(bid));
        if (emptyBookingIds.length > 0) {
          await SB.client.from('bookings').delete().in('id', emptyBookingIds);
        }
        for (const [bid, remCount] of countByBooking.entries()) {
          await SB.client.from('bookings').update({ quantity: remCount }).eq('id', bid);
        }
      }

      const deletedTicketIdSet = new Set(ticketsToDelete.map((t) => String(t.ticket_id)));
      if (lastGeneratedHostelTickets.some((t) => deletedTicketIdSet.has(String(t.ticket_id)))) {
        lastGeneratedHostelTickets = lastGeneratedHostelTickets.filter((t) => !deletedTicketIdSet.has(String(t.ticket_id)));
        renderBulkHostelOutput(lastGeneratedHostelTickets, lastHostelGroupName, 0, lastHostelOutputId);
      }
      if (lastGeneratedLunchCoupons.some((t) => deletedTicketIdSet.has(String(t.ticket_id)))) {
        lastGeneratedLunchCoupons = lastGeneratedLunchCoupons.filter((t) => !deletedTicketIdSet.has(String(t.ticket_id)));
        renderLunchCouponOutput(lastGeneratedLunchCoupons, lastLunchGroupName, 'lunch-gen-output');
      }

      await SB.client.from('audit_logs').insert({
        actor_id: currentUser.id,
        action: auditAction,
        actor: currentUser.email,
        target_id: targetLabel,
        details: { deletedCount: ticketsToDelete.length }
      });

      toast(successMessage, 'success');
      await loadDashboard();
    } catch (err) {
      toast(err.message || 'Delete failed.');
    }
  }

  async function deleteHostelGroup(groupName) {
    const tickets = (dashboardData?.tickets || []).filter(
      (t) => getTicketSource(t) === 'HOSTEL_BULK' && ((t.institution || 'CS Academy Hostel').trim() || 'CS Academy Hostel') === groupName
    );
    await deleteTicketRows(tickets, {
      auditAction: 'HOSTEL_BATCH_DELETED',
      targetLabel: groupName,
      confirmMessage: `Permanently delete all ${tickets.length} hostel pass(es) in "${groupName}"? Their printed QRs will immediately become invalid.`,
      successMessage: `Deleted ${tickets.length} hostel pass(es) from "${groupName}".`
    });
  }

  async function deleteAllHostelPasses() {
    const tickets = (dashboardData?.tickets || []).filter((t) => getTicketSource(t) === 'HOSTEL_BULK');
    await deleteTicketRows(tickets, {
      auditAction: 'HOSTEL_ALL_DELETED',
      targetLabel: 'ALL_HOSTEL_PASSES',
      confirmMessage: `Permanently delete ALL ${tickets.length} generated Hostel Passes from the database? This cannot be undone.`,
      successMessage: `Deleted all ${tickets.length} hostel pass(es).`
    });
  }

  async function deleteLunchGroup(groupName) {
    const tickets = (dashboardData?.tickets || []).filter(
      (t) =>
        getTicketSource(t) === 'LUNCH_COUPON' &&
        !isSnackCoupon(t) &&
        ((t.institution || 'TEDx Official Lunch').trim() || 'TEDx Official Lunch') === groupName
    );
    await deleteTicketRows(tickets, {
      auditAction: 'LUNCH_BATCH_DELETED',
      targetLabel: groupName,
      confirmMessage: `Permanently delete all ${tickets.length} lunch coupon(s) in "${groupName}"? Their printed QRs will immediately become invalid.`,
      successMessage: `Deleted ${tickets.length} lunch coupon(s) from "${groupName}".`
    });
  }

  async function deleteSnackGroup(groupName) {
    const tickets = (dashboardData?.tickets || []).filter(
      (t) =>
        getTicketSource(t) === 'LUNCH_COUPON' &&
        isSnackCoupon(t) &&
        ((t.institution || 'TEDx Tea & Snack Break').trim() || 'TEDx Tea & Snack Break') === groupName
    );
    await deleteTicketRows(tickets, {
      auditAction: 'SNACK_BATCH_DELETED',
      targetLabel: groupName,
      confirmMessage: `Permanently delete all ${tickets.length} snack coupon(s) in "${groupName}"? Their printed QRs will immediately become invalid.`,
      successMessage: `Deleted ${tickets.length} snack coupon(s) from "${groupName}".`
    });
  }

  async function deleteAllLunchCoupons() {
    const tickets = (dashboardData?.tickets || []).filter((t) => getTicketSource(t) === 'LUNCH_COUPON');
    await deleteTicketRows(tickets, {
      auditAction: 'LUNCH_ALL_DELETED',
      targetLabel: 'ALL_MEAL_COUPONS',
      confirmMessage: `Permanently delete ALL ${tickets.length} generated Lunch & Snack Coupons from the database? This cannot be undone.`,
      successMessage: `Deleted all ${tickets.length} meal coupon(s).`
    });
  }

  async function deleteTicket(ticketIdOrRowId) {
    const t = (dashboardData?.tickets || []).find(
      (x) => Number(x.id) === Number(ticketIdOrRowId) || String(x.ticket_id) === String(ticketIdOrRowId)
    );
    if (!t) return;
    await deleteTicketRows([t], {
      auditAction: 'ATTENDEE_REMOVED',
      targetLabel: t.ticket_id,
      confirmMessage: `Permanently remove "${t.full_name}" (${t.ticket_id}) from the database?\n\nThis deletes it even if verified and invalidates its QR code.`,
      successMessage: `Removed ${t.full_name} (${t.ticket_id}).`
    });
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

  function vibrate(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch {
      // ignore
    }
  }

  function playTone(type) {
    if (!soundEnabled) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const gain = ctx.createGain();
      gain.connect(ctx.destination);
      const now = ctx.currentTime;

      if (type === 'ok') {
        const o1 = ctx.createOscillator();
        const o2 = ctx.createOscillator();
        o1.type = 'sine';
        o2.type = 'sine';
        o1.frequency.setValueAtTime(660, now);
        o2.frequency.setValueAtTime(990, now + 0.09);
        o1.connect(gain);
        o2.connect(gain);
        gain.gain.setValueAtTime(0.16, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
        o1.start(now);
        o1.stop(now + 0.11);
        o2.start(now + 0.09);
        o2.stop(now + 0.34);
      } else if (type === 'warn') {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(460, now);
        osc.frequency.setValueAtTime(380, now + 0.12);
        osc.connect(gain);
        gain.gain.setValueAtTime(0.15, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
        osc.start(now);
        osc.stop(now + 0.3);
      } else {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(210, now);
        osc.frequency.setValueAtTime(160, now + 0.12);
        osc.connect(gain);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
        osc.start(now);
        osc.stop(now + 0.32);
      }
    } catch {
      // ignore
    }
  }

  function renderRecentCheckIns() {
    const listEl = document.getElementById('scanner-recent-list');
    if (!listEl || !dashboardData?.tickets) return;
    const recent = dashboardData.tickets
      .filter((t) => t.checked_in && t.checked_in_at)
      .sort((a, b) => new Date(b.checked_in_at) - new Date(a.checked_in_at))
      .slice(0, 8);

    if (recent.length === 0) {
      listEl.innerHTML = '<div style="font-size:0.84rem;color:var(--text-muted);padding:6px 0;">No delegates checked in yet.</div>';
      return;
    }

    listEl.innerHTML = recent
      .map((t) => {
        const isMeal = getTicketSource(t) === 'LUNCH_COUPON';
        const isSnack = isMeal && isSnackCoupon(t);
        const pillStyle = isSnack
          ? 'font-size:0.68rem;background:rgba(20,184,166,0.18);color:#5eead4;border-color:rgba(45,212,191,0.45);'
          : isMeal
            ? 'font-size:0.68rem;background:rgba(245,158,11,0.16);color:#fcd34d;border-color:rgba(245,158,11,0.45);'
            : 'font-size:0.68rem;';
        const pillText = isSnack ? '☕ Snack' : isMeal ? '🍽 Lunch' : '● Checked In';
        return `
        <div class="scan-recent-item">
          <div>
            <div style="font-weight:700;color:#fff;">${escapeHtml(t.full_name)}</div>
            <div style="font-family:var(--font-mono);font-size:0.75rem;color:var(--text-muted);">${escapeHtml(t.ticket_id)}</div>
          </div>
          <div style="text-align:right;">
            <span class="status-pill status-CHECKED_IN" style="${pillStyle}">${pillText}</span>
            <div style="font-size:0.72rem;color:var(--text-muted);margin-top:3px;">${new Date(t.checked_in_at).toLocaleTimeString('en-IN')}</div>
          </div>
        </div>`;
      })
      .join('');
  }

  function showScanOverlay({ state, pill, title, subtitle = '', detailsHtml = '', actionsHtml = '' }) {
    const overlay = document.getElementById('scan-overlay');
    const sheet = document.getElementById('scan-sheet');
    const iconEl = document.getElementById('scan-overlay-icon');
    const pillEl = document.getElementById('scan-overlay-pill');
    const titleEl = document.getElementById('scan-overlay-title');
    const subEl = document.getElementById('scan-overlay-subtitle');
    const detEl = document.getElementById('scan-overlay-details');
    const actEl = document.getElementById('scan-overlay-actions');
    if (!overlay || !sheet) return;

    sheet.className = `scan-sheet state-${state}`;
    if (state === 'loading') {
      iconEl.innerHTML = '<div class="scan-spinner"></div>';
    } else if (state === 'ok') {
      iconEl.innerHTML = `
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
          <path class="scan-check-path" d="M20 6L9 17l-5-5" />
        </svg>`;
    } else if (state === 'warn') {
      iconEl.innerHTML = `
        <svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
          <line x1="12" y1="9" x2="12" y2="13"/>
          <line x1="12" y1="17" x2="12.01" y2="17"/>
        </svg>`;
    } else {
      iconEl.innerHTML = `
        <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>`;
    }

    pillEl.textContent = pill;
    titleEl.textContent = title;
    subEl.textContent = subtitle;
    detEl.innerHTML = detailsHtml;
    actEl.innerHTML = actionsHtml;
    overlay.classList.add('open');
  }

  function dismissScanOverlay() {
    const overlay = document.getElementById('scan-overlay');
    if (overlay) overlay.classList.remove('open');
    const vp = document.getElementById('scanner-viewport');
    if (vp) vp.classList.remove('is-flash-ok');

    if (scannerActive && scannerPaused && html5QrScanner) {
      try {
        html5QrScanner.resume();
        scannerPaused = false;
        const hudStatus = document.getElementById('scanner-hud-status');
        if (hudStatus) hudStatus.textContent = 'Point at QR or Barcode';
      } catch {
        scannerPaused = false;
      }
    }
    const inputEl = document.getElementById('gate-code-input');
    if (inputEl && !scannerActive) inputEl.focus();
  }

  async function verifyGateScan(code) {
    const rawCode = String(code || '').trim();
    if (!rawCode || scanInFlight) return;
    scanInFlight = true;

    const autoCheckIn = document.getElementById('gate-auto-checkin').checked;
    const body = document.getElementById('gate-result-body');

    if (scannerActive && !scannerPaused && html5QrScanner) {
      try {
        html5QrScanner.pause(true);
        scannerPaused = true;
      } catch {
        // ignore
      }
    }

    showScanOverlay({
      state: 'loading',
      pill: 'QUERYING LIVE DATABASE',
      title: 'Verifying Pass...',
      subtitle: rawCode
    });

    try {
      let ticketIdQuery = rawCode;
      let providedSig = null;

      if (rawCode.startsWith('TEDXCSA|') || rawCode.startsWith('TEDXLUNCH|') || rawCode.startsWith('TEDXSNACK|')) {
        const parts = rawCode.split('|');
        ticketIdQuery = parts[1] || '';
        providedSig = parts[2] || null;
      } else if (rawCode.includes('id=')) {
        try {
          const u = new URL(rawCode.startsWith('http') ? rawCode : `https://tedx.local/${rawCode}`);
          ticketIdQuery = u.searchParams.get('id') || rawCode;
        } catch {
          // ignore
        }
      }

      const safeId = String(ticketIdQuery || '').replace(/[^A-Za-z0-9\-_]/g, '').trim();
      const norm = safeId.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const orClauses = [];
      if (safeId) orClauses.push(`ticket_id.ilike.${safeId}`);
      if (norm) orClauses.push(`barcode_payload.ilike.${norm}`);
      const { data: initialRow, error: fetchErr } = orClauses.length
        ? await SB.client.from('tickets').select('*').or(orClauses.join(',')).maybeSingle()
        : { data: null, error: null };

      if (fetchErr) throw fetchErr;

      let row = initialRow;

      if (!row) {
        playTone('err');
        vibrate([170, 60, 170]);
        body.innerHTML = `<div style="padding:18px;border-radius:14px;background:var(--crimson-bg);border:1px solid rgba(239,68,68,0.4);color:#fca5a5;font-weight:700;">✕ INVALID: Ticket ID not found in Supabase database.</div>`;
        showScanOverlay({
          state: 'err',
          pill: 'NOT FOUND IN DATABASE',
          title: 'Invalid Ticket',
          subtitle: 'This QR / Ticket ID does not match any pass in Supabase.',
          detailsHtml: `<div class="scan-detail-box"><div class="scan-detail-row"><span style="color:var(--text-muted);">Scanned Code</span><code class="mono">${escapeHtml(rawCode)}</code></div></div>`,
          actionsHtml: `<button type="button" class="btn btn-primary" style="width:100%;" onclick="window.AdminApp.dismissScanOverlay()">Scan Next Pass →</button>`
        });
        return;
      }

      if (providedSig && providedSig !== row.signature) {
        playTone('err');
        vibrate([170, 60, 170]);
        body.innerHTML = `<div style="padding:18px;border-radius:14px;background:var(--crimson-bg);border:1px solid rgba(239,68,68,0.4);color:#fca5a5;font-weight:700;">✕ INVALID SIGNATURE: Counterfeit or altered QR code!</div>`;
        showScanOverlay({
          state: 'err',
          pill: 'SECURITY ALERT',
          title: 'Signature Mismatch',
          subtitle: 'Counterfeit or tampered QR payload detected.',
          detailsHtml: `<div class="scan-detail-box"><div class="scan-detail-row"><span style="color:var(--text-muted);">Ticket ID</span><code class="mono">${escapeHtml(row.ticket_id)}</code></div></div>`,
          actionsHtml: `<button type="button" class="btn btn-primary" style="width:100%;" onclick="window.AdminApp.dismissScanOverlay()">Scan Next Pass →</button>`
        });
        return;
      }

      let checkInChanged = false;
      const isMealCoupon = getTicketSource(row) === 'LUNCH_COUPON';
      const isSnack = isMealCoupon && isSnackCoupon(row);
      const isLunchCoupon = isMealCoupon;
      if (autoCheckIn && row.status === 'VERIFIED' && !row.checked_in) {
        const now = new Date().toISOString();
        const { data: updatedRow, error: updErr } = await SB.client
          .from('tickets')
          .update({ checked_in: true, checked_in_at: now })
          .eq('id', row.id)
          .eq('checked_in', false)
          .select('*')
          .maybeSingle();

        if (updErr) throw updErr;

        if (updatedRow) {
          row = updatedRow;
          checkInChanged = true;
          await SB.client.from('audit_logs').insert({
            actor_id: currentUser.id,
            action: isLunchCoupon ? 'LUNCH_COUPON_REDEEMED' : 'GATE_CHECKIN',
            actor: currentUser.email,
            target_id: row.ticket_id,
            details: { name: row.full_name, method: scannerActive ? 'MOBILE_CAMERA' : 'MANUAL_OR_USB' }
          });
        } else {
          // Another gate device checked this ticket in simultaneously
          const { data: freshRow } = await SB.client.from('tickets').select('*').eq('id', row.id).maybeSingle();
          if (freshRow) row = freshRow;
        }
      }

      const valid = row.status === 'VERIFIED';
      const vp = document.getElementById('scanner-viewport');

      if (!valid) {
        playTone('err');
        vibrate([170, 60, 170]);
      } else if (row.checked_in && !checkInChanged) {
        playTone('warn');
        vibrate([110, 50, 110]);
      } else {
        playTone('ok');
        vibrate([70, 35, 110]);
        if (vp) vp.classList.add('is-flash-ok');
      }

      const checkedInTimeStr = row.checked_in_at ? new Date(row.checked_in_at).toLocaleString('en-IN') : '—';
      const detailBoxHtml = `
        <div class="scan-detail-box">
          <div class="scan-detail-row">
            <span style="color:var(--text-muted);">${isLunchCoupon ? 'Coupon ID' : 'Ticket ID'}</span>
            <code class="mono" style="color:#fff;font-weight:800;">${escapeHtml(row.ticket_id)}</code>
          </div>
          <div class="scan-detail-row">
            <span style="color:var(--text-muted);">${isLunchCoupon ? 'Meal Type' : 'Booking Ref'}</span>
            <span class="mono">${escapeHtml(isLunchCoupon ? row.tier_name : row.booking_ref)}</span>
          </div>
          <div class="scan-detail-row">
            <span style="color:var(--text-muted);">${isLunchCoupon ? 'Batch' : 'Category'}</span>
            <span>${escapeHtml(isLunchCoupon ? (row.institution || 'Official Lunch') : `${row.category || 'Attendee'}${row.institution ? ' • ' + row.institution : ''}`)}</span>
          </div>
          ${
            row.checked_in
              ? `<div class="scan-detail-row">
                   <span style="color:var(--text-muted);">${isLunchCoupon ? 'Redeemed At' : 'Checked In'}</span>
                   <strong style="color:#6ee7b7;">${escapeHtml(checkedInTimeStr)}</strong>
                 </div>`
              : ''
          }
        </div>`;

      if (!valid) {
        showScanOverlay({
          state: 'err',
          pill: `STATUS: ${row.status}`,
          title: isLunchCoupon ? 'Invalid Lunch Coupon' : 'Pass Not Verified',
          subtitle: `${row.full_name} — Not valid / revoked.`,
          detailsHtml: detailBoxHtml,
          actionsHtml: `<button type="button" class="btn btn-primary" style="width:100%;" onclick="window.AdminApp.dismissScanOverlay()">Scan Next Code →</button>`
        });
      } else if (row.checked_in && !checkInChanged) {
        showScanOverlay({
          state: 'warn',
          pill: isLunchCoupon ? '⚠ COUPON ALREADY USED' : '⚠ ALREADY CHECKED IN',
          title: row.full_name,
          subtitle: isLunchCoupon ? `Already redeemed at ${checkedInTimeStr} — single-use only!` : `Already scanned at ${checkedInTimeStr}`,
          detailsHtml: detailBoxHtml,
          actionsHtml: `
            <button type="button" class="btn btn-primary" style="flex:1;min-width:160px;" onclick="window.AdminApp.dismissScanOverlay()">Scan Next Code →</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="window.AdminApp.toggleCheckIn('${escapeHtml(row.ticket_id)}', false).then(() => window.AdminApp.dismissScanOverlay())">${isLunchCoupon ? 'Undo Redemption' : 'Undo Check-In'}</button>
          `
        });
      } else if (checkInChanged) {
        showScanOverlay({
          state: 'ok',
          pill: isSnack ? '☕ SNACK COUPON VALID & REDEEMED' : isLunchCoupon ? '🍽 LUNCH COUPON VALID & REDEEMED' : '● DATABASE UPDATED — CHECKED IN',
          title: row.full_name,
          subtitle: isSnack ? 'Single-use snack coupon verified • Hand over tea & snacks!' : isLunchCoupon ? 'Single-use meal coupon verified • Hand over lunch!' : 'Verified Pass • Welcome to TEDx CS Academy Coimbatore',
          detailsHtml: detailBoxHtml,
          actionsHtml: `<button type="button" class="btn btn-success" style="width:100%;font-size:1rem;padding:14px 20px;" onclick="window.AdminApp.dismissScanOverlay()">Scan Next Code →</button>`
        });
      } else {
        showScanOverlay({
          state: 'ok',
          pill: isSnack ? '☕ VALID SNACK COUPON' : isLunchCoupon ? '🍽 VALID LUNCH COUPON' : '✓ VALID VERIFIED PASS',
          title: row.full_name,
          subtitle: isSnack ? 'Valid unused Snack Coupon (Auto check-in is off)' : isLunchCoupon ? 'Valid unused Lunch Coupon (Auto check-in is off)' : 'Verified pass (Auto check-in is currently unchecked)',
          detailsHtml: detailBoxHtml,
          actionsHtml: `
            <button type="button" class="btn btn-success" style="flex:1;min-width:160px;" onclick="window.AdminApp.toggleCheckIn('${escapeHtml(row.ticket_id)}', true).then(() => window.AdminApp.dismissScanOverlay())">${isLunchCoupon ? 'Redeem Coupon Now' : 'Confirm Check-In Now'}</button>
            <button type="button" class="btn btn-secondary" onclick="window.AdminApp.dismissScanOverlay()">Close</button>
          `
        });
      }

      body.innerHTML = `
        <div style="padding:16px;border-radius:14px;background:${valid ? 'rgba(16,185,129,0.1)' : 'var(--crimson-bg)'};border:1px solid ${valid ? 'rgba(16,185,129,0.4)' : 'rgba(239,68,68,0.4)'};margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
            <strong style="font-size:1.05rem;">${valid ? (checkInChanged ? (isLunchCoupon ? '🍽 LUNCH COUPON REDEEMED NOW' : '✓ VERIFIED & CHECKED IN NOW') : row.checked_in ? (isLunchCoupon ? '⚠ COUPON ALREADY USED' : '⚠ ALREADY CHECKED IN') : (isLunchCoupon ? '🍽 VALID LUNCH COUPON' : '✓ VALID VERIFIED PASS')) : `✕ NOT VALID (${escapeHtml(row.status)})`}</strong>
            ${statusBadge(row.status, Boolean(row.checked_in))}
          </div>
        </div>

        <div style="display:grid;gap:8px;font-size:0.9rem;">
          <div><span style="color:var(--text-muted);">${isLunchCoupon ? 'Coupon:' : 'Delegate:'}</span> <strong style="font-size:1.1rem;">${escapeHtml(row.full_name)}</strong></div>
          <div><span style="color:var(--text-muted);">ID:</span> <code style="font-family:var(--font-mono);">${escapeHtml(row.ticket_id)}</code></div>
          <div><span style="color:var(--text-muted);">${isLunchCoupon ? 'Meal / Batch:' : 'Category:'}</span> ${escapeHtml(isLunchCoupon ? row.tier_name : row.category)} • ${escapeHtml(row.institution || '—')}</div>
          ${row.checked_in_at ? `<div><span style="color:var(--text-muted);">${isLunchCoupon ? 'Redeemed At:' : 'Checked In At:'}</span> ${escapeHtml(checkedInTimeStr)}</div>` : ''}
        </div>

        ${
          valid
            ? `<div style="margin-top:16px;">
                 <button type="button" class="btn btn-sm ${row.checked_in ? 'btn-secondary' : 'btn-success'}" onclick="window.AdminApp.toggleCheckInFromCard('${escapeHtml(row.ticket_id)}', ${!row.checked_in})">
                   ${row.checked_in ? (isLunchCoupon ? 'Undo Redemption' : 'Undo Check-In') : (isLunchCoupon ? 'Redeem Lunch Coupon' : 'Confirm Gate Check-In')}
                 </button>
               </div>`
            : ''
        }
      `;

      if (checkInChanged) await loadDashboard();
      document.getElementById('gate-code-input').value = '';
    } catch (err) {
      playTone('err');
      vibrate([170, 60, 170]);
      showScanOverlay({
        state: 'err',
        pill: 'DATABASE ERROR',
        title: 'Verification Failed',
        subtitle: err.message || 'Could not reach Supabase database.',
        actionsHtml: `<button type="button" class="btn btn-primary" style="width:100%;" onclick="window.AdminApp.dismissScanOverlay()">Try Again</button>`
      });
    } finally {
      scanInFlight = false;
    }
  }

  async function toggleCheckInFromCard(ticketId, nextState) {
    await toggleCheckIn(ticketId, nextState);
    const body = document.getElementById('gate-result-body');
    const updated = (dashboardData?.tickets || []).find((x) => x.ticket_id === ticketId);
    if (!body || !updated) return;
    const ts = updated.checked_in_at ? new Date(updated.checked_in_at).toLocaleString('en-IN') : '';
    body.innerHTML = `
      <div style="padding:16px;border-radius:14px;background:rgba(16,185,129,0.1);border:1px solid rgba(16,185,129,0.4);margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <strong style="font-size:1.05rem;">${updated.checked_in ? '✓ VERIFIED & CHECKED IN NOW' : '✓ VALID VERIFIED PASS (Check-in Undone)'}</strong>
          ${statusBadge(updated.status, Boolean(updated.checked_in))}
        </div>
      </div>
      <div style="display:grid;gap:8px;font-size:0.9rem;">
        <div><span style="color:var(--text-muted);">Delegate:</span> <strong style="font-size:1.1rem;">${escapeHtml(updated.full_name)}</strong></div>
        <div><span style="color:var(--text-muted);">Ticket ID:</span> <code style="font-family:var(--font-mono);">${escapeHtml(updated.ticket_id)}</code></div>
        <div><span style="color:var(--text-muted);">Category:</span> ${escapeHtml(updated.category)} • ${escapeHtml(updated.institution || '—')}</div>
        ${ts ? `<div><span style="color:var(--text-muted);">Checked In At:</span> ${escapeHtml(ts)}</div>` : ''}
      </div>
      <div style="margin-top:16px;">
        <button type="button" class="btn btn-sm ${updated.checked_in ? 'btn-secondary' : 'btn-success'}" onclick="window.AdminApp.toggleCheckInFromCard('${escapeHtml(updated.ticket_id)}', ${!updated.checked_in})">
          ${updated.checked_in ? 'Undo Check-In' : 'Confirm Gate Check-In'}
        </button>
      </div>
    `;
  }

  function updateTorchUi(supported) {
    const torchBtn = document.getElementById('btn-torch-cam');
    if (!torchBtn) return;
    torchBtn.style.display = supported ? 'inline-flex' : 'none';
    torchBtn.textContent = torchEnabled ? 'Flashlight: ON' : 'Flashlight';
    torchBtn.classList.toggle('btn-primary', torchEnabled);
    torchBtn.classList.toggle('btn-secondary', !torchEnabled);
  }

  async function startCameraScanner(cameraOverrideId = null) {
    const note = document.getElementById('scanner-cam-note');
    const viewport = document.getElementById('scanner-viewport');
    const idleState = document.getElementById('scanner-idle-state');

    if (!window.Html5Qrcode) {
      note.textContent = 'Camera scanner library failed to load. Please refresh or enter Ticket ID above.';
      return;
    }

    if (scannerActive) {
      await stopCameraScanner();
    }

    try {
      note.textContent = 'Requesting rear camera permission...';
      if (idleState) idleState.style.display = 'none';

      const formatsToSupport = window.Html5QrcodeSupportedFormats
        ? [window.Html5QrcodeSupportedFormats.QR_CODE, window.Html5QrcodeSupportedFormats.CODE_128]
        : undefined;

      html5QrScanner = new window.Html5Qrcode('scanner-reader', {
        formatsToSupport,
        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
        verbose: false
      });

      let cameraConfig = { facingMode: 'environment' };
      try {
        availableCameras = await window.Html5Qrcode.getCameras();
        if (cameraOverrideId) {
          cameraConfig = cameraOverrideId;
        } else if (availableCameras.length > 0) {
          const backIdx = availableCameras.findIndex((c) => /back|rear|environment/i.test(c.label || ''));
          currentCameraIdx = backIdx >= 0 ? backIdx : availableCameras.length - 1;
          if (availableCameras[currentCameraIdx]?.id && availableCameras[currentCameraIdx].label) {
            cameraConfig = availableCameras[currentCameraIdx].id;
          }
        }
      } catch {
        // Ignore enumerate failure; fallback to facingMode environment
      }

      const scanConfig = {
        fps: 15,
        qrbox: (vw, vh) => ({
          width: Math.max(180, Math.floor(vw * 0.78)),
          height: Math.max(150, Math.floor(vh * 0.6))
        })
      };

      await html5QrScanner.start(
        cameraConfig,
        scanConfig,
        (decodedText) => {
          const now = Date.now();
          if (scanInFlight || scannerPaused) return;
          if (decodedText === lastScannedCode && now - lastScannedAt < 2500) return;
          lastScannedCode = decodedText;
          lastScannedAt = now;
          const hudStatus = document.getElementById('scanner-hud-status');
          if (hudStatus) hudStatus.textContent = 'Code Detected — Checking...';
          verifyGateScan(decodedText);
        },
        () => {}
      );

      scannerActive = true;
      scannerPaused = false;
      torchEnabled = false;
      if (viewport) viewport.classList.add('is-active');
      document.getElementById('btn-start-cam').style.display = 'none';
      document.getElementById('btn-stop-cam').style.display = 'inline-flex';
      const flipBtn = document.getElementById('btn-flip-cam');
      if (flipBtn) flipBtn.style.display = availableCameras.length > 1 ? 'inline-flex' : 'none';

      try {
        const caps = html5QrScanner.getRunningTrackCameraCapabilities();
        updateTorchUi(Boolean(caps?.torchFeature?.()?.isSupported?.()));
      } catch {
        updateTorchUi(false);
      }

      note.textContent = 'Camera live — point at any E-Ticket QR code or Code 128 barcode.';
    } catch (err) {
      scannerActive = false;
      if (idleState) idleState.style.display = 'flex';
      if (viewport) viewport.classList.remove('is-active');
      note.textContent = `Camera permission / launch error: ${err?.message || err}. You can also tap "Scan Photo" or type the Ticket ID.`;
    }
  }

  async function stopCameraScanner() {
    scannerPaused = false;
    torchEnabled = false;
    updateTorchUi(false);

    if (html5QrScanner) {
      try {
        if (scannerActive) await html5QrScanner.stop();
      } catch {
        // ignore
      }
      try {
        html5QrScanner.clear();
      } catch {
        // ignore
      }
      html5QrScanner = null;
    }

    scannerActive = false;
    const vp = document.getElementById('scanner-viewport');
    if (vp) vp.classList.remove('is-active', 'is-flash-ok');
    const idleState = document.getElementById('scanner-idle-state');
    if (idleState) idleState.style.display = 'flex';

    const startBtn = document.getElementById('btn-start-cam');
    const stopBtn = document.getElementById('btn-stop-cam');
    const flipBtn = document.getElementById('btn-flip-cam');
    if (startBtn) startBtn.style.display = 'inline-flex';
    if (stopBtn) stopBtn.style.display = 'none';
    if (flipBtn) flipBtn.style.display = 'none';
  }

  async function flipCamera() {
    if (!availableCameras || availableCameras.length < 2) return;
    currentCameraIdx = (currentCameraIdx + 1) % availableCameras.length;
    await startCameraScanner(availableCameras[currentCameraIdx].id);
  }

  async function toggleTorch() {
    if (!html5QrScanner || !scannerActive) return;
    try {
      const caps = html5QrScanner.getRunningTrackCameraCapabilities();
      const torch = caps?.torchFeature?.();
      if (!torch?.isSupported?.()) return;
      torchEnabled = !torchEnabled;
      await torch.apply(torchEnabled);
      updateTorchUi(true);
    } catch (err) {
      torchEnabled = false;
      updateTorchUi(false);
      toast('Flashlight unavailable on this lens.');
    }
  }

  function toggleSound() {
    soundEnabled = !soundEnabled;
    const btn = document.getElementById('btn-sound-cam');
    if (btn) btn.textContent = soundEnabled ? 'Sound: ON' : 'Sound: OFF';
  }

  async function scanPhotoFile(e) {
    const file = e.target?.files?.[0];
    if (!file || !window.Html5Qrcode) return;
    const wasActive = scannerActive;
    if (wasActive) await stopCameraScanner();

    try {
      const formatsToSupport = window.Html5QrcodeSupportedFormats
        ? [window.Html5QrcodeSupportedFormats.QR_CODE, window.Html5QrcodeSupportedFormats.CODE_128]
        : undefined;
      const tempScanner = new window.Html5Qrcode('scanner-reader', { formatsToSupport, verbose: false });
      const decoded = await tempScanner.scanFile(file, false);
      tempScanner.clear();
      await verifyGateScan(decoded);
    } catch {
      playTone('err');
      vibrate([150, 60, 150]);
      toast('No readable TEDx QR code or barcode found in that photo.');
    } finally {
      e.target.value = '';
    }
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
    document.getElementById('cfg-ev-phone').value = event.contactPhone || '+91 96119 82418';
    document.getElementById('cfg-ev-capacity').value = event.totalCapacity || 100;
    document.getElementById('cfg-ev-manual').checked = event.requireManualVerification !== false;
    const soldOutChk = document.getElementById('cfg-ev-soldout');
    if (soldOutChk) soldOutChk.checked = event.soldOut === true;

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
      contactPhone: document.getElementById('cfg-ev-phone').value.trim(),
      totalCapacity: Number(document.getElementById('cfg-ev-capacity').value) || 100,
      requireManualVerification: document.getElementById('cfg-ev-manual').checked,
      soldOut: Boolean(document.getElementById('cfg-ev-soldout')?.checked)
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
    setUserFilter,
    filterDatabaseByEmail,
    downloadUsersExport,
    viewProof,
    closeModal,
    openBulkVerifyModal,
    scanBulkStatement,
    confirmBulkVerify,
    openSceeneImportModal,
    previewSceeneImport,
    updateSceeneConfirmBtn,
    confirmSceeneImport,
    openBulkHostelModal,
    submitBulkHostelGenerate,
    submitInlineHostelGenerate,
    setMealCouponKind,
    setMealCouponColor,
    submitLunchCouponGenerate,
    printGeneratedHostelSheet,
    printGeneratedLunchSheet,
    printAllLunchCoupons,
    printLunchGroup,
    printSnackGroup,
    downloadLunchGroupCsv,
    downloadSnackGroupCsv,
    downloadGeneratedLunchCsv,
    printAllHostelTickets,
    printAllHostelOnly,
    printHostelGroup,
    printBookingQrBatch,
    downloadHostelGroupCsv,
    filterDatabaseByGroup,
    downloadBulkHostelCsv,
    verifyBooking,
    sendTicketEmail,
    rejectBooking,
    deleteBooking,
    revokeTicket,
    deleteTicket,
    deleteHostelGroup,
    deleteAllHostelPasses,
    deleteLunchGroup,
    deleteSnackGroup,
    deleteAllLunchCoupons,
    toggleCheckIn,
    toggleCheckInFromCard,
    verifyGateScan,
    dismissScanOverlay,
    startCameraScanner,
    stopCameraScanner,
    flipCamera,
    toggleTorch,
    toggleSound,
    clearCustomQr,
    saveAllSettings,
    downloadExport
  };
})();
