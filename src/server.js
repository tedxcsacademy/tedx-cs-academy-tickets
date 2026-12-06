const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const QRCode = require('qrcode');

const {
  db,
  DB_PATH,
  hashSecret,
  getSetting,
  setSetting,
  signTicketId,
  generateCode,
  calculateAge,
  logAudit,
  getTierCounts
} = require('./db');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

const ROOT_DIR = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads');
const SCREENSHOTS_DIR = path.join(UPLOADS_DIR, 'screenshots');
const QR_DIR = path.join(UPLOADS_DIR, 'qr');

fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
fs.mkdirSync(QR_DIR, { recursive: true });

app.use(express.json({ limit: '4mb' }));
app.use(express.urlencoded({ extended: true, limit: '4mb' }));

// Serve static site + vendor JsBarcode + uploaded assets
app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));
app.use('/uploads', express.static(UPLOADS_DIR));
app.get('/vendor/JsBarcode.all.min.js', (req, res) => {
  res.sendFile('JsBarcode.all.min.js', {
    root: path.join(ROOT_DIR, 'node_modules', 'jsbarcode', 'dist')
  });
});

// Multer storage for payment screenshots
const screenshotStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, SCREENSHOTS_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.png';
    const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.pdf'].includes(ext) ? ext : '.png';
    cb(null, `pay_${Date.now()}_${generateCode(6)}${safeExt}`);
  }
});

const uploadScreenshot = multer({
  storage: screenshotStorage,
  limits: { fileSize: 6 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'application/pdf'];
    if (allowed.includes(file.mimetype)) return cb(null, true);
    cb(new Error('Only PNG, JPG, WEBP, or PDF files are allowed for payment proof.'));
  }
});

// Multer storage for custom bank/UPI QR image
const qrStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, QR_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.png';
    const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(ext) ? ext : '.png';
    cb(null, `bank_qr_${Date.now()}${safeExt}`);
  }
});

const uploadQr = multer({
  storage: qrStorage,
  limits: { fileSize: 4 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/svg+xml'];
    if (allowed.includes(file.mimetype)) return cb(null, true);
    cb(new Error('Only PNG, JPG, WEBP, or SVG images are allowed for QR codes.'));
  }
});

// Stateless HMAC-signed admin session tokens
function createAdminToken() {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'admin',
      exp: Date.now() + 24 * 60 * 60 * 1000
    })
  ).toString('base64url');
  const secret = getSetting('hmac_secret', 'tedx-secret');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAdminToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  const secret = getSetting('hmac_secret', 'tedx-secret');
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return parsed.role === 'admin' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function requireAdmin(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
  const token = bearer || queryToken;
  if (!verifyAdminToken(token)) {
    return res.status(401).json({ error: 'Unauthorized. Please log in to Admin.' });
  }
  next();
}

function sanitizeText(val, maxLen = 200) {
  if (val === undefined || val === null) return '';
  return String(val).trim().slice(0, maxLen);
}

// ---------- PUBLIC API ----------

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'tedx-cs-academy-tickets', time: new Date().toISOString() });
});

app.get('/api/qr', async (req, res) => {
  try {
    const text = sanitizeText(req.query.text, 300);
    if (!text) return res.status(400).json({ error: 'Missing text parameter.' });
    const dataUrl = await QRCode.toDataURL(text, {
      width: 280,
      margin: 1,
      color: { dark: '#080808', light: '#FFFFFF' }
    });
    res.json({ dataUrl });
  } catch {
    res.status(500).json({ error: 'Failed to generate QR code.' });
  }
});

app.get('/api/config', (req, res) => {
  const event = getSetting('event');
  const bank = getSetting('bank');
  const tiers = getSetting('tiers', []);
  const counts = getTierCounts();

  const totalCapacity = Number(event.totalCapacity || 100);
  const totalBooked = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const remainingTotal = Math.max(0, totalCapacity - totalBooked);

  const enrichedTiers = tiers.map((t) => {
    const sold = counts[t.id] || 0;
    const tierRemaining = Math.max(0, Number(t.quota || 0) - sold);
    const remaining = Math.min(tierRemaining, remainingTotal);
    return {
      ...t,
      sold,
      remaining
    };
  });

  res.json({
    event,
    bank: {
      ...bank,
      customQrUrl: bank.customQrPath ? `/uploads/qr/${path.basename(bank.customQrPath)}` : ''
    },
    tiers: enrichedTiers,
    stats: {
      totalCapacity,
      totalBooked,
      remainingTotal
    }
  });
});

app.get('/api/upi-qr', async (req, res) => {
  try {
    const bank = getSetting('bank');
    const event = getSetting('event');
    const amount = Number(req.query.amount || 0);
    const reqPa = sanitizeText(req.query.pa || '', 120);
    const pa = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$/.test(reqPa) ? reqPa : bank.upiId || 'kratheesh2021-1@okaxis';
    const pn = sanitizeText(req.query.pn || bank.accountName || 'TEDx CS Academy Coimbatore Youth', 80);
    const note = sanitizeText(req.query.note || `${event.brandMain}${event.brandSup} ${event.chapterLine1} Youth`, 60);

    const upiParams = new URLSearchParams({
      pa,
      pn,
      cu: 'INR',
      tn: note
    });
    if (amount > 0) {
      upiParams.set('am', amount.toFixed(2));
    }
    const upiUri = `upi://pay?${upiParams.toString()}`;
    const dataUrl = await QRCode.toDataURL(upiUri, {
      width: 360,
      margin: 2,
      color: { dark: '#080808', light: '#FFFFFF' }
    });
    res.json({ upiUri, dataUrl });
  } catch (err) {
    res.status(500).json({ error: 'Failed to generate UPI QR code.' });
  }
});

// Create booking + tickets
app.post('/api/bookings', uploadScreenshot.single('screenshot'), (req, res) => {
  try {
    let payload;
    if (req.body.payload) {
      payload = JSON.parse(req.body.payload);
    } else {
      payload = req.body;
    }

    const tierId = sanitizeText(payload.tierId, 60);
    const attendees = Array.isArray(payload.attendees) ? payload.attendees : [];
    const paymentMethod = sanitizeText(payload.paymentMethod || 'UPI', 40);
    const utrNumber = sanitizeText(payload.utrNumber, 80);
    const paymentDate = sanitizeText(payload.paymentDate, 40);
    const paymentNote = sanitizeText(payload.paymentNote, 300);

    if (!tierId) {
      return res.status(400).json({ error: 'Please select a ticket tier.' });
    }
    if (attendees.length === 0 || attendees.length > 5) {
      return res.status(400).json({ error: 'You can book between 1 and 5 tickets per person.' });
    }
    if (!utrNumber || utrNumber.length < 4) {
      return res.status(400).json({ error: 'Please enter a valid UTR / Transaction Reference ID.' });
    }

    const tiers = getSetting('tiers', []);
    const tier = tiers.find((t) => t.id === tierId && t.active !== false);
    if (!tier) {
      return res.status(400).json({ error: 'Selected ticket tier is unavailable.' });
    }
    const nowMs = Date.now();
    if (tier.saleStart && nowMs < Date.parse(tier.saleStart)) {
      return res.status(400).json({ error: `${tier.name} opens on ${tier.windowLabel || tier.saleStart}.` });
    }
    if (tier.saleEnd && nowMs > Date.parse(tier.saleEnd)) {
      return res.status(400).json({ error: `${tier.name} sale window has ended.` });
    }

    // Validate all attendees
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
        return res.status(400).json({
          error: `Attendee #${i + 1} is missing required fields (Name, Email, Phone, Date of Birth, Category).`
        });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: `Attendee #${i + 1} has an invalid email address.` });
      }
      const age = calculateAge(dob);
      if (age < 5 || age > 100) {
        return res.status(400).json({ error: `Attendee #${i + 1} has an invalid Date of Birth.` });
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

    // Check duplicate UTR warning / prevention
    const existingUtr = db
      .prepare("SELECT booking_ref FROM bookings WHERE LOWER(utr_number) = LOWER(?) AND status != 'REJECTED'")
      .get(utrNumber);
    if (existingUtr) {
      return res.status(409).json({
        error: `This UTR / Transaction Reference (${utrNumber}) is already linked to booking ${existingUtr.booking_ref}. Please check your E-Ticket lookup.`
      });
    }

    const event = getSetting('event');
    const counts = getTierCounts();
    const totalCapacity = Number(event.totalCapacity || 100);
    const totalBooked = Object.values(counts).reduce((sum, n) => sum + n, 0);
    if (totalBooked + validatedAttendees.length > totalCapacity) {
      return res.status(409).json({
        error: `Only ${Math.max(0, totalCapacity - totalBooked)} seat(s) remaining out of maximum ${totalCapacity} seats.`
      });
    }

    const soldInTier = counts[tier.id] || 0;
    if (soldInTier + validatedAttendees.length > Number(tier.quota || 0)) {
      return res.status(409).json({
        error: `Only ${Math.max(0, Number(tier.quota) - soldInTier)} ticket(s) remaining in ${tier.name}.`
      });
    }

    const requireManual = event.requireManualVerification !== false;
    const initialStatus = requireManual ? 'PENDING_VERIFICATION' : 'VERIFIED';

    const bookingRef = `TEDX-BK-${generateCode(6)}`;
    const unitPrice = Number(tier.price);
    const totalAmount = unitPrice * validatedAttendees.length;
    const screenshotPath = req.file ? `/uploads/screenshots/${req.file.filename}` : '';
    const primary = validatedAttendees[0];

    const createdTickets = [];

    db.exec('BEGIN IMMEDIATE;');
    try {
      const bookingResult = db
        .prepare(`
          INSERT INTO bookings (
            booking_ref, primary_name, primary_email, primary_phone,
            tier_id, tier_name, unit_price, quantity, total_amount,
            payment_method, utr_number, payment_date, payment_note,
            screenshot_path, status, verified_by, verified_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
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
        );

      const bookingId = Number(bookingResult.lastInsertRowid);

      const insertTicket = db.prepare(`
        INSERT INTO tickets (
          ticket_id, booking_id, booking_ref, barcode_payload, signature,
          tier_id, tier_name, seat_zone,
          full_name, email, phone, dob, age, gender, category,
          institution, campus, grade_or_role, roll_or_id, city,
          dietary, tshirt_size, emergency_name, emergency_phone,
          referral_source, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const att of validatedAttendees) {
        let ticketId;
        do {
          ticketId = `TEDXCSA-26-${generateCode(6)}`;
        } while (db.prepare('SELECT 1 FROM tickets WHERE ticket_id = ?').get(ticketId));

        const barcodePayload = ticketId.replace(/-/g, '');
        const signature = signTicketId(ticketId);

        insertTicket.run(
          ticketId,
          bookingId,
          bookingRef,
          barcodePayload,
          signature,
          tier.id,
          tier.name,
          tier.seatZone || 'Main Auditorium',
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
        );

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

      logAudit('BOOKING_CREATED', primary.email, bookingRef, {
        quantity: validatedAttendees.length,
        totalAmount,
        utrNumber,
        status: initialStatus
      });

      db.exec('COMMIT;');
    } catch (txErr) {
      db.exec('ROLLBACK;');
      throw txErr;
    }

    res.status(201).json({
      ok: true,
      bookingRef,
      status: initialStatus,
      totalAmount,
      quantity: validatedAttendees.length,
      tickets: createdTickets
    });
  } catch (err) {
    console.error('Booking error:', err);
    res.status(500).json({ error: err.message || 'Could not complete booking.' });
  }
});

// Lookup tickets by Ticket ID, Booking Ref, Email, or Phone
app.get('/api/tickets/lookup', (req, res) => {
  const q = sanitizeText(req.query.q, 140);
  if (!q || q.length < 3) {
    return res.status(400).json({ error: 'Enter at least 3 characters (Ticket ID, Booking Ref, Email, or Phone).' });
  }
  const normalized = q.toUpperCase().replace(/[^A-Z0-9]/g, '');

  const rows = db
    .prepare(`
      SELECT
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
      LIMIT 25
    `)
    .all(q, normalized, q, q, `%${q.replace(/[^0-9]/g, '') || '__none__'}%`);

  res.json({ tickets: rows });
});

// Single ticket detail + QR data URL
app.get('/api/tickets/:ticketId', async (req, res) => {
  try {
    const rawId = sanitizeText(req.params.ticketId, 60);
    const normalized = rawId.toUpperCase().replace(/[^A-Z0-9]/g, '');

    const ticket = db
      .prepare(`
        SELECT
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
        WHERE UPPER(t.ticket_id) = UPPER(?) OR UPPER(t.barcode_payload) = UPPER(?)
      `)
      .get(rawId, normalized);

    if (!ticket) {
      return res.status(404).json({ error: 'Ticket not found.' });
    }

    const event = getSetting('event');
    const qrPayload = `TEDXCSA|${ticket.ticket_id}|${ticket.signature}`;
    const qrDataUrl = await QRCode.toDataURL(qrPayload, {
      width: 280,
      margin: 1,
      color: { dark: '#080808', light: '#FFFFFF' }
    });

    res.json({
      ticket,
      event,
      qrPayload,
      qrDataUrl
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load ticket.' });
  }
});

// ---------- ADMIN API ----------

app.post('/api/admin/login', (req, res) => {
  const passcode = sanitizeText(req.body.passcode, 100);
  const storedHash = getSetting('admin_passcode_hash');
  if (!passcode || hashSecret(passcode) !== storedHash) {
    return res.status(401).json({ error: 'Invalid admin passcode.' });
  }
  const token = createAdminToken();
  logAudit('ADMIN_LOGIN', 'admin', null, { ip: req.ip });
  res.json({ ok: true, token });
});

app.get('/api/admin/dashboard', requireAdmin, (req, res) => {
  const bookings = db
    .prepare(`
      SELECT * FROM bookings
      ORDER BY id DESC
    `)
    .all();

  const tickets = db
    .prepare(`
      SELECT
        t.*,
        b.utr_number,
        b.payment_method,
        b.screenshot_path,
        b.total_amount,
        b.rejection_reason,
        b.verified_at
      FROM tickets t
      JOIN bookings b ON b.id = t.booking_id
      ORDER BY t.id DESC
    `)
    .all();

  const auditLogs = db
    .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 50')
    .all();

  const event = getSetting('event');
  const bank = getSetting('bank');
  const tiers = getSetting('tiers', []);

  // Compute analytics
  let verifiedRevenue = 0;
  let pendingRevenue = 0;
  let pendingBookings = 0;
  let verifiedBookings = 0;
  let rejectedBookings = 0;

  for (const b of bookings) {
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

  for (const t of tickets) {
    if (t.status === 'VERIFIED') verifiedTickets++;
    if (t.status === 'PENDING_VERIFICATION') pendingTickets++;
    if (t.checked_in) checkedInCount++;
    if (t.status !== 'REJECTED') {
      categoryBreakdown[t.category] = (categoryBreakdown[t.category] || 0) + 1;
      dietaryBreakdown[t.dietary] = (dietaryBreakdown[t.dietary] || 0) + 1;
      tierBreakdown[t.tier_name] = (tierBreakdown[t.tier_name] || 0) + 1;
    }
  }

  res.json({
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
      totalCapacity: Number(event.totalCapacity || 300),
      categoryBreakdown,
      dietaryBreakdown,
      tierBreakdown
    },
    bookings,
    tickets,
    auditLogs,
    config: {
      event,
      bank: {
        ...bank,
        customQrUrl: bank.customQrPath ? `/uploads/qr/${path.basename(bank.customQrPath)}` : ''
      },
      tiers
    }
  });
});

app.post('/api/admin/bookings/:id/verify', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
  if (!booking) return res.status(404).json({ error: 'Booking not found.' });

  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(`
      UPDATE bookings
      SET status = 'VERIFIED', rejection_reason = NULL, verified_by = 'admin', verified_at = ?
      WHERE id = ?
    `).run(now, id);

    db.prepare(`
      UPDATE tickets
      SET status = 'VERIFIED'
      WHERE booking_id = ?
    `).run(id);

    logAudit('BOOKING_VERIFIED', 'admin', booking.booking_ref, { utr: booking.utr_number, amount: booking.total_amount });
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    return res.status(500).json({ error: 'Failed to verify booking.' });
  }

  res.json({ ok: true, bookingRef: booking.booking_ref, status: 'VERIFIED' });
});

app.post('/api/admin/bookings/:id/reject', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const reason = sanitizeText(req.body.reason || 'Payment could not be verified against bank records.', 240);
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
  if (!booking) return res.status(404).json({ error: 'Booking not found.' });

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(`
      UPDATE bookings
      SET status = 'REJECTED', rejection_reason = ?, verified_by = 'admin', verified_at = ?
      WHERE id = ?
    `).run(reason, new Date().toISOString(), id);

    db.prepare(`
      UPDATE tickets
      SET status = 'REJECTED', checked_in = 0, checked_in_at = NULL
      WHERE booking_id = ?
    `).run(id);

    logAudit('BOOKING_REJECTED', 'admin', booking.booking_ref, { reason });
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    return res.status(500).json({ error: 'Failed to reject booking.' });
  }

  res.json({ ok: true, bookingRef: booking.booking_ref, status: 'REJECTED' });
});

// Gate verify & check-in scanner
app.post('/api/admin/verify-scan', requireAdmin, (req, res) => {
  const rawCode = sanitizeText(req.body.code, 200);
  const autoCheckIn = Boolean(req.body.autoCheckIn);
  if (!rawCode) return res.status(400).json({ error: 'Provide a Ticket ID, Barcode, or QR payload.' });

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
      // ignore URL parse error
    }
  }

  const normalized = ticketIdQuery.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const ticket = db
    .prepare(`
      SELECT t.*, b.utr_number, b.total_amount, b.payment_method
      FROM tickets t
      JOIN bookings b ON b.id = t.booking_id
      WHERE UPPER(t.ticket_id) = UPPER(?) OR UPPER(t.barcode_payload) = UPPER(?)
    `)
    .get(ticketIdQuery, normalized);

  if (!ticket) {
    return res.status(404).json({ valid: false, reason: 'Ticket ID not found in database.' });
  }

  if (providedSig && providedSig !== ticket.signature) {
    return res.status(403).json({ valid: false, reason: 'Invalid cryptographic ticket signature!', ticket });
  }

  let checkInChanged = false;
  if (autoCheckIn && ticket.status === 'VERIFIED' && !ticket.checked_in) {
    const now = new Date().toISOString();
    db.prepare('UPDATE tickets SET checked_in = 1, checked_in_at = ? WHERE id = ?').run(now, ticket.id);
    ticket.checked_in = 1;
    ticket.checked_in_at = now;
    checkInChanged = true;
    logAudit('GATE_CHECKIN', 'admin', ticket.ticket_id, { name: ticket.full_name });
  }

  res.json({
    valid: ticket.status === 'VERIFIED',
    checkInChanged,
    ticket
  });
});

app.post('/api/admin/tickets/:ticketId/checkin', requireAdmin, (req, res) => {
  const ticketId = sanitizeText(req.params.ticketId, 60);
  const ticket = db.prepare('SELECT * FROM tickets WHERE UPPER(ticket_id) = UPPER(?)').get(ticketId);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
  if (ticket.status !== 'VERIFIED') {
    return res.status(400).json({ error: 'Cannot check in an unverified or rejected ticket.' });
  }

  const nextState = req.body.checkedIn !== undefined ? (req.body.checkedIn ? 1 : 0) : ticket.checked_in ? 0 : 1;
  const now = nextState ? new Date().toISOString() : null;

  db.prepare('UPDATE tickets SET checked_in = ?, checked_in_at = ? WHERE id = ?').run(nextState, now, ticket.id);
  logAudit(nextState ? 'GATE_CHECKIN' : 'GATE_CHECKIN_UNDO', 'admin', ticket.ticket_id, { name: ticket.full_name });

  res.json({ ok: true, ticketId: ticket.ticket_id, checkedIn: Boolean(nextState), checkedInAt: now });
});

app.delete('/api/admin/bookings/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
  if (!booking) return res.status(404).json({ error: 'Booking not found.' });
  db.prepare('DELETE FROM bookings WHERE id = ?').run(id);
  logAudit('BOOKING_DELETED', 'admin', booking.booking_ref, { name: booking.primary_name });
  res.json({ ok: true });
});

// Update event, bank details, and ticket tiers
app.put('/api/admin/settings', requireAdmin, (req, res) => {
  const { event, bank, tiers, newPasscode } = req.body || {};

  if (event && typeof event === 'object') {
    const currentEvent = getSetting('event');
    setSetting('event', { ...currentEvent, ...event });
  }
  if (bank && typeof bank === 'object') {
    const currentBank = getSetting('bank');
    setSetting('bank', { ...currentBank, ...bank });
  }
  if (Array.isArray(tiers)) {
    setSetting('tiers', tiers);
  }
  if (newPasscode && String(newPasscode).trim().length >= 4) {
    setSetting('admin_passcode_hash', hashSecret(String(newPasscode).trim()));
  }

  logAudit('SETTINGS_UPDATED', 'admin', 'system', { updatedKeys: Object.keys(req.body || {}) });
  res.json({ ok: true });
});

// Upload custom Bank / UPI QR Code image
app.post('/api/admin/payment-qr', requireAdmin, uploadQr.single('qrImage'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Please select a QR code image file.' });
  }
  const currentBank = getSetting('bank');
  const updatedBank = {
    ...currentBank,
    customQrPath: req.file.path
  };
  setSetting('bank', updatedBank);
  logAudit('PAYMENT_QR_UPLOADED', 'admin', 'bank_qr', { filename: req.file.filename });
  res.json({
    ok: true,
    customQrUrl: `/uploads/qr/${req.file.filename}`
  });
});

app.delete('/api/admin/payment-qr', requireAdmin, (req, res) => {
  const currentBank = getSetting('bank');
  setSetting('bank', { ...currentBank, customQrPath: '' });
  logAudit('PAYMENT_QR_CLEARED', 'admin', 'bank_qr', {});
  res.json({ ok: true });
});

// Database Exports (CSV, JSON, raw SQLite .db)
app.get('/api/admin/export/csv', requireAdmin, (req, res) => {
  const rows = db
    .prepare(`
      SELECT
        t.ticket_id, t.booking_ref, t.status, t.checked_in, t.checked_in_at,
        t.tier_name, t.seat_zone, t.full_name, t.dob, t.age, t.gender,
        t.email, t.phone, t.category, t.institution, t.campus,
        t.grade_or_role, t.roll_or_id, t.city, t.dietary, t.tshirt_size,
        t.emergency_name, t.emergency_phone, t.referral_source,
        b.payment_method, b.utr_number, b.total_amount, b.payment_date,
        b.verified_at, t.created_at
      FROM tickets t
      JOIN bookings b ON b.id = t.booking_id
      ORDER BY t.id DESC
    `)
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

  const escapeCsv = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };

  const csvLines = [
    headers.join(','),
    ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(','))
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="tedx-cs-academy-attendees.csv"');
  res.send(csvLines.join('\n'));
});

app.get('/api/admin/export/json', requireAdmin, (req, res) => {
  const bookings = db.prepare('SELECT * FROM bookings ORDER BY id DESC').all();
  const tickets = db.prepare('SELECT * FROM tickets ORDER BY id DESC').all();
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="tedx-cs-academy-database.json"');
  res.send(JSON.stringify({ exportedAt: new Date().toISOString(), bookings, tickets }, null, 2));
});

app.get('/api/admin/export/sqlite', requireAdmin, (req, res) => {
  res.setHeader('Content-Disposition', 'attachment; filename="tedx_cs_academy_tickets.db"');
  res.sendFile('tedx_tickets.db', {
    root: path.join(ROOT_DIR, 'data')
  });
});

// Error handler for Multer / JSON errors
app.use((err, req, res, next) => {
  if (err) {
    return res.status(400).json({ error: err.message || 'Bad request.' });
  }
  next();
});

app.listen(PORT, () => {
  console.log(`\n  TEDx CS Academy Coimbatore Ticketing Platform`);
  console.log(`  Booking Site : http://localhost:${PORT}/`);
  console.log(`  E-Ticket Page: http://localhost:${PORT}/ticket.html`);
  console.log(`  Admin Portal : http://localhost:${PORT}/admin.html`);
  console.log(`  Default Admin Passcode: ${process.env.ADMIN_PASSCODE || 'tedxcsa2026'}\n`);
});
