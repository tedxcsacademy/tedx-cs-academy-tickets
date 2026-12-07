/**
 * TEDx CS Academy Coimbatore — Free (₹0 Fee) Gmail E-Ticket Mailer + Bank Verifier
 * Runs directly inside tedxcsacademy@gmail.com via Google Apps Script.
 *
 * What this script handles automatically:
 * 1. Sends official Corporate House Style TEDx E-Ticket emails (with inline QR) from
 *    "TEDx CS Academy Organising Team <tedxcsacademy@gmail.com>" as soon as payment
 *    is VERIFIED (both via instant Web App webhook push AND 1-minute safety sweep).
 * 2. Scans forwarded bank credit alert emails to auto-verify pending UPI bookings.
 *
 * Setup (2 minutes, once):
 * 1. Sign in to https://script.google.com as tedxcsacademy@gmail.com -> New Project.
 * 2. Paste this entire file and set BANK_WEBHOOK_SECRET below to match Cloudflare Worker.
 * 3. Click Triggers (clock icon) -> Add Trigger:
 *      Function: runTedxGmailAutomation | Event: Time-driven -> Minutes timer -> Every minute.
 * 4. (Optional for instant 2-sec sending when clicking Verify in Admin):
 *      Deploy -> New deployment -> Web app (Execute as: Me, Access: Anyone) ->
 *      Copy Web App URL and save it as Cloudflare Worker Secret: GMAIL_WEBHOOK_URL.
 */

const SITE_BASE_URL = 'https://tedxcsacademy.com';
const BANK_WEBHOOK_SECRET = 'REPLACE_WITH_YOUR_SECRET';
const PROCESSED_LABEL = 'TEDx_Verified';

function runTedxGmailAutomation() {
  sendPendingVerifiedTicketEmails();
  checkBankCreditEmails();
}

/**
 * One-click test: sends a sample Corporate House E-Ticket email to tedxcsacademy@gmail.com
 */
function sendSampleTicketEmail() {
  const res = UrlFetchApp.fetch(`${SITE_BASE_URL}/api/sample-ticket-email`, { method: 'get', muteHttpExceptions: true });
  const data = JSON.parse(res.getContentText() || '{}');
  if (!data.email) {
    throw new Error('Could not fetch sample ticket payload: ' + res.getContentText());
  }
  sendSingleTicketEmailItem(data.email);
  Logger.log('Sample ticket email sent to ' + data.email.to);
}

function sendSingleTicketEmailItem(item) {
  if (!item || !item.to || !item.html) return false;
  let inlineImages = {};
  try {
    if (item.qrPngUrl) {
      const qrRes = UrlFetchApp.fetch(item.qrPngUrl, { muteHttpExceptions: true });
      if (qrRes.getResponseCode() === 200) {
        const blob = qrRes.getBlob().setName(`${item.ticketId || 'ticket'}-qr.png`);
        inlineImages = { ticketqr: blob };
      }
    }
  } catch (e) {
    Logger.log('QR fetch warning: ' + e);
  }

  let htmlBody = String(item.html || '');
  if (!inlineImages.ticketqr && item.qrPngUrl) {
    htmlBody = htmlBody.replace(/src="cid:ticketqr"/g, `src="${item.qrPngUrl}"`);
  }

  const options = {
    name: 'TEDx CS Academy Organising Team',
    replyTo: 'tedxcsacademy@gmail.com',
    htmlBody
  };
  if (inlineImages.ticketqr) {
    options.inlineImages = inlineImages;
  }

  GmailApp.sendEmail(item.to, item.subject || 'Your Official TEDx CS Academy Pass', item.textBody || 'Your TEDx E-Ticket is confirmed.', options);
  return true;
}

/**
 * Instant Web App endpoint called by Cloudflare Worker (/api/send-ticket-email, /api/webhooks/bank)
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  let lockAcquired = false;
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!BANK_WEBHOOK_SECRET || body.secret !== BANK_WEBHOOK_SECRET) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'Unauthorized secret' })).setMimeType(
        ContentService.MimeType.JSON
      );
    }

    lock.waitLock(15000);
    lockAcquired = true;

    const forceResend = Boolean(body.forceResend);
    const cache = CacheService.getScriptCache();
    const list = Array.isArray(body.emails) ? body.emails : [];
    const sentRowIds = [];
    const errors = [];
    let sent = 0;

    for (const item of list) {
      const rowId = Number(item && item.ticketRowId);
      const hasValidRowId = Number.isInteger(rowId) && rowId > 0;
      const cacheKey = hasValidRowId ? `tedx_sent_row_${rowId}` : '';
      if (!forceResend && cacheKey && cache.get(cacheKey)) {
        sent++;
        sentRowIds.push(rowId);
        continue;
      }
      try {
        if (sendSingleTicketEmailItem(item)) {
          sent++;
          if (hasValidRowId) {
            cache.put(cacheKey, '1', 300);
            sentRowIds.push(rowId);
          }
        }
      } catch (err) {
        errors.push({ ticketId: item && item.ticketId, error: String(err) });
      }
    }

    return ContentService.createTextOutput(
      JSON.stringify({
        ok: errors.length === 0 || sent > 0,
        sent,
        sentRowIds,
        failedCount: errors.length,
        errors
      })
    ).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) })).setMimeType(
      ContentService.MimeType.JSON
    );
  } finally {
    if (lockAcquired) {
      try {
        lock.releaseLock();
      } catch (e) {}
    }
  }
}

/**
 * 1-minute sweep: fetches any VERIFIED tickets whose email_sent_at is null and emails them.
 */
function sendPendingVerifiedTicketEmails() {
  if (!BANK_WEBHOOK_SECRET || BANK_WEBHOOK_SECRET === 'REPLACE_WITH_YOUR_SECRET') return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const res = UrlFetchApp.fetch(`${SITE_BASE_URL}/api/tickets/pending-emails`, {
      method: 'get',
      muteHttpExceptions: true,
      headers: { 'x-webhook-secret': BANK_WEBHOOK_SECRET }
    });
    if (res.getResponseCode() !== 200) return;

    const data = JSON.parse(res.getContentText() || '{}');
    const pending = Array.isArray(data.emails) ? data.emails : [];
    if (pending.length === 0) return;

    const cache = CacheService.getScriptCache();
    const sentItems = [];
    for (const item of pending) {
      const rowId = Number(item && item.ticketRowId);
      const hasValidRowId = Number.isInteger(rowId) && rowId > 0;
      const cacheKey = hasValidRowId ? `tedx_sent_row_${rowId}` : '';
      if (cacheKey && cache.get(cacheKey)) {
        sentItems.push({ ticketRowId: item.ticketRowId, ticketId: item.ticketId, to: item.to });
        continue;
      }
      try {
        if (sendSingleTicketEmailItem(item)) {
          if (cacheKey) cache.put(cacheKey, '1', 300);
          sentItems.push({ ticketRowId: item.ticketRowId, ticketId: item.ticketId, to: item.to });
        }
      } catch (err) {
        Logger.log(`Failed sending ticket ${item.ticketId} to ${item.to}: ${err}`);
      }
    }

    if (sentItems.length > 0) {
      UrlFetchApp.fetch(`${SITE_BASE_URL}/api/tickets/mark-email-sent`, {
        method: 'post',
        contentType: 'application/json',
        muteHttpExceptions: true,
        headers: { 'x-webhook-secret': BANK_WEBHOOK_SECRET },
        payload: JSON.stringify({ items: sentItems })
      });
    }
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {}
  }
}

function checkBankCreditEmails() {
  if (!BANK_WEBHOOK_SECRET || BANK_WEBHOOK_SECRET === 'REPLACE_WITH_YOUR_SECRET') return;
  let label = GmailApp.getUserLabelByName(PROCESSED_LABEL);
  if (!label) label = GmailApp.createLabel(PROCESSED_LABEL);

  const query = `newer_than:2d -label:${PROCESSED_LABEL} (credited OR "received in your account" OR deposited) (UPI OR UTR OR IMPS OR NEFT OR Ref)`;
  const threads = GmailApp.search(query, 0, 25);

  for (const thread of threads) {
    const messages = thread.getMessages();
    let allOk = true;

    for (const msg of messages) {
      const body = `${msg.getSubject()} \n ${msg.getPlainBody()}`;
      const extracted = extractUtrAndAmount(body);
      if (!extracted.utr && !extracted.amount) continue;

      const res = UrlFetchApp.fetch(`${SITE_BASE_URL}/api/webhooks/bank`, {
        method: 'post',
        contentType: 'application/json',
        muteHttpExceptions: true,
        headers: { 'x-webhook-secret': BANK_WEBHOOK_SECRET },
        payload: JSON.stringify({
          utr: extracted.utr || '',
          amount: extracted.amount || 0,
          rawText: body.slice(0, 500)
        })
      });

      const code = res.getResponseCode();
      Logger.log(`UTR ${extracted.utr} (₹${extracted.amount}): HTTP ${code} ${res.getContentText()}`);
      if (code >= 500) allOk = false;
    }

    if (allOk) thread.addLabel(label);
  }
}

function extractUtrAndAmount(text) {
  const beforeBal =
    String(text || '').split(/\b(?:avl\.?\s*bal|available\s+bal|clear\s+bal|total\s+bal|closing\s+bal)\b/i)[0] || text;
  const amtMatch = beforeBal.match(/(?:INR|Rs\.?|₹)\s*([0-9,]+(?:\.[0-9]{1,2})?)/i);
  const amount = amtMatch ? Number(amtMatch[1].replace(/,/g, '')) : 0;

  const refPatterns = [
    /(?:UTR|UPI\s*Ref(?:\s*No\.?)?|Ref(?:\s*No\.?)?|Reference\s*(?:No\.?|ID)?|Txn\s*(?:ID|Ref))\s*[:#-]?\s*([A-Z0-9]{10,22})/i,
    /\bUPI[:\/](?:CR\/|DR\/|P2[AM]\/)?([0-9]{12})\b/i,
    /\b([0-9]{12})\b/
  ];

  let utr = '';
  for (const pat of refPatterns) {
    const m = text.match(pat);
    if (m && m[1]) {
      utr = m[1].trim();
      break;
    }
  }
  return { utr, amount };
}
