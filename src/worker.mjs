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
    timeDisplay: '09:00 AM – 01:30 PM IST',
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
      'Scan the UPI QR code or tap Pay via UPI App to transfer the exact amount shown (including the unique paise). Those unique paise identify your booking automatically — UTR entry is optional.'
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
  const svgTag = qr.createSvgTag({ cellSize: 6, margin: 2 });
  const encoded = btoa(unescape(encodeURIComponent(svgTag)));
  return `data:image/svg+xml;base64,${encoded}`;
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
       GROUP BY tier_id`
    )
    .all();
  const map = {};
  for (const r of results || []) map[r.tier_id] = Number(r.count || 0);
  return map;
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

        let filterQuery = '';
        if (bookingRef) {
          filterQuery = `booking_ref=eq.${encodeURIComponent(bookingRef)}`;
        } else if (utr) {
          filterQuery = `utr_number=ilike.${encodeURIComponent(utr)}`;
        } else if (buyerEmail) {
          filterQuery = `primary_email=eq.${encodeURIComponent(buyerEmail)}&status=eq.PENDING_VERIFICATION`;
          if (amount > 0) filterQuery += `&total_amount=eq.${Math.round(amount)}`;
        } else {
          return json({ error: 'Webhook missing booking_ref, utr, or email to match order.' }, 400);
        }

        const findRes = await fetch(`${sbUrl}/rest/v1/bookings?${filterQuery}&order=id.desc&limit=1`, {
          headers: sbHeaders
        });
        const found = await findRes.json();
        const target = Array.isArray(found) ? found[0] : null;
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

        return json({ ok: true, matched: true, bookingRef: target.booking_ref, status: 'VERIFIED' });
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

        return json({ ok: true, matched: true, matchedBy, bookingRef: target.booking_ref, status: 'VERIFIED' });
      }

      await ensureDefaults(env);
      const db = env.DB;

      if (method === 'GET' && pathname === '/api/config') {
        const event = await getSetting(db, 'event', DEFAULT_CONFIG.event);
        const bank = await getSetting(db, 'bank', DEFAULT_CONFIG.bank);
        const tiers = await getSetting(db, 'tiers', DEFAULT_CONFIG.tiers);
        const counts = await getTierCounts(db);

        const totalCapacity = Number(event.totalCapacity || 100);
        const totalBooked = Object.values(counts).reduce((sum, n) => sum + n, 0);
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
        const note = sanitizeText(url.searchParams.get('note') || `${event.brandMain}${event.brandSup} ${event.chapterLine1} Youth`, 60);

        const upiParams = new URLSearchParams({
          pa,
          pn,
          cu: 'INR',
          tn: note
        });
        if (amount > 0) upiParams.set('am', amount.toFixed(2));
        const upiUri = `upi://pay?${upiParams.toString()}`;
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

          if (rawCode.startsWith('TEDXCSA|')) {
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
