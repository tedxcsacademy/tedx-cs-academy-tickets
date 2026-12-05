const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = path.join(__dirname, '..', 'data', 'tedx_tickets.db');
const db = new DatabaseSync(DB_PATH);

// Enable WAL mode and foreign keys for concurrency and data integrity
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS bookings (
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
  );

  CREATE TABLE IF NOT EXISTS tickets (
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
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    actor TEXT NOT NULL,
    target_id TEXT,
    details TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);
  CREATE INDEX IF NOT EXISTS idx_bookings_utr ON bookings(utr_number);
  CREATE INDEX IF NOT EXISTS idx_tickets_booking ON tickets(booking_id);
  CREATE INDEX IF NOT EXISTS idx_tickets_email ON tickets(email);
  CREATE INDEX IF NOT EXISTS idx_tickets_phone ON tickets(phone);
  CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
`);

function hashSecret(secret) {
  return crypto.createHash('sha256').update(String(secret)).digest('hex');
}

const DEFAULT_CONFIG = {
  event: {
    brandMain: 'TED',
    brandSup: 'x',
    chapterLine1: 'CS Academy',
    chapterLine2: 'Coimbatore',
    themeTitle: 'UNBOUND',
    themeSubtitle: 'Ideas in Motion — Youth, Innovation & Courage',
    dateDisplay: 'Friday, December 18, 2026',
    dateISO: '2026-12-18',
    timeDisplay: '09:00 AM – 04:30 PM IST',
    gatesOpen: '08:15 AM IST',
    venueName: 'CS Hall, CS Academy Coimbatore',
    venueAddress: 'Kovaipudur, Coimbatore, Tamil Nadu 641042',
    contactEmail: 'tedx@csacademy.in',
    contactPhone: '+91 98765 43210',
    totalCapacity: 100,
    requireManualVerification: true,
    disclaimer: 'This independent TEDx event is operated under license from TED.'
  },
  bank: {
    accountName: 'TEDx CS Academy Coimbatore',
    bankName: 'HDFC Bank (Update in Admin Settings)',
    accountNumber: '50200012345678',
    ifsc: 'HDFC0000123',
    branch: 'Coimbatore Main',
    upiId: 'tedxcsacademy@hdfcbank',
    customQrPath: '',
    instructions:
      'Scan the UPI QR code or transfer the exact total via NEFT/IMPS/UPI to the bank details shown. Submit your 12-digit UTR / Transaction Reference ID and payment screenshot below.'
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
        'Official TEDx CS Academy delegate kit & badge',
        'Morning refreshments, lunch & evening high tea',
        'Digital Certificate of Participation'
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
        'Official TEDx CS Academy delegate kit & badge',
        'Morning refreshments, lunch & evening high tea',
        'Digital Certificate of Participation'
      ],
      active: true
    }
  ]
};

function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return fallback;
  }
}

function setSetting(key, value) {
  db.prepare(`
    INSERT INTO settings (key, value, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_at = datetime('now')
  `).run(key, JSON.stringify(value));
}

function initDefaults() {
  if (!getSetting('event')) setSetting('event', DEFAULT_CONFIG.event);
  if (!getSetting('bank')) setSetting('bank', DEFAULT_CONFIG.bank);
  if (!getSetting('tiers')) setSetting('tiers', DEFAULT_CONFIG.tiers);

  const defaultPasscode = process.env.ADMIN_PASSCODE || 'tedxcsa2026';
  if (!getSetting('admin_passcode_hash')) {
    setSetting('admin_passcode_hash', hashSecret(defaultPasscode));
  }
  if (!getSetting('hmac_secret')) {
    setSetting('hmac_secret', crypto.randomBytes(32).toString('hex'));
  }
}

initDefaults();

function getHmacSecret() {
  return getSetting('hmac_secret', 'tedx-cs-academy-secret');
}

function signTicketId(ticketId) {
  return crypto
    .createHmac('sha256', getHmacSecret())
    .update(ticketId)
    .digest('hex')
    .slice(0, 12)
    .toUpperCase();
}

function generateCode(length = 6) {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = crypto.randomBytes(length);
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
  if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) {
    age--;
  }
  return Math.max(0, age);
}

function logAudit(action, actor, targetId, details) {
  db.prepare(`
    INSERT INTO audit_logs (action, actor, target_id, details)
    VALUES (?, ?, ?, ?)
  `).run(action, actor, targetId || null, details ? JSON.stringify(details) : null);
}

function getTierCounts() {
  const rows = db
    .prepare(`
      SELECT tier_id, COUNT(*) AS count
      FROM tickets
      WHERE status IN ('PENDING_VERIFICATION', 'VERIFIED')
      GROUP BY tier_id
    `)
    .all();
  const map = {};
  for (const r of rows) {
    map[r.tier_id] = r.count;
  }
  return map;
}

module.exports = {
  db,
  DB_PATH,
  DEFAULT_CONFIG,
  hashSecret,
  getSetting,
  setSetting,
  signTicketId,
  generateCode,
  calculateAge,
  logAudit,
  getTierCounts
};
