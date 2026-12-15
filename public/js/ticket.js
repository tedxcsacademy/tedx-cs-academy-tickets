window.TicketApp = (() => {
  const { escapeHtml, renderLockup, statusBadge, toast, copyText, formatDateDisplay } = window.TEDxBrand;
  const SB = window.TEDxSupabase;

  let currentData = null;
  let currentUser = null;
  let eventCfg = {};
  let pollTimer = null;

  async function init() {
    try {
      const { data: evRow } = await SB.client.from('settings').select('value').eq('key', 'event').maybeSingle();
      if (evRow?.value) eventCfg = evRow.value;
      else {
        const cfgRes = await fetch('/api/config');
        const cfg = await cfgRes.json();
        eventCfg = cfg.event || {};
      }
    } catch {
      eventCfg = {};
    }
    document.getElementById('nav-brand').innerHTML = renderLockup(eventCfg);

    document.getElementById('lookup-form').addEventListener('submit', (e) => {
      e.preventDefault();
      lookupTickets(document.getElementById('lookup-input').value.trim());
    });

    const session = await SB.getSession();
    await handleAuth(session?.user || null);

    SB.client.auth.onAuthStateChange(async (ev, nextSession) => {
      if (ev === 'INITIAL_SESSION') return;
      await handleAuth(nextSession?.user || null);
    });
  }

  let lastTicketAuthKey;

  async function handleAuth(user) {
    const authKey = user ? `${user.id}:${user.email || ''}` : 'guest';
    if (authKey === lastTicketAuthKey) return;
    lastTicketAuthKey = authKey;
    currentUser = user;
    SB.renderNavUserChip(user, 'nav-user-slot');

    const authBox = document.getElementById('ticket-auth-box');
    const params = new URLSearchParams(window.location.search);
    const idParam = params.get('id');

    if (!user) {
      authBox.innerHTML = `
        <div class="google-auth-gate" style="margin:10px auto 0;padding:24px;">
          <div style="font-size:0.9rem;color:var(--text-secondary);margin-bottom:14px;">
            Sign in with your Google account to automatically view and print your booked E-Tickets.
          </div>
          ${SB.renderGoogleButton('Sign in with Google', 'ticket-google-btn')}
        </div>
      `;
      if (idParam) {
        document.getElementById('lookup-input').value = idParam;
      }
      return;
    }

    authBox.innerHTML = '';

    if (idParam) {
      document.getElementById('lookup-input').value = idParam;
      await loadTicket(idParam);
      return;
    }

    // Auto-load user's own tickets from Supabase
    const { data: myTickets } = await SB.client
      .from('tickets')
      .select('*, bookings(utr_number, payment_method, total_amount, quantity, rejection_reason, verified_at)')
      .order('id', { ascending: false })
      .limit(20);

    if (myTickets && myTickets.length > 0) {
      renderResultsList(myTickets, 'Your Google Account Passes');
      await loadTicket(myTickets[0].ticket_id);
    }
  }

  function renderResultsList(tickets, heading = null) {
    const resultsBox = document.getElementById('lookup-results');
    const headerHtml = heading
      ? `<div style="font-size:0.78rem;font-weight:800;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.06em;">${escapeHtml(heading)}</div>`
      : '';

    resultsBox.innerHTML =
      headerHtml +
      tickets
        .map(
          (t) => `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 14px;border-radius:12px;background:var(--bg-obsidian);border:1px solid var(--border-subtle);">
            <div>
              <div style="font-weight:800;">${escapeHtml(t.full_name)} <span style="font-family:var(--font-mono);font-size:0.8rem;color:var(--text-muted);">(${escapeHtml(t.ticket_id)})</span></div>
              <div style="font-size:0.8rem;color:var(--text-secondary);">${escapeHtml(t.tier_name)} • ${escapeHtml(t.category)}</div>
            </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                ${statusBadge(t.status, Boolean(t.checked_in))}
                <button type="button" class="btn ${t.status === 'VERIFIED' ? 'btn-secondary' : 'btn-secondary'} btn-sm" onclick="window.TicketApp.loadTicket('${escapeHtml(t.ticket_id)}')">
                  ${t.status === 'VERIFIED' ? 'View Pass' : 'Check Status'}
                </button>
                ${
                  t.status === 'VERIFIED'
                    ? `<button type="button" class="btn btn-primary btn-sm" onclick="window.TicketApp.downloadById('${escapeHtml(t.ticket_id)}')">⬇ Download E-Ticket</button>`
                    : ''
                }
              </div>
          </div>`
        )
        .join('');
  }

  async function lookupTickets(query) {
    if (!query || query.length < 3) {
      toast('Enter at least 3 characters to search.');
      return;
    }
    const resultsBox = document.getElementById('lookup-results');
    resultsBox.innerHTML = '<div style="font-size:0.85rem;color:var(--text-muted);">Searching tickets...</div>';

    try {
      if (currentUser) {
        const clean = query.replace(/[^A-Za-z0-9@._+\-\s]/g, '').trim();
        const norm = clean.toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (clean.length < 3) {
          resultsBox.innerHTML = '<div style="font-size:0.86rem;color:#fca5a5;">Enter at least 3 valid letters or digits to search.</div>';
          return;
        }
        const { data: rows, error } = await SB.client
          .from('tickets')
          .select('*, bookings(utr_number, payment_method, total_amount, quantity, rejection_reason, verified_at)')
          .or(`ticket_id.ilike.%${clean}%,barcode_payload.ilike.%${norm}%,booking_ref.ilike.%${clean}%,email.ilike.%${clean}%,phone.ilike.%${clean}%`)
          .order('id', { ascending: false })
          .limit(25);

        if (!error && rows) {
          if (rows.length === 0) {
            resultsBox.innerHTML = '<div style="font-size:0.86rem;color:#fca5a5;">No matching tickets found under your account.</div>';
            return;
          }
          if (rows.length === 1) {
            resultsBox.innerHTML = '';
            await loadTicket(rows[0].ticket_id);
            return;
          }
          renderResultsList(rows);
          return;
        }
      }

      // Fallback API
      const res = await fetch(`/api/tickets/lookup?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Search failed.');
      const tickets = data.tickets || [];
      if (tickets.length === 0) {
        resultsBox.innerHTML = currentUser
          ? '<div style="font-size:0.86rem;color:#fca5a5;">No matching tickets found.</div>'
          : '<div style="font-size:0.86rem;color:#fbbf24;">Please sign in with the Google account used for booking to view your E-Tickets.</div>';
        return;
      }
      if (tickets.length === 1) {
        resultsBox.innerHTML = '';
        await loadTicket(tickets[0].ticket_id);
        return;
      }
      renderResultsList(tickets);
    } catch (err) {
      resultsBox.innerHTML = `<div style="font-size:0.86rem;color:#fca5a5;">${escapeHtml(err.message)}</div>`;
    }
  }

  async function buildQrDataUrl(qrPayload) {
    try {
      const res = await fetch(`/api/qr?text=${encodeURIComponent(qrPayload)}`);
      if (res.ok) {
        const d = await res.json();
        if (d.dataUrl) return d.dataUrl;
      }
    } catch {
      // ignore
    }
    return '';
  }

  async function loadTicket(ticketId, silent = false) {
    try {
      let ticket = null;
      let qrPayload = '';
      let qrDataUrl = '';

      if (currentUser) {
        const safeId = String(ticketId || '').replace(/[^A-Za-z0-9\-_]/g, '').trim();
        const norm = safeId.toUpperCase().replace(/[^A-Z0-9]/g, '');
        const orClauses = [];
        if (safeId) orClauses.push(`ticket_id.ilike.${safeId}`);
        if (norm) orClauses.push(`barcode_payload.ilike.${norm}`);
        const { data: row } = orClauses.length
          ? await SB.client
              .from('tickets')
              .select('*, bookings(utr_number, payment_method, total_amount, unit_price, quantity, payment_date, rejection_reason, verified_at)')
              .or(orClauses.join(','))
              .maybeSingle()
          : { data: null };

        if (row) {
          const bk = Array.isArray(row.bookings) ? row.bookings[0] : row.bookings || {};
          ticket = {
            ...row,
            utr_number: bk.utr_number || '',
            payment_method: bk.payment_method || '',
            total_amount: bk.total_amount || 0,
            rejection_reason: bk.rejection_reason || '',
            verified_at: bk.verified_at || null
          };
          if (ticket.status === 'VERIFIED') {
            qrPayload = `TEDXCSA|${ticket.ticket_id}|${ticket.signature}`;
            qrDataUrl = await buildQrDataUrl(qrPayload);
          }
        }
      }

      if (!ticket) {
        const res = await fetch(`/api/tickets/${encodeURIComponent(ticketId)}`);
        const data = await res.json();
        if (!res.ok) {
          if (pollTimer && res.status === 404) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          throw new Error(
            currentUser
              ? data.error || 'Ticket not found under your Google account.'
              : 'Please sign in with Google above to view this E-Ticket.'
          );
        }
        ticket = data.ticket;
        if (data.event) eventCfg = data.event;
        qrPayload = data.qrPayload;
        qrDataUrl = data.qrDataUrl;
      }

      const data = { ticket, event: eventCfg, qrPayload, qrDataUrl };
      currentData = data;
      renderTicket(data);

      const url = new URL(window.location.href);
      const shouldAutoDownload = url.searchParams.get('download') === '1';
      url.searchParams.set('id', data.ticket.ticket_id);
      url.searchParams.delete('download');
      window.history.replaceState({}, '', url.toString());

      setupAutoPoll(data.ticket);
      if (shouldAutoDownload && data.ticket.status === 'VERIFIED') {
        setTimeout(() => downloadPng(), 220);
      }
    } catch (err) {
      if (!silent) toast(err.message || 'Could not load ticket.');
    }
  }

  function setupAutoPoll(ticket) {
    if (pollTimer) clearInterval(pollTimer);
    const note = document.getElementById('live-poll-note');
    const pendNote = document.getElementById('pending-poll-note');

    if (ticket.status === 'PENDING_VERIFICATION') {
      if (note) note.textContent = '';
      if (pendNote) pendNote.textContent = '◷ Auto-checking verification status every 8 seconds...';
      pollTimer = setInterval(() => loadTicket(ticket.ticket_id, true), 8000);
    } else if (ticket.status === 'VERIFIED' && !ticket.checked_in) {
      if (note) note.textContent = '✓ Payment verified — E-Ticket is active for auditorium entry.';
    } else if (ticket.checked_in) {
      if (note) note.textContent = `● Checked in at gate on ${new Date(ticket.checked_in_at).toLocaleString('en-IN')}`;
    } else {
      if (note) note.textContent = '';
    }
  }

  function renderTicket(data) {
    const t = data.ticket;
    const ev = data.event || {};

    const emptyEl = document.getElementById('ticket-empty');
    const stageEl = document.getElementById('ticket-stage');
    const pendingEl = document.getElementById('ticket-pending-view');
    const rejectedEl = document.getElementById('ticket-rejected-view');

    if (emptyEl) emptyEl.style.display = 'none';

    if (t.status !== 'VERIFIED') {
      if (stageEl) stageEl.style.display = 'none';
      const qrImg = document.getElementById('tk-qr-img');
      if (qrImg) qrImg.src = '';
      const barcodeSvg = document.getElementById('barcode-svg');
      if (barcodeSvg) barcodeSvg.innerHTML = '';

      if (t.status === 'REJECTED') {
        if (pendingEl) pendingEl.style.display = 'none';
        if (rejectedEl) rejectedEl.style.display = 'block';
        const reasonEl = document.getElementById('rej-reason-text');
        if (reasonEl) {
          reasonEl.textContent = t.rejection_reason || 'Please contact the organizing desk for clarification.';
        }
      } else {
        if (rejectedEl) rejectedEl.style.display = 'none';
        if (pendingEl) pendingEl.style.display = 'block';
        const pName = document.getElementById('pend-name');
        const pRef = document.getElementById('pend-ref');
        const pTid = document.getElementById('pend-tid');
        if (pName) pName.textContent = t.full_name || '—';
        if (pRef) pRef.textContent = t.booking_ref || '—';
        if (pTid) pTid.textContent = t.ticket_id || '—';
      }
      return;
    }

    if (pendingEl) pendingEl.style.display = 'none';
    if (rejectedEl) rejectedEl.style.display = 'none';
    if (stageEl) stageEl.style.display = 'block';

    document.getElementById('ticket-brand-lockup').innerHTML = renderLockup(ev);
    document.getElementById('tk-theme').textContent = `${ev.themeTitle || 'What If?'} • OFFICIAL E-TICKET`;
    document.getElementById('tk-status-badge').innerHTML = statusBadge(t.status, Boolean(t.checked_in));

    document.getElementById('tk-name').textContent = t.full_name;
    document.getElementById('tk-category').textContent = t.category;
    const instParts = [t.institution].filter(Boolean);
    document.getElementById('tk-inst-summary').textContent = instParts.join(' • ');

    document.getElementById('tk-dob').textContent = `${formatDateDisplay(t.dob)} (${t.age} yrs)`;
    document.getElementById('tk-booking-utr').textContent = `${t.booking_ref} • UTR ${t.utr_number}`;
    document.getElementById('tk-contact').textContent = t.phone || t.email || '—';

    document.getElementById('tk-event-date').textContent = ev.dateDisplay || 'Friday, December 18, 2026';
    document.getElementById('tk-venue').textContent = ev.venueName || 'CS Hall, CS Academy Coimbatore';
    document.getElementById('tk-venue-addr').textContent = ev.venueAddress || 'Coimbatore';
    const mapsLink = document.getElementById('tk-maps-link');
    if (mapsLink) mapsLink.href = ev.venueMapUrl || 'https://share.google/V2NxaaXZuupWZ4OjQ';
    document.getElementById('tk-disclaimer').textContent = ev.disclaimer || 'x = independently organized TED event.';

    const rejBanner = document.getElementById('tk-rejection-banner');
    if (t.status === 'REJECTED') {
      rejBanner.style.display = 'block';
      rejBanner.innerHTML = `<strong>Payment Verification Failed:</strong> ${escapeHtml(t.rejection_reason || 'Please contact the organizing desk.')}`;
    } else {
      rejBanner.style.display = 'none';
    }

    document.getElementById('tk-id-display').textContent = t.ticket_id;
    document.getElementById('tk-sig').textContent = `SIG: ${t.signature}`;
    document.getElementById('tk-qr-img').src = data.qrDataUrl;

    if (window.JsBarcode) {
      window.JsBarcode('#barcode-svg', t.barcode_payload, {
        format: 'CODE128',
        lineColor: '#080808',
        background: '#ffffff',
        width: 2.1,
        height: 62,
        displayValue: true,
        fontSize: 13,
        fontOptions: 'bold',
        margin: 4
      });
    }
  }

  function copyTicketId() {
    if (currentData?.ticket?.ticket_id) {
      copyText(currentData.ticket.ticket_id, 'Ticket ID copied');
    }
  }

  async function downloadPng() {
    if (!currentData || currentData.ticket?.status !== 'VERIFIED') {
      toast('Your E-Ticket PNG unlocks once payment verification is complete.');
      return;
    }
    try {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }
    } catch {
      // ignore
    }
    const t = currentData.ticket;
    const ev = currentData.event || {};

    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 960;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#0D0D11';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const grad = ctx.createLinearGradient(0, 0, 1600, 180);
    grad.addColorStop(0, '#0B0B0F');
    grad.addColorStop(0.65, '#1D060B');
    grad.addColorStop(1, '#3A0410');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1600, 170);

    ctx.fillStyle = '#EB0028';
    ctx.fillRect(0, 170, 1600, 6);

    ctx.fillStyle = '#EB0028';
    ctx.font = '900 44px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(ev.brandMain || 'TED', 64, 62);
    const tedWidth = ctx.measureText(ev.brandMain || 'TED').width;
    ctx.font = '900 30px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(ev.brandSup || 'x', 64 + tedWidth + 2, 44);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '400 26px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(ev.chapterLine1 || 'CS Academy', 64, 102);

    const cityStr = `${ev.chapterLine2 || 'Coimbatore'} `;
    ctx.font = '400 26px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(cityStr, 64, 136);
    const cityW = ctx.measureText(cityStr).width;
    const youthText = ev.chapterYouth !== undefined ? ev.chapterYouth : 'Youth';
    if (youthText) {
      ctx.font = '800 26px "Plus Jakarta Sans", Arial, sans-serif';
      ctx.fillText(youthText, 64 + cityW, 136);
    }

    ctx.textAlign = 'right';
    ctx.fillStyle = '#FF657F';
    ctx.font = '800 20px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(`${ev.themeTitle || 'What If?'} • OFFICIAL E-TICKET`, 1536, 76);

    const statusLabel =
      t.checked_in
        ? 'CHECKED IN'
        : t.status === 'VERIFIED'
        ? '✓ VERIFIED PASS'
        : t.status === 'REJECTED'
        ? '✕ REJECTED'
        : '◷ PENDING VERIFICATION';
    ctx.fillStyle = t.status === 'VERIFIED' ? '#34D399' : t.status === 'REJECTED' ? '#F87171' : '#FBBF24';
    ctx.font = '800 24px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(statusLabel, 1536, 118);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#767686';
    ctx.font = '700 18px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText('DELEGATE / ATTENDEE', 64, 240);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 48px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(t.full_name, 64, 296);

    ctx.fillStyle = '#FF5D77';
    ctx.font = '700 22px "Plus Jakarta Sans", Arial, sans-serif';
    const instLine = [t.category, t.institution].filter(Boolean).join(' • ');
    ctx.fillText(instLine, 64, 336);

    const drawField = (label, val, x, y) => {
      ctx.fillStyle = '#767686';
      ctx.font = '700 16px "Plus Jakarta Sans", Arial, sans-serif';
      ctx.fillText(label, x, y);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 24px "Plus Jakarta Sans", Arial, sans-serif';
      ctx.fillText(String(val || '—'), x, y + 32);
    };

    drawField('DATE OF BIRTH & AGE', `${formatDateDisplay(t.dob)} (${t.age} yrs)`, 64, 415);
    drawField('CONTACT', t.phone || t.email || '—', 500, 415);
    drawField('BOOKING REF & UTR', `${t.booking_ref} • ${t.utr_number}`, 64, 520);

    ctx.fillStyle = '#15151C';
    ctx.fillRect(1020, 225, 516, 405);
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1020, 225, 516, 405);

    drawField('EVENT DATE', ev.dateDisplay || 'Friday, December 18, 2026', 1052, 285);
    drawField('VENUE', ev.venueName || 'CS Hall, CS Academy Coimbatore', 1052, 395);
    ctx.fillStyle = '#B4B4C0';
    ctx.font = '500 18px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(ev.venueAddress || 'Coimbatore', 1052, 458);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 675, 1600, 285);

    ctx.fillStyle = '#555555';
    ctx.font = '800 18px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText('UNIQUE TICKET ID & GATE BARCODE', 64, 725);
    ctx.fillStyle = '#080808';
    ctx.font = '900 34px "JetBrains Mono", monospace';
    ctx.fillText(t.ticket_id, 64, 770);

    const barcodeSvg = document.getElementById('barcode-svg');
    if (barcodeSvg) {
      const svgXml = new XMLSerializer().serializeToString(barcodeSvg);
      const svgBlob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' });
      const svgUrl = URL.createObjectURL(svgBlob);
      await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const ratio = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 3.8;
          const drawH = 135;
          const drawW = Math.min(540, Math.round(drawH * ratio));
          const finalH = Math.round(drawW / ratio);
          ctx.drawImage(img, 58, 788, drawW, finalH);
          URL.revokeObjectURL(svgUrl);
          resolve();
        };
        img.onerror = resolve;
        img.src = svgUrl;
      });
    }

    const qrSrc = currentData.qrDataUrl;
    if (qrSrc) {
      await new Promise((resolve) => {
        const qImg = new Image();
        qImg.onload = () => {
          ctx.drawImage(qImg, 1310, 705, 220, 220);
          resolve();
        };
        qImg.onerror = resolve;
        qImg.src = qrSrc;
      });
    }

    ctx.fillStyle = '#555555';
    ctx.font = '700 16px "JetBrains Mono", monospace';
    ctx.fillText(`SIG: ${t.signature}`, 640, 906);
    ctx.fillStyle = '#777777';
    ctx.font = '600 14px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText('© 2026 TEDx CS Academy. All rights reserved.', 640, 932);

    const triggerDownload = (href, revokeAfter = false) => {
      const link = document.createElement('a');
      link.download = `${t.ticket_id}.png`;
      link.href = href;
      document.body.appendChild(link);
      link.click();
      link.remove();
      if (revokeAfter) {
        setTimeout(() => URL.revokeObjectURL(href), 2000);
      }
    };

    if (canvas.toBlob) {
      await new Promise((resolve) => {
        canvas.toBlob((blob) => {
          if (blob) {
            triggerDownload(URL.createObjectURL(blob), true);
          } else {
            triggerDownload(canvas.toDataURL('image/png'));
          }
          resolve();
        }, 'image/png');
      });
    } else {
      triggerDownload(canvas.toDataURL('image/png'));
    }
    toast(`Downloaded ${t.ticket_id}.png`, 'success');
  }

  async function downloadById(ticketId) {
    await loadTicket(ticketId, false);
    if (currentData?.ticket?.status === 'VERIFIED') {
      setTimeout(() => downloadPng(), 220);
    }
  }

  async function refreshCurrent() {
    if (currentData?.ticket?.ticket_id) {
      await loadTicket(currentData.ticket.ticket_id, false);
      if (currentData?.ticket?.status === 'PENDING_VERIFICATION') {
        toast('Still verifying payment — check back shortly (up to 1 day).');
      } else if (currentData?.ticket?.status === 'VERIFIED') {
        toast('Verified! Your official E-Ticket is now unlocked.', 'success');
      }
    }
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    loadTicket,
    refreshCurrent,
    copyTicketId,
    downloadPng,
    downloadById
  };
})();
