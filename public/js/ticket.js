window.TicketApp = (() => {
  const { escapeHtml, renderLockup, statusBadge, toast, copyText, formatDateDisplay } = window.TEDxBrand;

  let currentData = null;
  let pollTimer = null;

  async function init() {
    try {
      const cfgRes = await fetch('/api/config');
      const cfg = await cfgRes.json();
      document.getElementById('nav-brand').innerHTML = renderLockup(cfg.event);
    } catch {
      document.getElementById('nav-brand').innerHTML = renderLockup({});
    }

    document.getElementById('lookup-form').addEventListener('submit', (e) => {
      e.preventDefault();
      lookupTickets(document.getElementById('lookup-input').value.trim());
    });

    const params = new URLSearchParams(window.location.search);
    const idParam = params.get('id');
    if (idParam) {
      document.getElementById('lookup-input').value = idParam;
      await loadTicket(idParam);
    }
  }

  async function lookupTickets(query) {
    if (!query || query.length < 3) {
      toast('Enter at least 3 characters to search.');
      return;
    }
    const resultsBox = document.getElementById('lookup-results');
    resultsBox.innerHTML = '<div style="font-size:0.85rem;color:var(--text-muted);">Searching database...</div>';

    try {
      const res = await fetch(`/api/tickets/lookup?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Search failed.');

      const tickets = data.tickets || [];
      if (tickets.length === 0) {
        resultsBox.innerHTML = '<div style="font-size:0.86rem;color:#fca5a5;">No matching tickets found. Double-check your Ticket ID, UTR, Email, or Phone.</div>';
        return;
      }

      if (tickets.length === 1) {
        resultsBox.innerHTML = '';
        await loadTicket(tickets[0].ticket_id);
        return;
      }

      resultsBox.innerHTML = tickets
        .map(
          (t) => `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 14px;border-radius:12px;background:var(--bg-obsidian);border:1px solid var(--border-subtle);">
            <div>
              <div style="font-weight:800;">${escapeHtml(t.full_name)} <span style="font-family:var(--font-mono);font-size:0.8rem;color:var(--text-muted);">(${escapeHtml(t.ticket_id)})</span></div>
              <div style="font-size:0.8rem;color:var(--text-secondary);">${escapeHtml(t.tier_name)} • ${escapeHtml(t.category)}</div>
            </div>
            <div style="display:flex;align-items:center;gap:10px;">
              ${statusBadge(t.status, Boolean(t.checked_in))}
              <button type="button" class="btn btn-primary btn-sm" onclick="window.TicketApp.loadTicket('${escapeHtml(t.ticket_id)}')">View Pass</button>
            </div>
          </div>`
        )
        .join('');
    } catch (err) {
      resultsBox.innerHTML = `<div style="font-size:0.86rem;color:#fca5a5;">${escapeHtml(err.message)}</div>`;
    }
  }

  async function loadTicket(ticketId, silent = false) {
    try {
      const res = await fetch(`/api/tickets/${encodeURIComponent(ticketId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ticket not found.');

      currentData = data;
      renderTicket(data);

      const url = new URL(window.location.href);
      url.searchParams.set('id', data.ticket.ticket_id);
      window.history.replaceState({}, '', url.toString());

      setupAutoPoll(data.ticket);
    } catch (err) {
      if (!silent) toast(err.message || 'Could not load ticket.');
    }
  }

  function setupAutoPoll(ticket) {
    if (pollTimer) clearInterval(pollTimer);
    const note = document.getElementById('live-poll-note');

    if (ticket.status === 'PENDING_VERIFICATION') {
      note.textContent = '◷ Payment verification pending — auto-checking live status every 8s...';
      pollTimer = setInterval(() => loadTicket(ticket.ticket_id, true), 8000);
    } else if (ticket.status === 'VERIFIED' && !ticket.checked_in) {
      note.textContent = '✓ Payment verified — E-Ticket is active for auditorium entry.';
    } else if (ticket.checked_in) {
      note.textContent = `● Checked in at gate on ${new Date(ticket.checked_in_at).toLocaleString('en-IN')}`;
    } else {
      note.textContent = '';
    }
  }

  function renderTicket(data) {
    const t = data.ticket;
    const ev = data.event || {};

    document.getElementById('ticket-empty').style.display = 'none';
    document.getElementById('ticket-stage').style.display = 'block';

    document.getElementById('ticket-brand-lockup').innerHTML = renderLockup(ev);
    document.getElementById('tk-theme').textContent = `${ev.themeTitle || 'UNBOUND'} • OFFICIAL E-TICKET`;
    document.getElementById('tk-status-badge').innerHTML = statusBadge(t.status, Boolean(t.checked_in));

    document.getElementById('tk-name').textContent = t.full_name;
    document.getElementById('tk-category').textContent = t.category;
    const instParts = [t.institution, t.campus, t.grade_or_role].filter(Boolean);
    document.getElementById('tk-inst-summary').textContent = instParts.join(' • ') || t.city || '';

    document.getElementById('tk-tier').textContent = t.tier_name;
    document.getElementById('tk-zone').textContent = t.seat_zone;
    document.getElementById('tk-dob').textContent = `${formatDateDisplay(t.dob)} (${t.age} yrs)`;
    document.getElementById('tk-dietary').textContent = `${t.dietary}${t.tshirt_size ? ` • Size ${t.tshirt_size}` : ''}`;
    document.getElementById('tk-booking-utr').textContent = `${t.booking_ref} • UTR ${t.utr_number}`;
    document.getElementById('tk-roll').textContent = t.roll_or_id || '—';

    document.getElementById('tk-event-date').textContent = ev.dateDisplay || 'TBA';
    document.getElementById('tk-event-time').textContent = `Gates ${ev.gatesOpen || '08:15 AM'} • ${ev.timeDisplay || ''}`;
    document.getElementById('tk-venue').textContent = ev.venueName || 'CS Academy Auditorium';
    document.getElementById('tk-venue-addr').textContent = ev.venueAddress || 'Coimbatore';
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

    // Render Code128 Barcode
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
    if (!currentData) return;
    const t = currentData.ticket;
    const ev = currentData.event || {};

    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 960;
    const ctx = canvas.getContext('2d');

    // Background obsidian card
    ctx.fillStyle = '#0D0D11';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Top red header gradient
    const grad = ctx.createLinearGradient(0, 0, 1600, 180);
    grad.addColorStop(0, '#0B0B0F');
    grad.addColorStop(0.65, '#1D060B');
    grad.addColorStop(1, '#3A0410');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1600, 170);

    // Red divider bar
    ctx.fillStyle = '#EB0028';
    ctx.fillRect(0, 170, 1600, 6);

    // TEDx Wordmark
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 58px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(ev.brandMain || 'TED', 64, 108);
    const tedWidth = ctx.measureText(ev.brandMain || 'TED').width;
    ctx.fillStyle = '#EB0028';
    ctx.font = '900 40px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(ev.brandSup || 'x', 64 + tedWidth + 2, 82);

    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(235, 58);
    ctx.lineTo(235, 118);
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 28px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(ev.chapterLine1 || 'CS Academy', 260, 86);
    ctx.fillStyle = '#B4B4C0';
    ctx.font = '600 19px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText((ev.chapterLine2 || 'Coimbatore').toUpperCase(), 260, 116);

    // Theme + Status badge on top right
    ctx.textAlign = 'right';
    ctx.fillStyle = '#FF657F';
    ctx.font = '800 20px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(`${ev.themeTitle || 'UNBOUND'} • OFFICIAL E-TICKET`, 1536, 76);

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

    // Body details
    ctx.textAlign = 'left';
    ctx.fillStyle = '#767686';
    ctx.font = '700 18px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText('DELEGATE / ATTENDEE', 64, 240);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 48px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(t.full_name, 64, 296);

    ctx.fillStyle = '#FF5D77';
    ctx.font = '700 22px "Plus Jakarta Sans", Arial, sans-serif';
    const instLine = [t.category, t.institution, t.campus, t.grade_or_role].filter(Boolean).join(' • ');
    ctx.fillText(instLine, 64, 336);

    const drawField = (label, val, x, y) => {
      ctx.fillStyle = '#767686';
      ctx.font = '700 16px "Plus Jakarta Sans", Arial, sans-serif';
      ctx.fillText(label, x, y);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 24px "Plus Jakarta Sans", Arial, sans-serif';
      ctx.fillText(String(val || '—'), x, y + 32);
    };

    drawField('PASS TIER', t.tier_name, 64, 405);
    drawField('AUDITORIUM ZONE', t.seat_zone, 500, 405);
    drawField('DATE OF BIRTH & AGE', `${formatDateDisplay(t.dob)} (${t.age} yrs)`, 64, 495);
    drawField('DIETARY / MERCH', `${t.dietary} • Size ${t.tshirt_size || 'M'}`, 500, 495);
    drawField('BOOKING REF & UTR', `${t.booking_ref} • ${t.utr_number}`, 64, 585);
    drawField('ROLL / ID NO.', t.roll_or_id || '—', 500, 585);

    // Right event box
    ctx.fillStyle = '#15151C';
    ctx.fillRect(1020, 225, 516, 405);
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1020, 225, 516, 405);

    drawField('EVENT DATE', ev.dateDisplay || 'TBA', 1052, 275);
    drawField('GATES OPEN', `${ev.gatesOpen || '08:15 AM IST'}`, 1052, 365);
    drawField('VENUE', ev.venueName || 'CS Academy Auditorium', 1052, 455);
    ctx.fillStyle = '#B4B4C0';
    ctx.font = '500 18px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(ev.venueAddress || 'Coimbatore', 1052, 518);

    // White lower stub
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 675, 1600, 285);

    ctx.fillStyle = '#555555';
    ctx.font = '800 18px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText('UNIQUE TICKET ID & GATE BARCODE', 64, 725);
    ctx.fillStyle = '#080808';
    ctx.font = '900 34px "JetBrains Mono", monospace';
    ctx.fillText(t.ticket_id, 64, 770);

    // Draw Barcode SVG onto canvas
    const barcodeSvg = document.getElementById('barcode-svg');
    if (barcodeSvg) {
      const svgXml = new XMLSerializer().serializeToString(barcodeSvg);
      const svgBlob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' });
      const svgUrl = URL.createObjectURL(svgBlob);
      await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          ctx.drawImage(img, 58, 785, 520, 140);
          URL.revokeObjectURL(svgUrl);
          resolve();
        };
        img.onerror = resolve;
        img.src = svgUrl;
      });
    }

    // Draw QR image onto canvas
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
    ctx.fillText(`SIG: ${t.signature}`, 640, 910);

    const link = document.createElement('a');
    link.download = `${t.ticket_id}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    toast(`Downloaded ${t.ticket_id}.png`, 'success');
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    loadTicket,
    copyTicketId,
    downloadPng
  };
})();
