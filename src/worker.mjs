import qrcode from 'qrcode-generator';

const DEFAULT_CONFIG = {
  event: {
    brandMain: 'TED',
    brandSup: 'x',
    chapterLine1: 'CS Academy',
    chapterLine2: 'Coimbatore',
    chapterYouth: 'Youth',
    themeTitle: 'What If?',
    themeSubtitle: 'The questions that change everything',
    dateDisplay: 'Friday, December 18, 2026',
    dateISO: '2026-12-18',
    timeDisplay: '08:30 AM – 01:30 PM IST',
    gatesOpen: '08:15 AM IST',
    venueName: 'CS Hall, CS Academy Coimbatore',
    venueAddress: 'Kovaipudur, Coimbatore, Tamil Nadu 641042',
    venueMapUrl: 'https://share.google/V2NxaaXZuupWZ4OjQ',
    contactEmail: 'tedxcsacademy@gmail.com',
    contactPhone: '+91 96119 82418',
    totalCapacity: 100,
    requireManualVerification: true,
    disclaimer: 'This independent TEDxYouth event is operated under license from TED.'
  },
  bank: {
    accountName: 'TEDx CS Academy Coimbatore Youth',
    bankName: '',
    accountNumber: '',
    ifsc: '',
    branch: '',
    upiId: 'kratheesh2021-1@okaxis',
    customQrPath: '',
    instructions:
      'Copy the Exact Amount (including the unique paise) and scan the QR code or open Google Pay / any UPI app. Entering the exact paise verifies your booking automatically — UTR entry is optional.'
  },
  tiers: [
    {
      id: 'early-bird',
      name: 'Early Bird Pass',
      badge: 'EARLY BIRD • SAVE ₹200',
      price: 1199,
      originalPrice: 1399,
      quota: 100,
      saleStart: '2026-12-06T00:00:00+05:30',
      saleEnd: '2026-12-12T23:59:59+05:30',
      windowLabel: 'Dec 6 – Dec 12',
      seatZone: 'CS Hall Main Arena',
      description: 'Early Bird access open Dec 6 – Dec 12, 2026. Save ₹200 off the regular ₹1,399 pass.',
      perks: [
        'Full-day access to all TEDx talks & live performances',
        'Scannable barcode E-Ticket & gate entry',
        'Refreshments & lunch included'
      ],
      active: true
    },
    {
      id: 'standard',
      name: 'Standard Pass',
      badge: 'REGULAR PASS',
      price: 1399,
      originalPrice: null,
      quota: 100,
      saleStart: '2026-12-13T00:00:00+05:30',
      saleEnd: '2026-12-17T23:59:59+05:30',
      windowLabel: 'Dec 13 – Dec 17',
      seatZone: 'CS Hall Main Arena',
      description: 'Regular admission pass open Dec 13 – Dec 17, 2026 at CS Hall.',
      perks: [
        'Full-day access to all TEDx talks & live performances',
        'Scannable barcode E-Ticket & gate entry',
        'Refreshments & lunch included'
      ],
      active: true
    }
  ]
};

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders
    }
  });
}

function sanitizeText(val, maxLen = 200) {
  if (val === undefined || val === null) return '';
  return String(val).trim().slice(0, maxLen);
}

function generateCode(length = 6) {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function calculateAge(dobStr) {
  const dob = new Date(dobStr);
  if (Number.isNaN(dob.getTime())) return 0;
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  const m = now.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) age--;
  return Math.max(0, age);
}

async function sha256Hex(str) {
  const data = new TextEncoder().encode(String(str));
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64u) {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function bytesToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function extractBankCreditFromText(text) {
  const clean = String(text || '').trim();
  if (!clean) return { ignored: false, utr: '', amount: 0 };

  const beforeBal =
    clean.split(/\b(?:avl\.?\s*bal(?:ance)?|available\s+bal(?:ance)?|clear\s+bal(?:ance)?|total\s+bal(?:ance)?|closing\s+bal(?:ance)?)\b/i)[0] ||
    clean;

  const hasCreditCue = /\b(credited|deposited|received)\b/i.test(beforeBal) || /\bUPI\/CR\b/i.test(clean);
  const hasDebitOrOtpCue = /\b(debited|withdrawn|spent|otp|one[\s-]time[\s-]password)\b/i.test(beforeBal);
  if (hasDebitOrOtpCue && !hasCreditCue) {
    return { ignored: true, reason: 'Ignored non-credit SMS (debit/OTP).', utr: '', amount: 0 };
  }
  if (!hasCreditCue) {
    return { ignored: true, reason: 'Ignored SMS without bank credit keywords.', utr: '', amount: 0 };
  }

  const amtMatch =
    beforeBal.match(/(?:INR|Rs\.?|₹)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i) ||
    beforeBal.match(/\b(?:of|by|with|for)\s+([0-9][0-9,]*\.[0-9]{2})\b/i);
  const amount = amtMatch ? Number(amtMatch[1].replace(/,/g, '')) : 0;

  const refPatterns = [
    /(?:UTR|UPI\s*Ref(?:\s*No\.?)?|Ref(?:\s*No\.?|\s*no)?|Reference\s*(?:No\.?|ID)?|Txn\s*(?:ID|Ref)|IMPS\s*Ref(?:\s*No\.?)?)\s*[:#-]?\s*([A-Z0-9]{10,22})/i,
    /\bUPI[:\/](?:CR\/|DR\/|P2[AM]\/)?([0-9]{12})\b/i,
    /\b([0-9]{12})\b/
  ];

  let utr = '';
  for (const pat of refPatterns) {
    const m = clean.match(pat);
    if (m && m[1]) {
      utr = m[1].trim().toUpperCase();
      break;
    }
  }
  return { ignored: false, utr, amount: Number.isFinite(amount) ? amount : 0 };
}

function generateQrDataUrl(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const svgTag = qr.createSvgTag({ cellSize: 6, margin: 4 });
  const encoded = btoa(unescape(encodeURIComponent(svgTag)));
  return `data:image/svg+xml;base64,${encoded}`;
}

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32Bytes(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(typeStr, data) {
  const chunk = new Uint8Array(12 + data.length);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) chunk[4 + i] = typeStr.charCodeAt(i);
  chunk.set(data, 8);
  dv.setUint32(8 + data.length, crc32Bytes(chunk.subarray(4, 8 + data.length)), false);
  return chunk;
}

function generateQrPngBytes(text, scale = 6, margin = 3) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const size = (count + margin * 2) * scale;
  const rowStride = size + 1;
  const raw = new Uint8Array(rowStride * size);
  raw.fill(255);
  for (let y = 0; y < size; y++) raw[y * rowStride] = 0;

  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (!qr.isDark(r, c)) continue;
      const y0 = (r + margin) * scale;
      const x0 = (c + margin) * scale;
      for (let dy = 0; dy < scale; dy++) {
        const base = (y0 + dy) * rowStride + 1 + x0;
        raw.fill(10, base, base + scale);
      }
    }
  }

  // Zlib stream with uncompressed DEFLATE stored blocks (<= 65535 bytes per block)
  const blocks = [];
  blocks.push(new Uint8Array([0x78, 0x01]));
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < raw.length; i++) {
    s1 = (s1 + raw[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  for (let off = 0; off < raw.length; off += 65535) {
    const slice = raw.subarray(off, Math.min(raw.length, off + 65535));
    const isFinal = off + slice.length >= raw.length ? 1 : 0;
    const hdr = new Uint8Array(5);
    const dv = new DataView(hdr.buffer);
    hdr[0] = isFinal;
    dv.setUint16(1, slice.length, true);
    dv.setUint16(3, (~slice.length) & 0xffff, true);
    blocks.push(hdr, slice);
  }
  const adler = new Uint8Array(4);
  new DataView(adler.buffer).setUint32(0, ((s2 << 16) | s1) >>> 0, false);
  blocks.push(adler);

  let zlibLen = 0;
  for (const b of blocks) zlibLen += b.length;
  const idatData = new Uint8Array(zlibLen);
  let pos = 0;
  for (const b of blocks) {
    idatData.set(b, pos);
    pos += b.length;
  }

  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, size, false);
  idv.setUint32(4, size, false);
  ihdr[8] = 8; // 8-bit grayscale
  ihdr[9] = 0;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const c1 = pngChunk('IHDR', ihdr);
  const c2 = pngChunk('IDAT', idatData);
  const c3 = pngChunk('IEND', new Uint8Array(0));

  const out = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  let o = 0;
  for (const part of [sig, c1, c2, c3]) {
    out.set(part, o);
    o += part.length;
  }
  return out;
}

function escapeHtmlEmail(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildCorporateTicketEmailPayload(ticket, booking, eventCfg = {}, baseOrigin = 'https://tedxcsacademy.com') {
  const ev = { ...DEFAULT_CONFIG.event, ...eventCfg };
  const tid = ticket.ticket_id;
  const fullName = ticket.full_name || booking?.primary_name || 'Guest';
  const toEmail = (ticket.email || booking?.primary_email || '').trim().toLowerCase();
  const tierName = ticket.tier_name || booking?.tier_name || 'TEDx Pass';
  const seatZone = ticket.seat_zone || 'CS Hall Main Arena';
  const bookingRef = ticket.booking_ref || booking?.booking_ref || '';
  const qrPayload = `TEDXCSA|${tid}|${ticket.signature}`;
  const qrPngUrl = `${baseOrigin}/api/qr.png?text=${encodeURIComponent(qrPayload)}`;
  const downloadUrl = `${baseOrigin}/ticket?id=${encodeURIComponent(tid)}&download=1`;
  const viewUrl = `${baseOrigin}/ticket?id=${encodeURIComponent(tid)}`;
  const mapsUrl = ev.venueMapUrl || 'https://share.google/V2NxaaXZuupWZ4OjQ';
  const phone = ev.contactPhone || '+91 96119 82418';
  const contactEmail = ev.contactEmail || 'tedxcsacademy@gmail.com';
  const themeTitle = ev.themeTitle || 'What If?';
  const dateDisplay = ev.dateDisplay || 'Friday, December 18, 2026';
  const timeDisplay = ev.timeDisplay || '08:30 AM – 01:30 PM IST';
  const gatesOpen = ev.gatesOpen || '08:15 AM IST';
  const venueName = ev.venueName || 'CS Hall, CS Academy Coimbatore';
  const venueAddr = ev.venueAddress || 'Kovaipudur, Coimbatore, Tamil Nadu 641042';
  const instLine = [ticket.category, ticket.institution].filter(Boolean).join(' • ');

  const subject = `Official E-Ticket Confirmed — TEDx CS Academy Coimbatore Youth (${themeTitle}) | ${tid}`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background-color:#F3F4F6;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;color:#111827;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F3F4F6;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background-color:#FFFFFF;border:1px solid #E5E7EB;border-radius:10px;overflow:hidden;">
          <!-- Corporate Masthead -->
          <tr>
            <td style="background-color:#0D0D11;padding:24px 32px;border-bottom:4px solid #EB0028;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td align="left" valign="middle">
                    <div style="font-size:26px;font-weight:900;letter-spacing:-0.03em;line-height:1;">
                      <span style="color:#EB0028;">TED</span><span style="color:#EB0028;font-size:19px;vertical-align:super;">x</span>
                      <span style="color:#FFFFFF;font-size:15px;font-weight:700;margin-left:6px;letter-spacing:0;">CS Academy</span>
                    </div>
                    <div style="color:#9CA3AF;font-size:11px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;margin-top:4px;">
                      Coimbatore Youth &bull; Official Organising Team
                    </div>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;padding:6px 12px;border-radius:4px;background-color:rgba(235,0,40,0.16);border:1px solid #EB0028;color:#FF6B84;font-size:11px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;">
                      Payment Verified
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Formal Letter Body -->
          <tr>
            <td style="padding:30px 32px 18px;">
              <p style="margin:0 0 14px;font-size:16px;font-weight:700;color:#111827;">Dear ${escapeHtmlEmail(fullName)},</p>
              <p style="margin:0 0 14px;font-size:14px;line-height:1.65;color:#374151;">
                Thank you for registering for <strong>TEDx CS Academy Coimbatore Youth &mdash; &ldquo;${escapeHtmlEmail(themeTitle)}&rdquo;</strong>.
                We are delighted to confirm that your payment has been <strong>verified</strong> by the <strong>TEDx CS Academy Organising Team</strong>.
              </p>
              <p style="margin:0 0 20px;font-size:14px;line-height:1.65;color:#374151;">
                Your official delegate E-Ticket is enclosed below. Please present the QR code (on your phone or printed) at the CS Hall registration desk on event day.
              </p>

              <!-- Corporate Pass Card -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #D1D5DB;border-top:4px solid #EB0028;border-radius:8px;overflow:hidden;background-color:#FAFAFC;">
                <tr>
                  <td style="padding:20px 22px;border-bottom:1px dashed #D1D5DB;">
                    <div style="font-size:10px;font-weight:800;letter-spacing:0.1em;color:#6B7280;text-transform:uppercase;">OFFICIAL DELEGATE PASS &bull; ${escapeHtmlEmail(tierName)}</div>
                    <div style="font-size:21px;font-weight:900;color:#111827;margin-top:4px;">${escapeHtmlEmail(fullName)}</div>
                    ${instLine ? `<div style="font-size:12px;font-weight:600;color:#B91C1C;margin-top:3px;">${escapeHtmlEmail(instLine)}</div>` : ''}

                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:16px;">
                      <tr>
                        <td width="50%" valign="top" style="padding:6px 8px 6px 0;">
                          <div style="font-size:10px;font-weight:700;color:#6B7280;text-transform:uppercase;letter-spacing:0.06em;">Ticket ID</div>
                          <div style="font-family:Consolas,'Courier New',monospace;font-size:13px;font-weight:800;color:#111827;margin-top:2px;">${escapeHtmlEmail(tid)}</div>
                        </td>
                        <td width="50%" valign="top" style="padding:6px 0 6px 8px;">
                          <div style="font-size:10px;font-weight:700;color:#6B7280;text-transform:uppercase;letter-spacing:0.06em;">Booking Reference</div>
                          <div style="font-family:Consolas,'Courier New',monospace;font-size:13px;font-weight:700;color:#111827;margin-top:2px;">${escapeHtmlEmail(bookingRef)}</div>
                        </td>
                      </tr>
                      <tr>
                        <td width="50%" valign="top" style="padding:8px 8px 0 0;">
                          <div style="font-size:10px;font-weight:700;color:#6B7280;text-transform:uppercase;letter-spacing:0.06em;">Event Date &amp; Time</div>
                          <div style="font-size:13px;font-weight:700;color:#111827;margin-top:2px;">${escapeHtmlEmail(dateDisplay)}</div>
                          <div style="font-size:12px;color:#4B5563;margin-top:2px;">${escapeHtmlEmail(timeDisplay)} (Gates ${escapeHtmlEmail(gatesOpen)})</div>
                        </td>
                        <td width="50%" valign="top" style="padding:8px 0 0 8px;">
                          <div style="font-size:10px;font-weight:700;color:#6B7280;text-transform:uppercase;letter-spacing:0.06em;">Venue &amp; Zone</div>
                          <div style="font-size:13px;font-weight:700;color:#111827;margin-top:2px;">${escapeHtmlEmail(venueName)}</div>
                          <div style="font-size:12px;color:#4B5563;margin-top:2px;">${escapeHtmlEmail(seatZone)} &bull; <a href="${escapeHtmlEmail(mapsUrl)}" style="color:#EB0028;font-weight:700;text-decoration:none;">Directions &rarr;</a></div>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <!-- Gate Verification QR Stub -->
                <tr>
                  <td style="padding:18px 22px;background-color:#FFFFFF;">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                      <tr>
                        <td valign="middle" style="padding-right:16px;">
                          <div style="font-size:10px;font-weight:800;letter-spacing:0.08em;color:#6B7280;text-transform:uppercase;">Gate Entry Verification</div>
                          <div style="font-family:Consolas,'Courier New',monospace;font-size:14px;font-weight:900;color:#111827;margin-top:4px;">${escapeHtmlEmail(tid)}</div>
                          <div style="font-family:Consolas,'Courier New',monospace;font-size:11px;color:#6B7280;margin-top:2px;">SIG: ${escapeHtmlEmail(ticket.signature)}</div>
                          <div style="font-size:12px;color:#4B5563;margin-top:8px;line-height:1.45;">
                            Full-day talks, live performances, refreshments &amp; lunch included.
                          </div>
                        </td>
                        <td width="128" align="right" valign="middle">
                          <img src="cid:ticketqr" width="120" height="120" alt="TEDx Gate QR Code" style="display:block;border:1px solid #E5E7EB;border-radius:6px;padding:4px;background:#FFFFFF;" />
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <!-- CTA Buttons -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:22px;">
                <tr>
                  <td align="center">
                    <a href="${escapeHtmlEmail(downloadUrl)}" style="display:inline-block;background-color:#EB0028;color:#FFFFFF;font-size:14px;font-weight:800;text-decoration:none;padding:13px 26px;border-radius:6px;letter-spacing:0.01em;">
                      Download Official E-Ticket (PNG) &rarr;
                    </a>
                    <div style="margin-top:10px;font-size:12px;color:#6B7280;">
                      Or view online anytime at <a href="${escapeHtmlEmail(viewUrl)}" style="color:#EB0028;font-weight:600;text-decoration:none;">${escapeHtmlEmail(viewUrl)}</a>
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Corporate Sign-off & Footer -->
          <tr>
            <td style="padding:18px 32px 26px;border-top:1px solid #E5E7EB;background-color:#F9FAFB;">
              <p style="margin:0 0 6px;font-size:13px;color:#374151;">Warm regards,</p>
              <p style="margin:0 0 12px;font-size:14px;font-weight:800;color:#111827;">TEDx CS Academy Organising Team</p>
              <p style="margin:0 0 6px;font-size:12px;color:#4B5563;">
                ${escapeHtmlEmail(venueName)}, ${escapeHtmlEmail(venueAddr)}<br />
                Email: <a href="mailto:${escapeHtmlEmail(contactEmail)}" style="color:#111827;text-decoration:none;font-weight:600;">${escapeHtmlEmail(contactEmail)}</a> &bull;
                Phone: <span style="color:#111827;font-weight:600;">${escapeHtmlEmail(phone)}</span>
              </p>
              <p style="margin:10px 0 0;font-size:11px;color:#9CA3AF;">
                ${escapeHtmlEmail(ev.disclaimer || 'This independent TEDxYouth event is operated under license from TED.')}<br />
                &copy; 2026 TEDx CS Academy. All rights reserved.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textBody = [
    `Dear ${fullName},`,
    '',
    `Thank you for registering for TEDx CS Academy Coimbatore Youth — "${themeTitle}".`,
    'Your payment has been verified by the TEDx CS Academy Organising Team!',
    '',
    `Ticket ID: ${tid}`,
    `Booking Ref: ${bookingRef}`,
    `Pass Tier: ${tierName} (${seatZone})`,
    `Event Date: ${dateDisplay} • ${timeDisplay} (Gates open ${gatesOpen})`,
    `Venue: ${venueName}, ${venueAddr}`,
    `Google Maps: ${mapsUrl}`,
    '',
    `Download your Official E-Ticket (PNG): ${downloadUrl}`,
    '',
    'Warm regards,',
    'TEDx CS Academy Organising Team',
    `${contactEmail} | ${phone}`,
    '© 2026 TEDx CS Academy. All rights reserved.'
  ].join('\n');

  return {
    ticketRowId: ticket.id,
    ticketId: tid,
    to: toEmail,
    attendeeName: fullName,
    subject,
    html,
    textBody,
    qrPngUrl,
    qrPayload
  };
}

async function fetchPendingVerifiedEmailPayloads(env, sbUrl, sbSecret, { bookingId = null, ticketId = null, includeAlreadySent = false } = {}) {
  const sbHeaders = {
    apikey: sbSecret,
    Authorization: `Bearer ${sbSecret}`,
    'Content-Type': 'application/json'
  };
  let query = `${sbUrl}/rest/v1/tickets?select=*,bookings(*)&status=eq.VERIFIED&order=id.asc&limit=50`;
  if (bookingId) query += `&booking_id=eq.${encodeURIComponent(bookingId)}`;
  if (ticketId) query += `&ticket_id=eq.${encodeURIComponent(ticketId)}`;
  if (!includeAlreadySent) query += '&email_sent_at=is.null';

  const [tkRes, stRes] = await Promise.all([
    fetch(query, { headers: sbHeaders }),
    fetch(`${sbUrl}/rest/v1/settings?key=eq.event&limit=1`, { headers: sbHeaders })
  ]);
  const tickets = await tkRes.json();
  const stRows = await stRes.json();
  const eventCfg = Array.isArray(stRows) && stRows[0]?.value ? stRows[0].value : {};
  const origin = env.SITE_URL || 'https://tedxcsacademy.com';

  if (!Array.isArray(tickets)) return [];
  return tickets
    .map((t) => {
      const bk = Array.isArray(t.bookings) ? t.bookings[0] : t.bookings || {};
      return buildCorporateTicketEmailPayload(t, bk, eventCfg, origin);
    })
    .filter((p) => p.to && p.to.includes('@'));
}

async function markTicketsEmailSent(sbUrl, sbSecret, payloads, actor = 'gmail-auto-mailer') {
  if (!Array.isArray(payloads) || payloads.length === 0) return 0;
  const sbHeaders = {
    apikey: sbSecret,
    Authorization: `Bearer ${sbSecret}`,
    'Content-Type': 'application/json'
  };
  const now = new Date().toISOString();
  const marked = [];
  for (const p of payloads) {
    const rowId = Number(p?.ticketRowId);
    if (!Number.isInteger(rowId) || rowId <= 0) continue;
    try {
      const patchRes = await fetch(`${sbUrl}/rest/v1/tickets?id=eq.${rowId}`, {
        method: 'PATCH',
        headers: sbHeaders,
        body: JSON.stringify({ email_sent_at: now, email_sent_to: p.to || null })
      });
      if (patchRes.ok) {
        marked.push(p);
      }
    } catch {
      // Leave unmarked so the next scheduled sweep retries this ticket
    }
  }
  if (marked.length > 0) {
    await fetch(`${sbUrl}/rest/v1/audit_logs`, {
      method: 'POST',
      headers: sbHeaders,
      body: JSON.stringify({
        action: 'TICKET_EMAIL_SENT',
        actor,
        target_id: marked.map((x) => x.ticketId || x.ticketRowId).join(', ').slice(0, 120),
        details: { count: marked.length, recipients: marked.map((x) => x.to) }
      })
    }).catch(() => {});
  }
  return marked.length;
}

async function dispatchVerifiedTicketEmails(env, sbUrl, sbSecret, opts = {}) {
  const payloads = await fetchPendingVerifiedEmailPayloads(env, sbUrl, sbSecret, opts);
  if (payloads.length === 0) {
    return { ok: true, sent: 0, queued: 0, message: 'No unsent verified tickets found.' };
  }
  const gmailWebhookUrl = env.GMAIL_WEBHOOK_URL || '';
  if (!gmailWebhookUrl) {
    return {
      ok: true,
      sent: 0,
      queued: payloads.length,
      message: 'Queued for tedxcsacademy@gmail.com Gmail Apps Script sender.'
    };
  }
  try {
    const res = await fetch(gmailWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secret: env.BANK_WEBHOOK_SECRET || '',
        forceResend: Boolean(opts.includeAlreadySent),
        emails: payloads
      })
    });
    const out = await res.json().catch(() => ({}));
    const sentRowIds = Array.isArray(out.sentRowIds)
      ? new Set(out.sentRowIds.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))
      : null;
    const confirmedPayloads = sentRowIds
      ? payloads.filter((p) => sentRowIds.has(Number(p.ticketRowId)))
      : out.ok !== false && res.ok
      ? payloads
      : [];

    if (confirmedPayloads.length > 0) {
      await markTicketsEmailSent(sbUrl, sbSecret, confirmedPayloads, 'gmail-webhook');
    }

    const failedCount = Math.max(0, Number(out.failedCount || 0));
    if ((!res.ok || out.ok === false) && confirmedPayloads.length === 0) {
      return { ok: false, sent: 0, queued: payloads.length, error: out.error || `Gmail webhook HTTP ${res.status}` };
    }

    const remaining = Math.max(0, payloads.length - confirmedPayloads.length);
    return {
      ok: failedCount === 0 && res.ok && out.ok !== false,
      sent: confirmedPayloads.length,
      queued: remaining,
      ...(failedCount > 0 ? { error: `${failedCount} E-Ticket email(s) failed and remain queued.` } : {}),
      message:
        remaining > 0
          ? `Sent ${confirmedPayloads.length} E-Ticket email(s); ${remaining} remain queued.`
          : `Sent ${confirmedPayloads.length} E-Ticket email(s) from tedxcsacademy@gmail.com.`
    };
  } catch (err) {
    return { ok: false, sent: 0, queued: payloads.length, error: err.message };
  }
}

async function verifyAdminJwt(request, sbUrl, sbKey) {
  const auth = request.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ') || !sbKey) return null;
  try {
    const res = await fetch(`${sbUrl}/auth/v1/user`, {
      headers: { apikey: sbKey, Authorization: auth }
    });
    if (!res.ok) return null;
    const u = await res.json();
    if (String(u?.email || '').trim().toLowerCase() !== 'tedxcsacademy@gmail.com') return null;
    return u;
  } catch {
    return null;
  }
}

async function getSetting(db, key, fallback = null) {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return fallback;
  }
}

async function setSetting(db, key, value) {
  await db
    .prepare(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = datetime('now')`
    )
    .bind(key, JSON.stringify(value))
    .run();
}

let schemaReady = false;

async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_ref TEXT UNIQUE NOT NULL,
      primary_name TEXT NOT NULL,
      primary_email TEXT NOT NULL,
      primary_phone TEXT NOT NULL,
      tier_id TEXT NOT NULL,
      tier_name TEXT NOT NULL,
      unit_price INTEGER NOT NULL,
      quantity INTEGER NOT NULL,
      total_amount INTEGER NOT NULL,
      payment_method TEXT NOT NULL,
      utr_number TEXT NOT NULL,
      payment_date TEXT,
      payment_note TEXT,
      screenshot_path TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION',
      rejection_reason TEXT,
      verified_by TEXT,
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id TEXT UNIQUE NOT NULL,
      booking_id INTEGER NOT NULL,
      booking_ref TEXT NOT NULL,
      barcode_payload TEXT NOT NULL,
      signature TEXT NOT NULL,
      tier_id TEXT NOT NULL,
      tier_name TEXT NOT NULL,
      seat_zone TEXT NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      dob TEXT NOT NULL,
      age INTEGER NOT NULL,
      gender TEXT,
      category TEXT NOT NULL,
      institution TEXT,
      campus TEXT,
      grade_or_role TEXT,
      roll_or_id TEXT,
      city TEXT,
      dietary TEXT NOT NULL DEFAULT 'Veg',
      tshirt_size TEXT,
      emergency_name TEXT NOT NULL,
      emergency_phone TEXT NOT NULL,
      referral_source TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION',
      checked_in INTEGER NOT NULL DEFAULT 0,
      checked_in_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      actor TEXT NOT NULL,
      target_id TEXT,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY,
      mime_type TEXT NOT NULL,
      data_base64 TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status)'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_bookings_utr ON bookings(utr_number)'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_tickets_booking ON tickets(booking_id)'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_tickets_email ON tickets(email)'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_tickets_phone ON tickets(phone)'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status)')
  ]);
  schemaReady = true;
}

async function ensureDefaults(env) {
  const db = env.DB;
  await ensureSchema(db);
  if (!(await getSetting(db, 'event'))) await setSetting(db, 'event', DEFAULT_CONFIG.event);
  if (!(await getSetting(db, 'bank'))) await setSetting(db, 'bank', DEFAULT_CONFIG.bank);
  if (!(await getSetting(db, 'tiers'))) await setSetting(db, 'tiers', DEFAULT_CONFIG.tiers);

  const defaultPass = env.ADMIN_PASSCODE || 'tedxcsa2026';
  if (!(await getSetting(db, 'admin_passcode_hash'))) {
    await setSetting(db, 'admin_passcode_hash', await sha256Hex(defaultPass));
  }
  if (!(await getSetting(db, 'hmac_secret'))) {
    const rnd = Array.from(crypto.getRandomValues(new Uint8Array(32)))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    await setSetting(db, 'hmac_secret', rnd);
  }
}

async function signTicketId(db, ticketId) {
  const secret = (await getSetting(db, 'hmac_secret')) || 'tedx-cs-academy-secret';
  const hex = await hmacHex(secret, ticketId);
  return hex.slice(0, 12).toUpperCase();
}

async function createAdminToken(db) {
  const secret = (await getSetting(db, 'hmac_secret')) || 'tedx-cs-academy-secret';
  const payload = toBase64Url(JSON.stringify({ role: 'admin', exp: Date.now() + 24 * 60 * 60 * 1000 }));
  const sig = await hmacHex(secret, payload);
  return `${payload}.${sig}`;
}

async function verifyAdminToken(db, request, url) {
  const authHeader = request.headers.get('Authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const queryToken = url.searchParams.get('token') || '';
  const token = bearer || queryToken;
  if (!token || !token.includes('.')) return false;

  const [payload, sig] = token.split('.');
  const secret = (await getSetting(db, 'hmac_secret')) || 'tedx-cs-academy-secret';
  const expected = await hmacHex(secret, payload);
  if (sig !== expected) return false;
  try {
    const parsed = JSON.parse(fromBase64Url(payload));
    return parsed.role === 'admin' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

async function logAudit(db, action, actor, targetId, details) {
  await db
    .prepare('INSERT INTO audit_logs (action, actor, target_id, details) VALUES (?, ?, ?, ?)')
    .bind(action, actor, targetId || null, details ? JSON.stringify(details) : null)
    .run();
}

async function getTierCounts(db) {
  const { results } = await db
    .prepare(
      `SELECT tier_id, COUNT(*) AS count
       FROM tickets
       WHERE status IN ('PENDING_VERIFICATION', 'VERIFIED')
         AND COALESCE(tier_id, '') NOT IN ('lunch-coupon', 'snack-coupon', 'hostel-pass')
         AND UPPER(COALESCE(ticket_id, '')) NOT LIKE 'TEDXLUNCH%'
         AND UPPER(COALESCE(ticket_id, '')) NOT LIKE 'TEDXSNACK%'
         AND UPPER(COALESCE(booking_ref, '')) NOT LIKE 'TEDX-LN-%'
         AND UPPER(COALESCE(booking_ref, '')) NOT LIKE 'TEDX-SN-%'
         AND UPPER(COALESCE(booking_ref, '')) NOT LIKE 'TEDX-HS-%'
       GROUP BY tier_id`
    )
    .all();
  const map = {};
  for (const r of results || []) map[r.tier_id] = Number(r.count || 0);
  return map;
}

async function resolveSupabaseUserIdMap(sbUrl, sbSecret) {
  const map = new Map();
  let fallbackId = null;
  try {
    const res = await fetch(`${sbUrl}/auth/v1/admin/users?page=1&per_page=200`, {
      headers: { apikey: sbSecret, Authorization: `Bearer ${sbSecret}` }
    });
    if (res.ok) {
      const out = await res.json();
      const users = Array.isArray(out?.users) ? out.users : [];
      for (const u of users) {
        const em = String(u?.email || '').trim().toLowerCase();
        if (em && u?.id) {
          map.set(em, u.id);
          if (em === 'tedxcsacademy@gmail.com') fallbackId = u.id;
        }
      }
      if (!fallbackId && users[0]?.id) fallbackId = users[0].id;
    }
  } catch {
    // ignore lookup error
  }
  return { map, fallbackId };
}

function normalizeSceeneOrderPayload(raw) {
  const d = raw?.data || raw?.order || raw?.registration || raw || {};
  const buyer = d.buyer || d.customer || d.attendee || d.user || {};
  const orderId = sanitizeText(
    d.order_id || d.orderId || d.id || d.payment_id || d.transaction_id || d.reference_id || d.ticket_code || '',
    80
  );
  const legacyOrderId = sanitizeText(d.legacy_order_id || '', 80);
  const name = sanitizeText(
    d.name || d.full_name || d.fullName || d.buyer_name || d.customer_name || d.attendee_name || buyer.name || buyer.full_name || '',
    100
  );
  const email = sanitizeText(
    d.email || d.buyer_email || d.customer_email || d.attendee_email || buyer.email || '',
    140
  ).toLowerCase();
  const phone = sanitizeText(
    d.phone || d.mobile || d.contact || d.buyer_phone || d.customer_phone || buyer.phone || '',
    30
  );
  const qtyRaw = Number(d.quantity || d.qty || d.tickets_count || (Array.isArray(d.attendees) ? d.attendees.length : 1) || 1);
  const quantity = Math.max(1, Math.min(5, Number.isFinite(qtyRaw) ? Math.round(qtyRaw) : 1));
  const rawAmt = Number(d.amount || d.total_amount || d.total || d.price || 0);
  const totalAmount = Number.isFinite(rawAmt) && rawAmt >= 0 ? Math.round(rawAmt * 100) / 100 : 0;
  const tierName = sanitizeText(d.tier_name || d.tier || d.ticket_name || d.pass_name || 'Early Bird Pass', 80) || 'Early Bird Pass';
  const coupon = sanitizeText(d.coupon || '', 40);
  const registeredAt = sanitizeText(d.registered_at || d.created_at || '', 40);
  const attendees = Array.isArray(d.attendees) ? d.attendees : [];
  return { orderId, legacyOrderId, name, email, phone, quantity, totalAmount, tierName, coupon, registeredAt, attendees };
}

/** Match an incoming Sceene order against already-synced DB bookings to prevent duplicates across CSV/webhook formats. */
function findMatchingExistingSceeneBooking(order, existingBookings, consumedIds) {
  const keys = [];
  if (order.orderId) keys.push(`sceene-${order.orderId}`.toLowerCase());
  if (order.legacyOrderId) keys.push(`sceene-${order.legacyOrderId}`.toLowerCase());
  if (!order.orderId) {
    keys.push(`sceene-${(order.email || order.phone).replace(/[^a-zA-Z0-9]/g, '').slice(0, 18)}-${Math.round(order.totalAmount)}`.toLowerCase());
  }

  for (const b of existingBookings) {
    if (consumedIds.has(b.id)) continue;
    const utr = String(b.utr_number || '').trim().toLowerCase();
    if (utr && keys.includes(utr)) return b;
  }

  const em = String(order.email || '').trim().toLowerCase();
  const nm = String(order.name || '').trim().toLowerCase();
  const amtRounded = Math.round(order.totalAmount);
  if (em && em !== 'tedxcsacademy@gmail.com') {
    for (const b of existingBookings) {
      if (consumedIds.has(b.id)) continue;
      const bEm = String(b.primary_email || '').trim().toLowerCase();
      const bNm = String(b.primary_name || '').trim().toLowerCase();
      const bAmt = Math.round(Number(b.total_amount || 0));
      if (bEm === em && bNm === nm && bAmt === amtRounded) return b;
    }
  }
  return null;
}

/** Insert a single Sceene booking row, retrying with integer-rounded amount if legacy exact-paise index conflicts. */
async function insertSingleSceeneBookingWithPaiseFallback(sbUrl, sbHeaders, bookingPayload) {
  const attempt = async (payload) => {
    const res = await fetch(`${sbUrl}/rest/v1/bookings`, {
      method: 'POST',
      headers: sbHeaders,
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      const data = await res.json();
      return { ok: true, row: Array.isArray(data) ? data[0] : data };
    }
    return { ok: false, status: res.status, error: await res.text() };
  };

  let res = await attempt(bookingPayload);
  if (!res.ok && String(res.error || '').includes('idx_bookings_unique_verified_paise')) {
    const roundedTotal = Math.round(Number(bookingPayload.total_amount || 0));
    const roundedUnit = bookingPayload.quantity > 0 ? Math.round(roundedTotal / bookingPayload.quantity) : roundedTotal;
    res = await attempt({
      ...bookingPayload,
      total_amount: roundedTotal,
      unit_price: roundedUnit,
      payment_note: `${bookingPayload.payment_note} • Exact ₹${bookingPayload.total_amount}`
    });
  }
  return res;
}

async function importSceeneOrdersToSupabase(
  env,
  sbUrl,
  sbSecret,
  rawOrders,
  sourceTag = 'sceene-import',
  explicitFallbackUid = null,
  sendEmails = true
) {
  const sbHeaders = {
    apikey: sbSecret,
    Authorization: `Bearer ${sbSecret}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation'
  };
  const { map: userMap, fallbackId: discoveredFallback } = await resolveSupabaseUserIdMap(sbUrl, sbSecret);
  const fallbackId = discoveredFallback || explicitFallbackUid;
  if (!fallbackId) {
    throw new Error('No Supabase auth user found to link imported Sceene orders. Sign in once as admin first.');
  }

  // Pre-fetch all existing Sceene bookings in 1 subrequest instead of looping per order
  const existingRes = await fetch(
    `${sbUrl}/rest/v1/bookings?or=(payment_method.eq.SCEENE,utr_number.ilike.SCEENE-*)&select=id,booking_ref,utr_number,primary_email,primary_name,total_amount,status&limit=1000`,
    { headers: sbHeaders }
  );
  const existingBookings = existingRes.ok ? await existingRes.json() : [];
  const consumedIds = new Set();

  const results = [];
  const pendingInserts = [];
  let created = 0;
  let duplicates = 0;
  let emailsSent = 0;
  let emailsQueued = 0;
  const now = new Date().toISOString();

  for (const raw of rawOrders) {
    const order = normalizeSceeneOrderPayload(raw);
    if (!order.email && !order.phone) {
      results.push({ ok: false, error: 'Missing buyer email or phone', order });
      continue;
    }

    const matched = findMatchingExistingSceeneBooking(order, Array.isArray(existingBookings) ? existingBookings : [], consumedIds);
    if (matched) {
      consumedIds.add(matched.id);
      duplicates++;
      results.push({ ok: true, duplicate: true, bookingRef: matched.booking_ref, email: order.email, utr: matched.utr_number });
      continue;
    }

    const dedupeKey = order.orderId
      ? `SCEENE-${order.orderId}`
      : `SCEENE-${(order.email || order.phone).replace(/[^a-zA-Z0-9]/g, '').slice(0, 18)}-${Math.round(order.totalAmount)}`;
    const ownerUid = (order.email && userMap.get(order.email)) || fallbackId;
    const bookingRef = `TEDX-SC-${generateCode(6)}`;
    const unitPrice = order.quantity > 0 ? Math.round((order.totalAmount / order.quantity) * 100) / 100 : order.totalAmount;
    const lowerTier = order.tierName.toLowerCase();
    const tierId = lowerTier.includes('early') ? 'early-bird' : lowerTier.includes('standard') ? 'standard' : 'early-bird';

    const noteParts = [`Imported via ${sourceTag}`];
    if (order.orderId) noteParts.push(`Order ${order.orderId}`);
    if (order.coupon) noteParts.push(`Coupon ${order.coupon}`);

    pendingInserts.push({
      order,
      ownerUid,
      bookingRef,
      dedupeKey,
      bookingPayload: {
        user_id: ownerUid,
        user_email: order.email || 'tedxcsacademy@gmail.com',
        booking_ref: bookingRef,
        primary_name: order.name || 'Sceene Attendee',
        primary_email: order.email || 'tedxcsacademy@gmail.com',
        primary_phone: order.phone || 'Not provided',
        tier_id: tierId,
        tier_name: order.tierName,
        unit_price: unitPrice,
        quantity: order.quantity,
        total_amount: order.totalAmount,
        payment_method: 'SCEENE',
        payment_provider: 'SCEENE',
        utr_number: dedupeKey,
        payment_date: (order.registeredAt || now).slice(0, 16),
        payment_note: noteParts.join(' • '),
        screenshot_path: '',
        status: 'VERIFIED',
        verified_by: sourceTag,
        verified_at: now
      },
      tierId
    });
  }

  // Batch insert bookings in chunks of 25 (keeps subrequests well under Cloudflare limits)
  const createdBookingIds = [];
  const allTicketRows = [];
  for (let i = 0; i < pendingInserts.length; i += 25) {
    const chunk = pendingInserts.slice(i, i + 25);
    const batchPayloads = chunk.map((item) => item.bookingPayload);
    const batchRes = await fetch(`${sbUrl}/rest/v1/bookings`, {
      method: 'POST',
      headers: sbHeaders,
      body: JSON.stringify(batchPayloads)
    });

    let insertedPairs = [];
    if (batchRes.ok) {
      const rows = await batchRes.json();
      const rowMap = new Map((Array.isArray(rows) ? rows : []).map((r) => [r.booking_ref, r]));
      for (const item of chunk) {
        const bkRow = rowMap.get(item.bookingRef);
        if (bkRow) insertedPairs.push({ item, bkRow });
        else results.push({ ok: false, error: `Booking row missing after batch insert (${item.bookingRef})`, email: item.order.email });
      }
    } else {
      // Fallback row-by-row for this chunk (handles per-row exact-paise index fallback cleanly)
      for (const item of chunk) {
        const single = await insertSingleSceeneBookingWithPaiseFallback(sbUrl, sbHeaders, item.bookingPayload);
        if (single.ok && single.row) {
          insertedPairs.push({ item, bkRow: single.row });
        } else {
          results.push({ ok: false, error: single.error || 'Booking insert failed', email: item.order.email });
        }
      }
    }

    for (const { item, bkRow } of insertedPairs) {
      const { order, ownerUid, bookingRef, tierId } = item;
      createdBookingIds.push(bkRow.id);
      for (let q = 0; q < order.quantity; q++) {
        const att = order.attendees[q] || {};
        const ticketId = `TEDXCSA-26-${generateCode(6)}`;
        const attName = sanitizeText(att.name || att.full_name || order.name || `Attendee ${q + 1}`, 100) || `Attendee ${q + 1}`;
        const attEmail = sanitizeText(att.email || order.email || 'tedxcsacademy@gmail.com', 140).toLowerCase() || 'tedxcsacademy@gmail.com';
        const attPhone = sanitizeText(att.phone || att.mobile || order.phone || 'Not provided', 30) || 'Not provided';
        allTicketRows.push({
          user_id: ownerUid,
          ticket_id: ticketId,
          booking_id: bkRow.id,
          booking_ref: bookingRef,
          barcode_payload: ticketId.replace(/-/g, ''),
          signature: generateCode(12),
          tier_id: tierId,
          tier_name: order.tierName,
          seat_zone: 'CS Hall Main Arena',
          full_name: attName,
          email: attEmail,
          phone: attPhone,
          dob: sanitizeText(att.dob || '2008-01-01', 20) || '2008-01-01',
          age: Math.max(5, Math.min(100, Number(att.age) || 18)),
          gender: sanitizeText(att.gender || '', 30) || null,
          category: sanitizeText(att.category || 'General Guest / Professional', 60) || 'General Guest / Professional',
          institution: sanitizeText(att.institution || 'Sceene Registration', 100) || 'Sceene Registration',
          campus: sanitizeText(att.campus || '', 60) || null,
          grade_or_role: sanitizeText(att.grade || att.role || '', 60) || null,
          roll_or_id: sanitizeText(att.roll || '', 60) || null,
          city: sanitizeText(att.city || 'Coimbatore', 60) || 'Coimbatore',
          dietary: sanitizeText(att.dietary || 'Veg', 30) || 'Veg',
          tshirt_size: sanitizeText(att.tshirt_size || '', 20) || null,
          emergency_name: attName,
          emergency_phone: attPhone,
          referral_source: 'Sceene',
          status: 'VERIFIED',
          checked_in: false
        });
      }
      created++;
      results.push({ ok: true, duplicate: false, bookingRef, email: order.email, quantity: order.quantity });
    }
  }

  for (let i = 0; i < allTicketRows.length; i += 40) {
    const tChunk = allTicketRows.slice(i, i + 40);
    const tkRes = await fetch(`${sbUrl}/rest/v1/tickets`, {
      method: 'POST',
      headers: sbHeaders,
      body: JSON.stringify(tChunk)
    });
    if (!tkRes.ok) {
      const tkErr = await tkRes.text();
      results.push({ ok: false, error: `Ticket batch insert warning: ${tkErr}` });
    }
  }

  if (created > 0) {
    await fetch(`${sbUrl}/rest/v1/audit_logs`, {
      method: 'POST',
      headers: sbHeaders,
      body: JSON.stringify({
        action: 'SCEENE_ORDER_ISSUED',
        actor: sourceTag,
        target_id: `${created} order(s)`,
        details: { created, duplicates, sourceTag }
      })
    }).catch(() => {});
  }

  if (sendEmails && createdBookingIds.length > 0) {
    for (const bId of createdBookingIds) {
      const emailDispatch = await dispatchVerifiedTicketEmails(env, sbUrl, sbSecret, { bookingId: bId });
      emailsSent += Number(emailDispatch?.sent || 0);
      emailsQueued += Number(emailDispatch?.queued || 0);
    }
  }

  return { ok: true, created, duplicates, emailsSent, emailsQueued, results };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const method = request.method.toUpperCase();

    // Let Cloudflare Static Assets handle non-API, non-media requests
    if (!pathname.startsWith('/api/') && !pathname.startsWith('/media/')) {
      return env.ASSETS.fetch(request);
    }

    try {
      // Serve uploaded images from D1 media table
      if (method === 'GET' && pathname.startsWith('/media/')) {
        await ensureDefaults(env);
        const id = decodeURIComponent(pathname.slice('/media/'.length));
        const row = await env.DB.prepare('SELECT mime_type, data_base64 FROM media WHERE id = ?').bind(id).first();
        if (!row) return new Response('Not found', { status: 404 });
        const bytes = base64ToBytes(row.data_base64);
        return new Response(bytes, {
          status: 200,
          headers: {
            'Content-Type': row.mime_type,
            'Cache-Control': 'public, max-age=31536000'
          }
        });
      }

      if (method === 'GET' && pathname === '/api/health') {
        return json({ ok: true, service: 'tedx-cs-academy-tickets-cf', time: new Date().toISOString() });
      }

      if (method === 'GET' && pathname === '/api/qr') {
        const text = sanitizeText(url.searchParams.get('text'), 300);
        if (!text) return json({ error: 'Missing text parameter.' }, 400);
        return json({ dataUrl: generateQrDataUrl(text) });
      }

      if (method === 'GET' && pathname === '/api/qr.png') {
        const text = sanitizeText(url.searchParams.get('text'), 300);
        if (!text) return json({ error: 'Missing text parameter.' }, 400);
        return new Response(generateQrPngBytes(text, 6, 3), {
          status: 200,
          headers: {
            'Content-Type': 'image/png',
            'Cache-Control': 'public, max-age=86400'
          }
        });
      }

      // Sample Corporate House E-Ticket email preview payload (no PII / non-sensitive sample)
      if (method === 'GET' && pathname === '/api/sample-ticket-email') {
        const origin = url.origin || 'https://tedxcsacademy.com';
        const sample = buildCorporateTicketEmailPayload(
          {
            id: 0,
            ticket_id: 'TEDXCSA-26-SAMPLE',
            booking_ref: 'TEDX-BK-SAMPLE1',
            signature: '9F4K2M8P7Q2A',
            full_name: 'Ananya Krishnan (Sample Pass)',
            category: 'CS Academy Student',
            institution: 'CS Academy',
            tier_name: 'Early Bird Pass',
            seat_zone: 'CS Hall Main Arena',
            email: 'tedxcsacademy@gmail.com'
          },
          { booking_ref: 'TEDX-BK-SAMPLE1' },
          DEFAULT_CONFIG.event,
          origin
        );
        return json({ ok: true, email: sample });
      }

      // Fetch verified tickets awaiting confirmation email (for Apps Script running as tedxcsacademy@gmail.com)
      if (method === 'GET' && pathname === '/api/tickets/pending-emails') {
        const expectedSecret = env.BANK_WEBHOOK_SECRET || '';
        const providedSecret =
          request.headers.get('x-webhook-secret') ||
          request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
          '';
        if (!expectedSecret || providedSecret !== expectedSecret) {
          return json({ error: 'Unauthorized webhook secret.' }, 401);
        }
        const sbUrl = env.SUPABASE_URL || 'https://zsidmjgtxsfxbfaciizf.supabase.co';
        const sbSecret = env.SUPABASE_SECRET_KEY || '';
        if (!sbSecret) return json({ error: 'Configure SUPABASE_SECRET_KEY in Worker secrets.' }, 500);

        const emails = await fetchPendingVerifiedEmailPayloads(env, sbUrl, sbSecret, { includeAlreadySent: false });
        return json({ ok: true, emails });
      }

      // Mark verified ticket emails as sent by Apps Script
      if (method === 'POST' && pathname === '/api/tickets/mark-email-sent') {
        const expectedSecret = env.BANK_WEBHOOK_SECRET || '';
        const providedSecret =
          request.headers.get('x-webhook-secret') ||
          request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
          '';
        if (!expectedSecret || providedSecret !== expectedSecret) {
          return json({ error: 'Unauthorized webhook secret.' }, 401);
        }
        const sbUrl = env.SUPABASE_URL || 'https://zsidmjgtxsfxbfaciizf.supabase.co';
        const sbSecret = env.SUPABASE_SECRET_KEY || '';
        if (!sbSecret) return json({ error: 'Configure SUPABASE_SECRET_KEY in Worker secrets.' }, 500);

        const body = await request.json().catch(() => ({}));
        const items = Array.isArray(body.items) ? body.items : [];
        const marked = await markTicketsEmailSent(sbUrl, sbSecret, items, 'gmail-apps-script');
        return json({ ok: true, marked });
      }

      // Check verified payment status for currently signed-in user (matches uploaded Sceene CSV / webhook OR direct booking)
      if (method === 'GET' && pathname === '/api/me/verified-status') {
        const auth = request.headers.get('authorization') || '';
        const sbUrl = env.SUPABASE_URL || 'https://zsidmjgtxsfxbfaciizf.supabase.co';
        const sbSecret = env.SUPABASE_SECRET_KEY || '';
        const apiKeyForUser = sbSecret || 'sb_publishable_VxekKTkN2jgFJkRIQsuBMQ_pd4OhOn7';
        if (!auth.startsWith('Bearer ')) {
          return json({ error: 'Authentication required.' }, 401);
        }
        const userRes = await fetch(`${sbUrl}/auth/v1/user`, {
          headers: { apikey: apiKeyForUser, Authorization: auth }
        });
        if (!userRes.ok) {
          return json({ error: 'Invalid session.' }, 401);
        }
        const user = await userRes.json();
        const userEmail = String(user?.email || '').trim().toLowerCase();
        if (!sbSecret) {
          return json({ ok: false, error: 'SUPABASE_SECRET_KEY not set' }, 500);
        }
        const orParts = [`user_id.eq.${user.id}`];
        if (userEmail) orParts.push(`email.ilike.${encodeURIComponent(userEmail)}`);
        const tRes = await fetch(
          `${sbUrl}/rest/v1/tickets?or=(${orParts.join(',')})&status=eq.VERIFIED&select=id,ticket_id,full_name,tier_name,booking_ref,email,referral_source`,
          { headers: { apikey: sbSecret, Authorization: `Bearer ${sbSecret}` } }
        );
        const list = tRes.ok ? await tRes.json() : [];
        const rows = (Array.isArray(list) ? list : []).filter((t) => {
          const tEmail = String(t?.email || '').trim().toLowerCase();
          if (userEmail && tEmail && tEmail === userEmail) return true;
          const ref = String(t?.booking_ref || '').toUpperCase();
          const tid = String(t?.ticket_id || '').toUpperCase();
          const rs = String(t?.referral_source || '').toLowerCase();
          return !(
            ref.startsWith('TEDX-SC-') ||
            ref.startsWith('SC-') ||
            ref.startsWith('TEDX-HS-') ||
            ref.startsWith('TEDX-LN-') ||
            ref.startsWith('TEDX-SN-') ||
            tid.startsWith('TEDXLUNCH') ||
            tid.startsWith('TEDXSNACK') ||
            rs.includes('sceene') ||
            rs.includes('hostel') ||
            rs.includes('lunch') ||
            rs.includes('snack')
          );
        });
        return json({ ok: true, verifiedCount: rows.length, tickets: rows });
      }

      // Admin-triggered E-Ticket Email Dispatch (from Admin Dashboard after Verify or Resend Email)
      if (method === 'POST' && pathname === '/api/send-ticket-email') {
        const sbUrl = env.SUPABASE_URL || 'https://zsidmjgtxsfxbfaciizf.supabase.co';
        const sbSecret = env.SUPABASE_SECRET_KEY || '';
        const expectedSecret = env.BANK_WEBHOOK_SECRET || '';
        const providedSecret = request.headers.get('x-webhook-secret') || '';

        const hasSecretAuth = Boolean(expectedSecret && providedSecret === expectedSecret);
        const adminUser = hasSecretAuth
          ? { email: 'tedxcsacademy@gmail.com' }
          : await verifyAdminJwt(request, sbUrl, sbSecret || 'sb_publishable_VxekKTkN2jgFJkRIQsuBMQ_pd4OhOn7');
        if (!adminUser) {
          return json({ error: 'Admin authentication required.' }, 401);
        }
        if (!sbSecret) {
          return json({ error: 'Configure SUPABASE_SECRET_KEY in Worker secrets to dispatch emails.' }, 500);
        }

        const body = await request.json().catch(() => ({}));
        const result = await dispatchVerifiedTicketEmails(env, sbUrl, sbSecret, {
          bookingId: body.bookingId || null,
          ticketId: body.ticketId || null,
          includeAlreadySent: Boolean(body.forceResend)
        });
        return json(result, result.ok === false ? 502 : 200);
      }

      // Outroom.in Auto-Verification Webhook -> updates Supabase booking & tickets to VERIFIED
      if (method === 'POST' && pathname === '/api/webhooks/outroom') {
        const rawBody = await request.text();
        if (env.OUTROOM_WEBHOOK_SECRET) {
          const sigHeader =
            request.headers.get('x-outroom-signature') ||
            request.headers.get('x-webhook-secret') ||
            '';
          const expectedHmac = await hmacHex(env.OUTROOM_WEBHOOK_SECRET, rawBody);
          if (sigHeader !== env.OUTROOM_WEBHOOK_SECRET && sigHeader !== expectedHmac) {
            return json({ error: 'Invalid Outroom webhook signature.' }, 401);
          }
        }

        let body = {};
        try {
          body = JSON.parse(rawBody || '{}');
        } catch {
          return json({ error: 'Invalid JSON payload.' }, 400);
        }

        const data = body.data || body.order || body;
        const statusStr = String(data.status || body.event || '').toUpperCase();
        const isPaid =
          statusStr.includes('PAID') ||
          statusStr.includes('SUCCESS') ||
          statusStr.includes('COMPLETED') ||
          data.paid === true;

        if (!isPaid) {
          return json({ ok: true, ignored: true, reason: `Status not paid (${statusStr || 'unknown'})` });
        }

        const sbUrl = env.SUPABASE_URL || 'https://zsidmjgtxsfxbfaciizf.supabase.co';
        const sbSecret = env.SUPABASE_SECRET_KEY || '';
        if (!sbSecret) {
          return json(
            {
              ok: false,
              error: 'Configure SUPABASE_SECRET_KEY in Cloudflare Worker secrets to enable automatic Supabase verification.'
            },
            500
          );
        }

        const utr = sanitizeText(data.utr || data.payment_id || data.reference_id || data.transaction_id || '', 80);
        const buyerEmail = sanitizeText(data.email || data.buyer_email || data.customer_email || '', 140).toLowerCase();
        const bookingRef = sanitizeText(data.booking_ref || data.notes?.booking_ref || '', 60);
        const amount = Number(data.amount || data.total_amount || 0);

        const sbHeaders = {
          apikey: sbSecret,
          Authorization: `Bearer ${sbSecret}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation'
        };

        let target = null;
        if (bookingRef) {
          const findRes = await fetch(
            `${sbUrl}/rest/v1/bookings?booking_ref=eq.${encodeURIComponent(bookingRef)}&order=id.desc&limit=1`,
            { headers: sbHeaders }
          );
          const found = await findRes.json();
          target = Array.isArray(found) ? found[0] : null;
        } else if (utr) {
          const findRes = await fetch(
            `${sbUrl}/rest/v1/bookings?utr_number=ilike.${encodeURIComponent(utr)}&order=id.desc&limit=1`,
            { headers: sbHeaders }
          );
          const found = await findRes.json();
          target = Array.isArray(found) ? found[0] : null;
        } else if (buyerEmail) {
          const findRes = await fetch(
            `${sbUrl}/rest/v1/bookings?primary_email=eq.${encodeURIComponent(buyerEmail)}&status=eq.PENDING_VERIFICATION&order=id.desc&limit=10`,
            { headers: sbHeaders }
          );
          const found = await findRes.json();
          const list = Array.isArray(found) ? found : [];
          if (amount > 0) {
            const isWholeRupees = Math.abs(amount - Math.round(amount)) < 0.001;
            target =
              list.find((b) => Math.abs(Number(b.total_amount) - amount) <= 0.015) ||
              (isWholeRupees ? list.find((b) => Math.floor(Number(b.total_amount)) === Math.round(amount)) : null) ||
              null;
          } else {
            target = list[0] || null;
          }
        } else {
          return json({ error: 'Webhook missing booking_ref, utr, or email to match order.' }, 400);
        }
        if (!target) {
          return json({ ok: true, matched: false, message: 'No matching pending booking found.' });
        }

        const now = new Date().toISOString();
        await fetch(`${sbUrl}/rest/v1/bookings?id=eq.${target.id}`, {
          method: 'PATCH',
          headers: sbHeaders,
          body: JSON.stringify({
            status: 'VERIFIED',
            payment_provider: 'OUTROOM',
            verified_by: 'outroom-webhook',
            verified_at: now,
            utr_number: utr || target.utr_number
          })
        });

        await fetch(`${sbUrl}/rest/v1/tickets?booking_id=eq.${target.id}`, {
          method: 'PATCH',
          headers: sbHeaders,
          body: JSON.stringify({ status: 'VERIFIED' })
        });

        await fetch(`${sbUrl}/rest/v1/audit_logs`, {
          method: 'POST',
          headers: sbHeaders,
          body: JSON.stringify({
            action: 'OUTROOM_WEBHOOK_VERIFIED',
            actor: 'outroom.in',
            target_id: target.booking_ref,
            details: { utr, amount, email: buyerEmail }
          })
        });

        const emailDispatch = await dispatchVerifiedTicketEmails(env, sbUrl, sbSecret, { bookingId: target.id });

        return json({ ok: true, matched: true, bookingRef: target.booking_ref, status: 'VERIFIED', emailDispatch });
      }

      // Real-Time Sceene Webhook -> creates VERIFIED TEDx booking + tickets + sends E-Ticket email
      if (method === 'POST' && pathname === '/api/webhooks/sceene') {
        const rawBody = await request.text();
        const secret = env.SCEENE_WEBHOOK_SECRET || env.BANK_WEBHOOK_SECRET || '';
        if (secret) {
          const sigHeader =
            request.headers.get('x-sceene-signature') ||
            request.headers.get('x-webhook-secret') ||
            request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
            '';
          const expectedHmac = await hmacHex(secret, rawBody);
          if (sigHeader !== secret && sigHeader !== expectedHmac) {
            return json({ error: 'Invalid Sceene webhook signature or secret.' }, 401);
          }
        }

        let body = {};
        try {
          body = JSON.parse(rawBody || '{}');
        } catch {
          return json({ error: 'Invalid JSON payload.' }, 400);
        }

        const data = body.data || body.order || body.registration || body;
        const statusStr = String(data.status || body.event || body.type || 'PAID').toUpperCase();
        const isPaid =
          !statusStr ||
          statusStr.includes('PAID') ||
          statusStr.includes('SUCCESS') ||
          statusStr.includes('COMPLETED') ||
          statusStr.includes('CONFIRMED') ||
          data.paid === true;
        if (!isPaid || statusStr.includes('FAIL') || statusStr.includes('CANCEL') || statusStr.includes('REFUND')) {
          return json({ ok: true, ignored: true, reason: `Status ignored (${statusStr})` });
        }

        const sbUrl = env.SUPABASE_URL || 'https://zsidmjgtxsfxbfaciizf.supabase.co';
        const sbSecret = env.SUPABASE_SECRET_KEY || '';
        if (!sbSecret) {
          return json({ ok: false, error: 'Configure SUPABASE_SECRET_KEY in Cloudflare Worker secrets.' }, 500);
        }

        const out = await importSceeneOrdersToSupabase(
          env,
          sbUrl,
          sbSecret,
          [body],
          'sceene-webhook',
          null,
          Boolean(body.sendEmails)
        );
        return json(out);
      }

      // Admin-authenticated Sceene CSV/Order Batch Import -> creates VERIFIED TEDx E-Tickets & sends emails
      if (method === 'POST' && pathname === '/api/admin/import-sceene-orders') {
        const sbUrl = env.SUPABASE_URL || 'https://zsidmjgtxsfxbfaciizf.supabase.co';
        const sbSecret = env.SUPABASE_SECRET_KEY || '';
        const expectedSecret = env.BANK_WEBHOOK_SECRET || '';
        const providedSecret = request.headers.get('x-webhook-secret') || '';

        const hasSecretAuth = Boolean(expectedSecret && providedSecret === expectedSecret);
        const adminUser = hasSecretAuth
          ? { email: 'tedxcsacademy@gmail.com' }
          : await verifyAdminJwt(request, sbUrl, sbSecret || 'sb_publishable_VxekKTkN2jgFJkRIQsuBMQ_pd4OhOn7');
        if (!adminUser) {
          return json({ error: 'Admin authentication required.' }, 401);
        }
        if (!sbSecret) {
          return json({ error: 'Configure SUPABASE_SECRET_KEY in Cloudflare Worker secrets.' }, 500);
        }

        const body = await request.json().catch(() => ({}));
        const orders = Array.isArray(body.orders) ? body.orders : [];
        if (orders.length === 0) {
          return json({ error: 'Provide at least one Sceene order in orders[].' }, 400);
        }
        const out = await importSceeneOrdersToSupabase(
          env,
          sbUrl,
          sbSecret,
          orders,
          'admin-sceene-csv',
          body.fallbackUid || adminUser.id || null,
          Boolean(body.sendEmails)
        );
        return json(out);
      }

      // Admin-only Bulk Hostel / Group Verified QR Ticket Generator
      if (method === 'POST' && pathname === '/api/admin/generate-bulk-tickets') {
        const sbUrl = env.SUPABASE_URL || 'https://zsidmjgtxsfxbfaciizf.supabase.co';
        const sbSecret = env.SUPABASE_SECRET_KEY || '';
        const adminUser = await verifyAdminJwt(request, sbUrl, sbSecret || 'sb_publishable_VxekKTkN2jgFJkRIQsuBMQ_pd4OhOn7');
        if (!adminUser) {
          return json({ error: 'Admin authentication required.' }, 401);
        }
        if (!sbSecret) {
          return json({ error: 'Configure SUPABASE_SECRET_KEY in Cloudflare Worker secrets.' }, 500);
        }

        const body = await request.json().catch(() => ({}));
        const modeUpper = String(body.mode || '').toUpperCase();
        const isSnackMode = modeUpper === 'SNACK_COUPON';
        const isLunchMode = modeUpper === 'LUNCH_COUPON';
        const isMealMode = isLunchMode || isSnackMode;
        const defaultGroup = isSnackMode ? 'TEDx Tea & Snack Break' : isLunchMode ? 'TEDx Official Lunch' : 'CS Academy Hostel';
        const defaultTier = isSnackMode ? 'Official Snack Coupon' : isLunchMode ? 'Official Lunch Coupon' : 'Hostel Group Pass';
        const groupName = sanitizeText(body.groupName || defaultGroup, 80) || defaultGroup;
        const tierName = sanitizeText(body.tierName || defaultTier, 80) || defaultTier;
        const tierId = isSnackMode ? 'snack-coupon' : isLunchMode ? 'lunch-coupon' : 'hostel-pass';
        const category =
          sanitizeText(body.category || (isSnackMode ? 'Official Snack' : isLunchMode ? 'Official Lunch' : 'CS Academy Student'), 60) ||
          'CS Academy Student';
        const seatZone = sanitizeText(body.seatZone || (isMealMode ? 'Dining Counter • CS Hall' : 'CS Hall Main Arena'), 60) || 'CS Hall Main Arena';
        const unitPriceRaw = Number(body.unitPrice || 0);
        const unitPrice = Number.isFinite(unitPriceRaw) && unitPriceRaw >= 0 ? Math.round(unitPriceRaw) : 0;
        const contactEmail = sanitizeText(body.contactEmail || 'tedxcsacademy@gmail.com', 140).toLowerCase();
        const contactPhone = sanitizeText(body.contactPhone || '+91 96119 82418', 30);
        const sendEmails = Boolean(body.sendEmails);

        const rawAttendees = Array.isArray(body.attendees) ? body.attendees : [];
        const requestedCount = Math.max(1, Math.min(200, Math.round(Number(body.count) || rawAttendees.length || 1)));
        const startNumRaw = Number(body.startNumber || 1);
        const startNumber = Number.isFinite(startNumRaw) && startNumRaw >= 1 ? Math.floor(startNumRaw) : 1;

        const attendees = [];
        for (let i = 0; i < requestedCount; i++) {
          const item = rawAttendees[i] || {};
          const num = String(startNumber + i).padStart(2, '0');
          const defaultLabel = isSnackMode ? `SNACK COUPON #${num}` : isLunchMode ? `LUNCH COUPON #${num}` : `${groupName} #${num}`;
          attendees.push({
            fullName: sanitizeText(item.name || item.fullName || defaultLabel, 100),
            email: sanitizeText(item.email || contactEmail || 'tedxcsacademy@gmail.com', 140).toLowerCase(),
            phone: sanitizeText(item.phone || contactPhone || '+91 96119 82418', 30),
            campus: sanitizeText(item.campus || groupName, 60)
          });
        }

        const sbHeaders = {
          apikey: sbSecret,
          Authorization: `Bearer ${sbSecret}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation'
        };
        const { fallbackId: discoveredId } = await resolveSupabaseUserIdMap(sbUrl, sbSecret);
        const fallbackId = discoveredId || body.fallbackUid || adminUser.id;
        if (!fallbackId) {
          return json({ error: 'No Supabase auth user found to own bulk tickets.' }, 500);
        }

        const now = new Date().toISOString();
        const createdTickets = [];
        const bookingRefs = [];
        const createdBookingIds = [];
        const chunksMeta = [];
        const bookingPayloads = [];
        const bkPrefix = isSnackMode ? 'TEDX-SN-' : isLunchMode ? 'TEDX-LN-' : 'TEDX-HS-';
        const utrPrefix = isSnackMode ? 'SNACK-' : isLunchMode ? 'LUNCH-' : 'HOSTEL-';
        const payMethod = isSnackMode ? 'SNACK_COUPON' : isLunchMode ? 'LUNCH_COUPON' : 'HOSTEL_BULK';
        const notePrefix = isSnackMode ? 'Snack Coupon Batch' : isLunchMode ? 'Lunch Coupon Batch' : 'Bulk Hostel Pass Batch';

        // Build all batch bookings (quantity 1..5 per row) and insert in 1 subrequest
        for (let offset = 0; offset < attendees.length; offset += 5) {
          const chunk = attendees.slice(offset, offset + 5);
          const bookingRef = `${bkPrefix}${generateCode(6)}`;
          const utrNumber = `${utrPrefix}${generateCode(8)}`;
          const batchTotal = Math.round(unitPrice * chunk.length);
          bookingRefs.push(bookingRef);
          chunksMeta.push({ bookingRef, chunk });
          bookingPayloads.push({
            user_id: fallbackId,
            user_email: contactEmail,
            booking_ref: bookingRef,
            primary_name: `${groupName} (${startNumber + offset}-${startNumber + offset + chunk.length - 1})`,
            primary_email: contactEmail,
            primary_phone: contactPhone,
            tier_id: tierId,
            tier_name: tierName,
            unit_price: unitPrice,
            quantity: chunk.length,
            total_amount: batchTotal,
            payment_method: payMethod,
            payment_provider: payMethod,
            utr_number: utrNumber,
            payment_date: now.slice(0, 16),
            payment_note: `${notePrefix}: ${groupName}`,
            screenshot_path: '',
            status: 'VERIFIED',
            verified_by: adminUser.email || (isSnackMode ? 'admin-snack-coupon' : isLunchMode ? 'admin-lunch-coupon' : 'admin-bulk-hostel'),
            verified_at: now
          });
        }

        const bkRes = await fetch(`${sbUrl}/rest/v1/bookings`, {
          method: 'POST',
          headers: sbHeaders,
          body: JSON.stringify(bookingPayloads)
        });
        if (!bkRes.ok) {
          const errTxt = await bkRes.text();
          return json({ error: `Failed creating batch bookings: ${errTxt}` }, 500);
        }
        const bkData = await bkRes.json();
        const bkMap = new Map((Array.isArray(bkData) ? bkData : []).map((r) => [r.booking_ref, r]));

        const allTicketPayloads = [];
        const tkPrefix = isSnackMode ? 'TEDXSNACK-26-' : isLunchMode ? 'TEDXLUNCH-26-' : 'TEDXCSA-26-';
        const qrPrefix = isSnackMode ? 'TEDXSNACK' : isLunchMode ? 'TEDXLUNCH' : 'TEDXCSA';
        const roleLabel = isSnackMode ? 'Snack Coupon' : isLunchMode ? 'Lunch Coupon' : 'Hostel Pass';
        const refLabel = isSnackMode ? 'Snack Coupon' : isLunchMode ? 'Lunch Coupon' : 'Hostel Bulk';

        for (const { bookingRef, chunk } of chunksMeta) {
          const bkRow = bkMap.get(bookingRef);
          if (!bkRow) {
            return json({ error: `Missing inserted booking row for ${bookingRef}` }, 500);
          }
          createdBookingIds.push(bkRow.id);
          for (const att of chunk) {
            const ticketId = `${tkPrefix}${generateCode(6)}`;
            allTicketPayloads.push({
              user_id: fallbackId,
              ticket_id: ticketId,
              booking_id: bkRow.id,
              booking_ref: bookingRef,
              barcode_payload: ticketId.replace(/-/g, ''),
              signature: generateCode(12),
              tier_id: tierId,
              tier_name: tierName,
              seat_zone: seatZone,
              full_name: att.fullName,
              email: att.email,
              phone: att.phone,
              dob: '2008-01-01',
              age: 18,
              gender: null,
              category,
              institution: groupName,
              campus: att.campus || groupName,
              grade_or_role: roleLabel,
              roll_or_id: null,
              city: 'Coimbatore',
              dietary: 'Veg',
              tshirt_size: null,
              emergency_name: groupName,
              emergency_phone: contactPhone,
              referral_source: refLabel,
              status: 'VERIFIED',
              checked_in: false
            });
          }
        }

        for (let i = 0; i < allTicketPayloads.length; i += 100) {
          const tSlice = allTicketPayloads.slice(i, i + 100);
          const tkRes = await fetch(`${sbUrl}/rest/v1/tickets`, {
            method: 'POST',
            headers: sbHeaders,
            body: JSON.stringify(tSlice)
          });
          if (!tkRes.ok) {
            const tkErr = await tkRes.text();
            return json({ error: `Failed creating tickets batch: ${tkErr}` }, 500);
          }
          const tkInserted = await tkRes.json();
          for (const row of Array.isArray(tkInserted) ? tkInserted : []) {
            const qrPayload = `${qrPrefix}|${row.ticket_id}|${row.signature}`;
            createdTickets.push({
              id: row.id,
              ticket_id: row.ticket_id,
              signature: row.signature,
              booking_ref: row.booking_ref,
              full_name: row.full_name,
              email: row.email,
              tier_name: row.tier_name,
              institution: row.institution,
              seat_zone: row.seat_zone,
              qr_payload: qrPayload,
              qr_png_url: `/api/qr.png?text=${encodeURIComponent(qrPayload)}`
            });
          }
        }

        await fetch(`${sbUrl}/rest/v1/audit_logs`, {
          method: 'POST',
          headers: sbHeaders,
          body: JSON.stringify({
            action: 'HOSTEL_BULK_QR_GENERATED',
            actor: adminUser.email || 'admin',
            target_id: groupName,
            details: { groupName, count: createdTickets.length, bookingRefs }
          })
        });

        let emailsSent = 0;
        if (sendEmails) {
          for (const bkId of createdBookingIds) {
            const emailRes = await dispatchVerifiedTicketEmails(env, sbUrl, sbSecret, { bookingId: bkId });
            emailsSent += Number(emailRes?.sent || 0);
          }
        }

        return json({
          ok: true,
          groupName,
          totalGenerated: createdTickets.length,
          bookingRefs,
          emailsSent,
          tickets: createdTickets
        });
      }

      // Bank Email / SMS Auto-Verification Webhook -> matches UTR (+ amount) in Supabase
      if (method === 'POST' && pathname === '/api/webhooks/bank') {
        const expectedSecret = env.BANK_WEBHOOK_SECRET || '';
        const providedSecret =
          request.headers.get('x-webhook-secret') ||
          request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
          '';
        if (!expectedSecret || providedSecret !== expectedSecret) {
          return json({ error: 'Unauthorized webhook secret. Set BANK_WEBHOOK_SECRET in Worker secrets.' }, 401);
        }

        const contentType = (request.headers.get('content-type') || '').toLowerCase();
        const rawBody = await request.text();
        let body = {};
        if (contentType.includes('application/x-www-form-urlencoded')) {
          const sp = new URLSearchParams(rawBody);
          body = {
            utr: sp.get('utr') || sp.get('reference') || '',
            amount: sp.get('amount') || '',
            rawText:
              sp.get('rawText') ||
              sp.get('text') ||
              sp.get('message') ||
              sp.get('sms') ||
              sp.get('msg') ||
              sp.get('content') ||
              sp.get('body') ||
              ''
          };
        } else if (rawBody.trim().startsWith('{')) {
          try {
            body = JSON.parse(rawBody);
          } catch {
            // MacroDroid SMS bodies can contain raw newlines/quotes inside JSON templates
            body = { rawText: rawBody };
          }
        } else {
          body = { rawText: rawBody };
        }

        let utr = sanitizeText(body.utr || body.reference || '', 80);
        let amount = Number(body.amount || 0);
        const rawText = sanitizeText(
          body.rawText || body.text || body.message || body.sms || body.msg || body.content || body.body || '',
          2000
        );

        if ((!utr || !amount) && rawText) {
          const parsed = extractBankCreditFromText(rawText);
          if (parsed.ignored && !utr && (!amount || amount <= 0)) {
            return json({ ok: true, matched: false, ignored: true, message: parsed.reason });
          }
          if (!utr && parsed.utr) utr = sanitizeText(parsed.utr, 80);
          if ((!amount || amount <= 0) && parsed.amount > 0) amount = parsed.amount;
        }

        if (!utr && (!amount || amount <= 0)) {
          return json({ error: 'Missing valid UTR / reference number or exact credited amount.' }, 400);
        }

        const sbUrl = env.SUPABASE_URL || 'https://zsidmjgtxsfxbfaciizf.supabase.co';
        const sbSecret = env.SUPABASE_SECRET_KEY || '';
        if (!sbSecret) {
          return json({ error: 'Configure SUPABASE_SECRET_KEY in Worker secrets.' }, 500);
        }

        const sbHeaders = {
          apikey: sbSecret,
          Authorization: `Bearer ${sbSecret}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation'
        };

        let target = null;
        let matchedBy = 'utr';

        if (utr && utr.length >= 6) {
          const findRes = await fetch(
            `${sbUrl}/rest/v1/bookings?utr_number=ilike.${encodeURIComponent(utr)}&status=eq.PENDING_VERIFICATION&limit=1`,
            { headers: sbHeaders }
          );
          const found = await findRes.json();
          target = Array.isArray(found) ? found[0] : null;
        }

        // Fallback / UTR-free matching by unique paise amount (e.g. 1199.37 -> 37 paise != 00)
        const hasUniquePaise = amount > 0 && Math.round(amount * 100) % 100 !== 0;
        if (!target && hasUniquePaise) {
          const amtStr = amount.toFixed(2);
          const cutoff48h = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
          const findByAmt = await fetch(
            `${sbUrl}/rest/v1/bookings?status=eq.PENDING_VERIFICATION&total_amount=eq.${encodeURIComponent(amtStr)}&created_at=gte.${encodeURIComponent(cutoff48h)}&order=id.desc&limit=2`,
            { headers: sbHeaders }
          );
          const amtFound = await findByAmt.json();
          if (Array.isArray(amtFound) && amtFound.length === 1) {
            target = amtFound[0];
            matchedBy = 'unique_paise';
          } else if (Array.isArray(amtFound) && amtFound.length === 0) {
            // Secondary fallback for legitimately delayed verification > 48h when unambiguous
            const findOlder = await fetch(
              `${sbUrl}/rest/v1/bookings?status=eq.PENDING_VERIFICATION&total_amount=eq.${encodeURIComponent(amtStr)}&order=id.desc&limit=2`,
              { headers: sbHeaders }
            );
            const olderFound = await findOlder.json();
            if (Array.isArray(olderFound) && olderFound.length === 1) {
              target = olderFound[0];
              matchedBy = 'unique_paise';
            }
          }
        }

        if (!target) {
          return json({ ok: true, matched: false, utr, amount, message: 'No pending booking matched this UTR or unique paise amount.' });
        }

        if (amount > 0 && Math.abs(amount - Number(target.total_amount)) > 0.015) {
          return json(
            {
              ok: false,
              matched: false,
              bookingRef: target.booking_ref,
              error: `Amount mismatch: bank credited ₹${amount.toFixed(2)}, booking expects ₹${Number(target.total_amount).toFixed(2)}.`
            },
            409
          );
        }

        const now = new Date().toISOString();
        const patchBody = {
          status: 'VERIFIED',
          payment_provider: matchedBy === 'unique_paise' ? 'BANK_PAISE_AUTO' : 'BANK_EMAIL_AUTO',
          verified_by: 'bank-auto-verifier',
          verified_at: now
        };
        if (utr && String(target.utr_number || '').startsWith('PAISE-')) {
          patchBody.utr_number = utr;
        }
        const patchBkRes = await fetch(`${sbUrl}/rest/v1/bookings?id=eq.${target.id}&status=eq.PENDING_VERIFICATION`, {
          method: 'PATCH',
          headers: sbHeaders,
          body: JSON.stringify(patchBody)
        });
        if (!patchBkRes.ok) {
          const errText = await patchBkRes.text();
          return json({ ok: false, error: `Failed to verify booking in Supabase: ${errText}` }, patchBkRes.status >= 400 ? patchBkRes.status : 500);
        }
        const updatedBookings = await patchBkRes.json();
        if (!Array.isArray(updatedBookings) || updatedBookings.length === 0) {
          return json({ ok: true, matched: false, message: 'Booking was already processed concurrently.' });
        }

        const patchTkRes = await fetch(`${sbUrl}/rest/v1/tickets?booking_id=eq.${target.id}`, {
          method: 'PATCH',
          headers: sbHeaders,
          body: JSON.stringify({ status: 'VERIFIED' })
        });
        if (!patchTkRes.ok) {
          const errText = await patchTkRes.text();
          return json({ ok: false, error: `Booking verified but ticket update failed: ${errText}` }, 500);
        }

        await fetch(`${sbUrl}/rest/v1/audit_logs`, {
          method: 'POST',
          headers: sbHeaders,
          body: JSON.stringify({
            action: 'BANK_AUTO_VERIFIED',
            actor: 'bank-email-script',
            target_id: target.booking_ref,
            details: { matchedBy, utr, amount, snippet: rawText.slice(0, 140) }
          })
        });

        const emailDispatch = await dispatchVerifiedTicketEmails(env, sbUrl, sbSecret, { bookingId: target.id });

        return json({ ok: true, matched: true, matchedBy, bookingRef: target.booking_ref, status: 'VERIFIED', emailDispatch });
      }

      await ensureDefaults(env);
      const db = env.DB;

      if (method === 'GET' && pathname === '/api/config') {
        const event = await getSetting(db, 'event', DEFAULT_CONFIG.event);
        const bank = await getSetting(db, 'bank', DEFAULT_CONFIG.bank);
        const tiers = await getSetting(db, 'tiers', DEFAULT_CONFIG.tiers);
        const counts = await getTierCounts(db);

        const totalCapacity = Number(event.totalCapacity || 100);
        const totalBooked = tiers.reduce((sum, t) => sum + Number(counts[t.id] || 0), 0);
        const remainingTotal = Math.max(0, totalCapacity - totalBooked);

        const enrichedTiers = tiers.map((t) => {
          const sold = counts[t.id] || 0;
          const tierRemaining = Math.max(0, Number(t.quota || 0) - sold);
          return { ...t, sold, remaining: Math.min(tierRemaining, remainingTotal) };
        });

        return json({
          event,
          bank: {
            ...bank,
            customQrUrl: bank.customQrPath ? bank.customQrPath : ''
          },
          tiers: enrichedTiers,
          stats: { totalCapacity, totalBooked, remainingTotal }
        });
      }

      if (method === 'GET' && pathname === '/api/upi-qr') {
        let bank = DEFAULT_CONFIG.bank;
        let event = DEFAULT_CONFIG.event;
        try {
          bank = await getSetting(db, 'bank', DEFAULT_CONFIG.bank);
          event = await getSetting(db, 'event', DEFAULT_CONFIG.event);
        } catch {
          // Safe fallback to defaults if D1 settings table isn't initialized yet
        }
        const amount = Number(url.searchParams.get('amount') || 0);
        const reqPa = sanitizeText(url.searchParams.get('pa') || '', 120);
        const pa = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$/.test(reqPa) ? reqPa : bank.upiId || 'kratheesh2021-1@okaxis';
        const pn = sanitizeText(url.searchParams.get('pn') || bank.accountName || 'TEDx CS Academy Coimbatore Youth', 80);
        const rawNote = url.searchParams.has('note')
          ? sanitizeText(url.searchParams.get('note') || '', 60)
          : amount > 0
          ? sanitizeText(`${event.brandMain}${event.brandSup} ${event.chapterLine1} Youth`, 60)
          : '';
        const note = rawNote.replace(/[^a-zA-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

        const queryParts = [
          `pa=${encodeURIComponent(pa)}`,
          `pn=${encodeURIComponent(pn)}`,
          'cu=INR'
        ];
        if (note && amount > 0) queryParts.push(`tn=${encodeURIComponent(note)}`);
        if (amount > 0) queryParts.push(`am=${encodeURIComponent(amount.toFixed(2))}`);
        const upiUri = `upi://pay?${queryParts.join('&')}`;
        const dataUrl = generateQrDataUrl(upiUri);
        return json({ upiUri, dataUrl });
      }

      // Create Booking + Tickets
      if (method === 'POST' && pathname === '/api/bookings') {
        let payload;
        let screenshotPath = '';
        const contentType = request.headers.get('Content-Type') || '';

        if (contentType.includes('multipart/form-data')) {
          const form = await request.formData();
          const rawPayload = form.get('payload');
          payload = rawPayload ? JSON.parse(String(rawPayload)) : {};
          const file = form.get('screenshot');
          if (file && typeof file === 'object' && file.size > 0) {
            if (file.size > 4 * 1024 * 1024) {
              return json({ error: 'Payment screenshot must be under 4 MB.' }, 400);
            }
            const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'application/pdf'];
            if (!allowed.includes(file.type)) {
              return json({ error: 'Only PNG, JPG, WEBP, or PDF files are allowed.' }, 400);
            }
            const mediaId = `pay_${Date.now()}_${generateCode(6)}`;
            const buf = new Uint8Array(await file.arrayBuffer());
            await db
              .prepare('INSERT INTO media (id, mime_type, data_base64) VALUES (?, ?, ?)')
              .bind(mediaId, file.type, bytesToBase64(buf))
              .run();
            screenshotPath = `/media/${mediaId}`;
          }
        } else {
          payload = await request.json();
        }

        const tierId = sanitizeText(payload.tierId, 60);
        const attendees = Array.isArray(payload.attendees) ? payload.attendees : [];
        const paymentMethod = sanitizeText(payload.paymentMethod || 'UPI', 40);
        const utrNumber = sanitizeText(payload.utrNumber, 80);
        const paymentDate = sanitizeText(payload.paymentDate, 40);
        const paymentNote = sanitizeText(payload.paymentNote, 300);

        if (!tierId) return json({ error: 'Please select a ticket tier.' }, 400);
        if (attendees.length === 0 || attendees.length > 5) {
          return json({ error: 'You can book between 1 and 5 tickets per person.' }, 400);
        }
        if (!utrNumber || utrNumber.length < 4) {
          return json({ error: 'Please enter a valid UTR / Transaction Reference ID.' }, 400);
        }

        const tiers = await getSetting(db, 'tiers', DEFAULT_CONFIG.tiers);
        const tier = tiers.find((t) => t.id === tierId && t.active !== false);
        if (!tier) return json({ error: 'Selected ticket tier is unavailable.' }, 400);
        const nowMs = Date.now();
        if (tier.saleStart && nowMs < Date.parse(tier.saleStart)) {
          return json({ error: `${tier.name} opens on ${tier.windowLabel || tier.saleStart}.` }, 400);
        }
        if (tier.saleEnd && nowMs > Date.parse(tier.saleEnd)) {
          return json({ error: `${tier.name} sale window has ended.` }, 400);
        }

        const validatedAttendees = [];
        for (let i = 0; i < attendees.length; i++) {
          const a = attendees[i] || {};
          const fullName = sanitizeText(a.fullName, 120);
          const email = sanitizeText(a.email, 140).toLowerCase();
          const phone = sanitizeText(a.phone, 30);
          const dob = sanitizeText(a.dob, 20);
          const gender = sanitizeText(a.gender || 'Prefer not to say', 30);
          const category = sanitizeText(a.category, 60);
          const institution = sanitizeText(a.institution, 140);
          const campus = sanitizeText(a.campus, 80);
          const gradeOrRole = sanitizeText(a.gradeOrRole, 80);
          const rollOrId = sanitizeText(a.rollOrId, 60);
          const city = sanitizeText(a.city || 'Coimbatore', 80);
          const dietary = sanitizeText(a.dietary || 'Standard', 40);
          const tshirtSize = sanitizeText(a.tshirtSize || '', 15);
          const emergencyName = sanitizeText(a.emergencyName || '', 120);
          const emergencyPhone = sanitizeText(a.emergencyPhone || '', 30);
          const referralSource = sanitizeText(a.referralSource, 80);

          if (!fullName || !email || !phone || !dob || !category) {
            return json(
              {
                error: `Attendee #${i + 1} is missing required fields (Name, Email, Phone, Date of Birth, Category).`
              },
              400
            );
          }
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return json({ error: `Attendee #${i + 1} has an invalid email address.` }, 400);
          }
          const age = calculateAge(dob);
          if (age < 5 || age > 100) {
            return json({ error: `Attendee #${i + 1} has an invalid Date of Birth.` }, 400);
          }

          validatedAttendees.push({
            fullName,
            email,
            phone,
            dob,
            age,
            gender,
            category,
            institution,
            campus,
            gradeOrRole,
            rollOrId,
            city,
            dietary,
            tshirtSize,
            emergencyName,
            emergencyPhone,
            referralSource
          });
        }

        const existingUtr = await db
          .prepare("SELECT booking_ref FROM bookings WHERE LOWER(utr_number) = LOWER(?) AND status != 'REJECTED'")
          .bind(utrNumber)
          .first();
        if (existingUtr) {
          return json(
            {
              error: `This UTR / Transaction Reference (${utrNumber}) is already linked to booking ${existingUtr.booking_ref}. Please check your E-Ticket lookup.`
            },
            409
          );
        }

        const event = await getSetting(db, 'event', DEFAULT_CONFIG.event);
        const counts = await getTierCounts(db);
        const totalCapacity = Number(event.totalCapacity || 100);
        const totalBooked = Object.values(counts).reduce((sum, n) => sum + n, 0);
        if (totalBooked + validatedAttendees.length > totalCapacity) {
          return json(
            { error: `Only ${Math.max(0, totalCapacity - totalBooked)} seat(s) remaining out of maximum ${totalCapacity} seats.` },
            409
          );
        }

        const soldInTier = counts[tier.id] || 0;
        if (soldInTier + validatedAttendees.length > Number(tier.quota || 0)) {
          return json(
            { error: `Only ${Math.max(0, Number(tier.quota) - soldInTier)} ticket(s) remaining in ${tier.name}.` },
            409
          );
        }

        const requireManual = event.requireManualVerification !== false;
        const initialStatus = requireManual ? 'PENDING_VERIFICATION' : 'VERIFIED';
        const bookingRef = `TEDX-BK-${generateCode(6)}`;
        const unitPrice = Number(tier.price);
        const totalAmount = unitPrice * validatedAttendees.length;
        const primary = validatedAttendees[0];

        const bookingRes = await db
          .prepare(
            `INSERT INTO bookings (
              booking_ref, primary_name, primary_email, primary_phone,
              tier_id, tier_name, unit_price, quantity, total_amount,
              payment_method, utr_number, payment_date, payment_note,
              screenshot_path, status, verified_by, verified_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            bookingRef,
            primary.fullName,
            primary.email,
            primary.phone,
            tier.id,
            tier.name,
            unitPrice,
            validatedAttendees.length,
            totalAmount,
            paymentMethod,
            utrNumber,
            paymentDate,
            paymentNote,
            screenshotPath,
            initialStatus,
            requireManual ? null : 'AUTO_VERIFIED',
            requireManual ? null : new Date().toISOString()
          )
          .run();

        const bookingId = Number(bookingRes.meta.last_row_id);
        const createdTickets = [];

        for (const att of validatedAttendees) {
          let ticketId;
          do {
            ticketId = `TEDXCSA-26-${generateCode(6)}`;
          } while (await db.prepare('SELECT 1 FROM tickets WHERE ticket_id = ?').bind(ticketId).first());

          const barcodePayload = ticketId.replace(/-/g, '');
          const signature = await signTicketId(db, ticketId);

          await db
            .prepare(
              `INSERT INTO tickets (
                ticket_id, booking_id, booking_ref, barcode_payload, signature,
                tier_id, tier_name, seat_zone,
                full_name, email, phone, dob, age, gender, category,
                institution, campus, grade_or_role, roll_or_id, city,
                dietary, tshirt_size, emergency_name, emergency_phone,
                referral_source, status
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              ticketId,
              bookingId,
              bookingRef,
              barcodePayload,
              signature,
              tier.id,
              tier.name,
              tier.seatZone || 'CS Hall Main Arena',
              att.fullName,
              att.email,
              att.phone,
              att.dob,
              att.age,
              att.gender,
              att.category,
              att.institution,
              att.campus,
              att.gradeOrRole,
              att.rollOrId,
              att.city,
              att.dietary,
              att.tshirtSize,
              att.emergencyName,
              att.emergencyPhone,
              att.referralSource,
              initialStatus
            )
            .run();

          createdTickets.push({
            ticketId,
            barcodePayload,
            signature,
            fullName: att.fullName,
            tierName: tier.name,
            seatZone: tier.seatZone,
            status: initialStatus
          });
        }

        await logAudit(db, 'BOOKING_CREATED', primary.email, bookingRef, {
          quantity: validatedAttendees.length,
          totalAmount,
          utrNumber,
          status: initialStatus
        });

        return json(
          {
            ok: true,
            bookingRef,
            status: initialStatus,
            totalAmount,
            quantity: validatedAttendees.length,
            tickets: createdTickets
          },
          201
        );
      }

      if (method === 'GET' && pathname === '/api/tickets/lookup') {
        const q = sanitizeText(url.searchParams.get('q'), 140);
        if (!q || q.length < 3) {
          return json({ error: 'Enter at least 3 characters (Ticket ID, Booking Ref, Email, or Phone).' }, 400);
        }
        const normalized = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
        const phoneDigits = q.replace(/[^0-9]/g, '') || '__none__';

        const { results } = await db
          .prepare(
            `SELECT
              t.*,
              b.utr_number,
              b.payment_method,
              b.total_amount,
              b.quantity,
              b.rejection_reason,
              b.verified_at
            FROM tickets t
            JOIN bookings b ON b.id = t.booking_id
            WHERE UPPER(t.ticket_id) = UPPER(?)
               OR UPPER(t.barcode_payload) = UPPER(?)
               OR UPPER(t.booking_ref) = UPPER(?)
               OR LOWER(t.email) = LOWER(?)
               OR REPLACE(REPLACE(t.phone, ' ', ''), '+', '') LIKE ?
            ORDER BY t.id DESC
            LIMIT 25`
          )
          .bind(q, normalized, q, q, `%${phoneDigits}%`)
          .all();

        return json({ tickets: results || [] });
      }

      if (method === 'GET' && pathname.startsWith('/api/tickets/')) {
        const rawId = sanitizeText(decodeURIComponent(pathname.slice('/api/tickets/'.length)), 60);
        const normalized = rawId.toUpperCase().replace(/[^A-Z0-9]/g, '');

        const ticket = await db
          .prepare(
            `SELECT
              t.*,
              b.utr_number,
              b.payment_method,
              b.total_amount,
              b.unit_price,
              b.quantity,
              b.payment_date,
              b.rejection_reason,
              b.verified_at
            FROM tickets t
            JOIN bookings b ON b.id = t.booking_id
            WHERE UPPER(t.ticket_id) = UPPER(?) OR UPPER(t.barcode_payload) = UPPER(?)`
          )
          .bind(rawId, normalized)
          .first();

        if (!ticket) return json({ error: 'Ticket not found.' }, 404);

        const event = await getSetting(db, 'event', DEFAULT_CONFIG.event);
        const qrPayload = ticket.status === 'VERIFIED' ? `TEDXCSA|${ticket.ticket_id}|${ticket.signature}` : '';
        const qrDataUrl = ticket.status === 'VERIFIED' ? generateQrDataUrl(qrPayload) : '';

        return json({ ticket, event, qrPayload, qrDataUrl });
      }

      // ---------- ADMIN ROUTES ----------
      if (method === 'POST' && pathname === '/api/admin/login') {
        const body = await request.json();
        const passcode = sanitizeText(body.passcode, 100);
        const storedHash = await getSetting(db, 'admin_passcode_hash');
        if (!passcode || (await sha256Hex(passcode)) !== storedHash) {
          return json({ error: 'Invalid admin passcode.' }, 401);
        }
        const token = await createAdminToken(db);
        await logAudit(db, 'ADMIN_LOGIN', 'admin', null, {});
        return json({ ok: true, token });
      }

      // Require Admin for remaining /api/admin/* routes
      if (pathname.startsWith('/api/admin/')) {
        if (!(await verifyAdminToken(db, request, url))) {
          return json({ error: 'Unauthorized. Please log in to Admin.' }, 401);
        }

        if (method === 'GET' && pathname === '/api/admin/dashboard') {
          const { results: bookings } = await db.prepare('SELECT * FROM bookings ORDER BY id DESC').all();
          const { results: tickets } = await db
            .prepare(
              `SELECT
                t.*,
                b.utr_number,
                b.payment_method,
                b.screenshot_path,
                b.total_amount,
                b.rejection_reason,
                b.verified_at
              FROM tickets t
              JOIN bookings b ON b.id = t.booking_id
              ORDER BY t.id DESC`
            )
            .all();
          const { results: auditLogs } = await db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 50').all();

          const event = await getSetting(db, 'event', DEFAULT_CONFIG.event);
          const bank = await getSetting(db, 'bank', DEFAULT_CONFIG.bank);
          const tiers = await getSetting(db, 'tiers', DEFAULT_CONFIG.tiers);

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
          const tierBreakdown = {};

          for (const t of tickets || []) {
            if (t.status === 'VERIFIED') verifiedTickets++;
            if (t.status === 'PENDING_VERIFICATION') pendingTickets++;
            if (t.checked_in) checkedInCount++;
            if (t.status !== 'REJECTED') {
              categoryBreakdown[t.category] = (categoryBreakdown[t.category] || 0) + 1;
              dietaryBreakdown[t.dietary] = (dietaryBreakdown[t.dietary] || 0) + 1;
              tierBreakdown[t.tier_name] = (tierBreakdown[t.tier_name] || 0) + 1;
            }
          }

          return json({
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
              dietaryBreakdown,
              tierBreakdown
            },
            bookings: bookings || [],
            tickets: tickets || [],
            auditLogs: auditLogs || [],
            config: {
              event,
              bank: { ...bank, customQrUrl: bank.customQrPath || '' },
              tiers
            }
          });
        }

        const verifyMatch = pathname.match(/^\/api\/admin\/bookings\/(\d+)\/verify$/);
        if (method === 'POST' && verifyMatch) {
          const id = Number(verifyMatch[1]);
          const booking = await db.prepare('SELECT * FROM bookings WHERE id = ?').bind(id).first();
          if (!booking) return json({ error: 'Booking not found.' }, 404);

          const now = new Date().toISOString();
          await db.batch([
            db
              .prepare(
                "UPDATE bookings SET status = 'VERIFIED', rejection_reason = NULL, verified_by = 'admin', verified_at = ? WHERE id = ?"
              )
              .bind(now, id),
            db.prepare("UPDATE tickets SET status = 'VERIFIED' WHERE booking_id = ?").bind(id)
          ]);
          await logAudit(db, 'BOOKING_VERIFIED', 'admin', booking.booking_ref, {
            utr: booking.utr_number,
            amount: booking.total_amount
          });
          return json({ ok: true, bookingRef: booking.booking_ref, status: 'VERIFIED' });
        }

        const rejectMatch = pathname.match(/^\/api\/admin\/bookings\/(\d+)\/reject$/);
        if (method === 'POST' && rejectMatch) {
          const id = Number(rejectMatch[1]);
          const body = await request.json();
          const reason = sanitizeText(body.reason || 'Payment could not be verified against bank records.', 240);
          const booking = await db.prepare('SELECT * FROM bookings WHERE id = ?').bind(id).first();
          if (!booking) return json({ error: 'Booking not found.' }, 404);

          await db.batch([
            db
              .prepare(
                "UPDATE bookings SET status = 'REJECTED', rejection_reason = ?, verified_by = 'admin', verified_at = ? WHERE id = ?"
              )
              .bind(reason, new Date().toISOString(), id),
            db.prepare("UPDATE tickets SET status = 'REJECTED', checked_in = 0, checked_in_at = NULL WHERE booking_id = ?").bind(id)
          ]);
          await logAudit(db, 'BOOKING_REJECTED', 'admin', booking.booking_ref, { reason });
          return json({ ok: true, bookingRef: booking.booking_ref, status: 'REJECTED' });
        }

        const deleteMatch = pathname.match(/^\/api\/admin\/bookings\/(\d+)$/);
        if (method === 'DELETE' && deleteMatch) {
          const id = Number(deleteMatch[1]);
          const booking = await db.prepare('SELECT * FROM bookings WHERE id = ?').bind(id).first();
          if (!booking) return json({ error: 'Booking not found.' }, 404);
          await db.prepare('DELETE FROM bookings WHERE id = ?').bind(id).run();
          await logAudit(db, 'BOOKING_DELETED', 'admin', booking.booking_ref, { name: booking.primary_name });
          return json({ ok: true });
        }

        if (method === 'POST' && pathname === '/api/admin/verify-scan') {
          const body = await request.json();
          const rawCode = sanitizeText(body.code, 200);
          const autoCheckIn = Boolean(body.autoCheckIn);
          if (!rawCode) return json({ error: 'Provide a Ticket ID, Barcode, or QR payload.' }, 400);

          let ticketIdQuery = rawCode;
          let providedSig = null;

          if (rawCode.startsWith('TEDXCSA|') || rawCode.startsWith('TEDXLUNCH|')) {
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

          const normalized = ticketIdQuery.toUpperCase().replace(/[^A-Z0-9]/g, '');
          const ticket = await db
            .prepare(
              `SELECT t.*, b.utr_number, b.total_amount, b.payment_method
               FROM tickets t
               JOIN bookings b ON b.id = t.booking_id
               WHERE UPPER(t.ticket_id) = UPPER(?) OR UPPER(t.barcode_payload) = UPPER(?)`
            )
            .bind(ticketIdQuery, normalized)
            .first();

          if (!ticket) return json({ valid: false, reason: 'Ticket ID not found in database.' }, 404);
          if (providedSig && providedSig !== ticket.signature) {
            return json({ valid: false, reason: 'Invalid cryptographic ticket signature!', ticket }, 403);
          }

          let checkInChanged = false;
          if (autoCheckIn && ticket.status === 'VERIFIED' && !ticket.checked_in) {
            const now = new Date().toISOString();
            await db.prepare('UPDATE tickets SET checked_in = 1, checked_in_at = ? WHERE id = ?').bind(now, ticket.id).run();
            ticket.checked_in = 1;
            ticket.checked_in_at = now;
            checkInChanged = true;
            await logAudit(db, 'GATE_CHECKIN', 'admin', ticket.ticket_id, { name: ticket.full_name });
          }

          return json({ valid: ticket.status === 'VERIFIED', checkInChanged, ticket });
        }

        const checkinMatch = pathname.match(/^\/api\/admin\/tickets\/([^/]+)\/checkin$/);
        if (method === 'POST' && checkinMatch) {
          const ticketId = sanitizeText(decodeURIComponent(checkinMatch[1]), 60);
          const ticket = await db.prepare('SELECT * FROM tickets WHERE UPPER(ticket_id) = UPPER(?)').bind(ticketId).first();
          if (!ticket) return json({ error: 'Ticket not found.' }, 404);
          if (ticket.status !== 'VERIFIED') {
            return json({ error: 'Cannot check in an unverified or rejected ticket.' }, 400);
          }
          const body = await request.json();
          const nextState = body.checkedIn !== undefined ? (body.checkedIn ? 1 : 0) : ticket.checked_in ? 0 : 1;
          const now = nextState ? new Date().toISOString() : null;

          await db.prepare('UPDATE tickets SET checked_in = ?, checked_in_at = ? WHERE id = ?').bind(nextState, now, ticket.id).run();
          await logAudit(db, nextState ? 'GATE_CHECKIN' : 'GATE_CHECKIN_UNDO', 'admin', ticket.ticket_id, {
            name: ticket.full_name
          });
          return json({ ok: true, ticketId: ticket.ticket_id, checkedIn: Boolean(nextState), checkedInAt: now });
        }

        if (method === 'PUT' && pathname === '/api/admin/settings') {
          const { event, bank, tiers, newPasscode } = await request.json();
          if (event && typeof event === 'object') {
            const cur = await getSetting(db, 'event', DEFAULT_CONFIG.event);
            await setSetting(db, 'event', { ...cur, ...event });
          }
          if (bank && typeof bank === 'object') {
            const cur = await getSetting(db, 'bank', DEFAULT_CONFIG.bank);
            await setSetting(db, 'bank', { ...cur, ...bank });
          }
          if (Array.isArray(tiers)) {
            await setSetting(db, 'tiers', tiers);
          }
          if (newPasscode && String(newPasscode).trim().length >= 4) {
            await setSetting(db, 'admin_passcode_hash', await sha256Hex(String(newPasscode).trim()));
          }
          await logAudit(db, 'SETTINGS_UPDATED', 'admin', 'system', {});
          return json({ ok: true });
        }

        if (method === 'POST' && pathname === '/api/admin/payment-qr') {
          const form = await request.formData();
          const file = form.get('qrImage');
          if (!file || typeof file !== 'object' || file.size === 0) {
            return json({ error: 'Please select a QR code image file.' }, 400);
          }
          if (file.size > 3 * 1024 * 1024) {
            return json({ error: 'QR image must be under 3 MB.' }, 400);
          }
          const mediaId = `qr_${Date.now()}_${generateCode(4)}`;
          const buf = new Uint8Array(await file.arrayBuffer());
          await db
            .prepare('INSERT INTO media (id, mime_type, data_base64) VALUES (?, ?, ?)')
            .bind(mediaId, file.type || 'image/png', bytesToBase64(buf))
            .run();

          const curBank = await getSetting(db, 'bank', DEFAULT_CONFIG.bank);
          const customQrPath = `/media/${mediaId}`;
          await setSetting(db, 'bank', { ...curBank, customQrPath });
          await logAudit(db, 'PAYMENT_QR_UPLOADED', 'admin', 'bank_qr', { mediaId });
          return json({ ok: true, customQrUrl: customQrPath });
        }

        if (method === 'DELETE' && pathname === '/api/admin/payment-qr') {
          const curBank = await getSetting(db, 'bank', DEFAULT_CONFIG.bank);
          await setSetting(db, 'bank', { ...curBank, customQrPath: '' });
          await logAudit(db, 'PAYMENT_QR_CLEARED', 'admin', 'bank_qr', {});
          return json({ ok: true });
        }

        if (method === 'GET' && pathname === '/api/admin/export/csv') {
          const { results: rows } = await db
            .prepare(
              `SELECT
                t.ticket_id, t.booking_ref, t.status, t.checked_in, t.checked_in_at,
                t.tier_name, t.seat_zone, t.full_name, t.dob, t.age, t.gender,
                t.email, t.phone, t.category, t.institution, t.campus,
                t.grade_or_role, t.roll_or_id, t.city, t.dietary, t.tshirt_size,
                t.emergency_name, t.emergency_phone, t.referral_source,
                b.payment_method, b.utr_number, b.total_amount, b.payment_date,
                b.verified_at, t.created_at
              FROM tickets t
              JOIN bookings b ON b.id = t.booking_id
              ORDER BY t.id DESC`
            )
            .all();

          const headers = [
            'ticket_id', 'booking_ref', 'status', 'checked_in', 'checked_in_at',
            'tier_name', 'seat_zone', 'full_name', 'dob', 'age', 'gender',
            'email', 'phone', 'category', 'institution', 'campus',
            'grade_or_role', 'roll_or_id', 'city', 'dietary', 'tshirt_size',
            'emergency_name', 'emergency_phone', 'referral_source',
            'payment_method', 'utr_number', 'total_amount', 'payment_date',
            'verified_at', 'created_at'
          ];
          const esc = (v) => {
            const s = v === null || v === undefined ? '' : String(v);
            return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
          };
          const csv = [headers.join(','), ...(rows || []).map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');
          return new Response(csv, {
            headers: {
              'Content-Type': 'text/csv; charset=utf-8',
              'Content-Disposition': 'attachment; filename="tedx-cs-academy-attendees.csv"'
            }
          });
        }

        if (method === 'GET' && pathname === '/api/admin/export/json') {
          const { results: bookings } = await db.prepare('SELECT * FROM bookings ORDER BY id DESC').all();
          const { results: tickets } = await db.prepare('SELECT * FROM tickets ORDER BY id DESC').all();
          return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), bookings, tickets }, null, 2), {
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Content-Disposition': 'attachment; filename="tedx-cs-academy-database.json"'
            }
          });
        }

        if (method === 'GET' && pathname === '/api/admin/export/sqlite') {
          return json(
            {
              error:
                'Raw .db file download is available in local SQLite mode; on Cloudflare D1 please use Export CSV or Export JSON.'
            },
            400
          );
        }
      }

      return json({ error: 'Not found.' }, 404);
    } catch (err) {
      return json({ error: err.message || 'Internal server error.' }, 500);
    }
  }
};
