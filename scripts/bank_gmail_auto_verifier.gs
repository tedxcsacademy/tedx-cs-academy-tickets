/**
 * TEDx CS Academy Coimbatore — Free (₹0 Fee) Bank Credit Email Auto-Verifier
 *
 * Setup (2 minutes):
 * 1. On the teacher's Gmail: create ONE filter matching bank credit emails
 *    (e.g. from bank alert sender AND "credited" OR "UPI") and set it to
 *    Forward ONLY those alerts to tedxcsacademy@gmail.com.
 * 2. Sign in to https://script.google.com as tedxcsacademy@gmail.com -> New Project.
 * 3. Paste this entire script, set BANK_WEBHOOK_SECRET below (same secret as
 *    Cloudflare Worker secret BANK_WEBHOOK_SECRET), and save.
 * 4. Click Triggers (clock icon) -> Add Trigger:
 *    Function: checkBankCreditEmails | Event: Time-driven -> Minutes timer -> Every minute.
 */

const WEBHOOK_URL = 'https://tedxcs-academy.tedxcsacademy.workers.dev/api/webhooks/bank';
const BANK_WEBHOOK_SECRET = 'REPLACE_WITH_YOUR_SECRET';
const PROCESSED_LABEL = 'TEDx_Verified';

function checkBankCreditEmails() {
  let label = GmailApp.getUserLabelByName(PROCESSED_LABEL);
  if (!label) label = GmailApp.createLabel(PROCESSED_LABEL);

  // Search recent emails containing credit + UPI/IMPS/NEFT/UTR keywords not yet processed
  const query = `newer_than:2d -label:${PROCESSED_LABEL} (credited OR "received in your account") (UPI OR UTR OR IMPS OR NEFT OR Ref)`;
  const threads = GmailApp.search(query, 0, 25);

  for (const thread of threads) {
    const messages = thread.getMessages();
    let allOk = true;

    for (const msg of messages) {
      const body = `${msg.getSubject()} \n ${msg.getPlainBody()}`;
      const extracted = extractUtrAndAmount(body);
      if (!extracted.utr && !extracted.amount) continue;

      const res = UrlFetchApp.fetch(WEBHOOK_URL, {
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
  // Match INR / Rs. amount (e.g. INR 1,199.00 or Rs. 2398 or Rs 1199.00)
  const amtMatch = text.match(/(?:INR|Rs\.?|₹)\s*([0-9,]+(?:\.[0-9]{1,2})?)/i);
  const amount = amtMatch ? Number(amtMatch[1].replace(/,/g, '')) : 0;

  // Match 12-digit UPI UTR / Ref or NEFT/IMPS alphanumeric ref after UTR/Ref/UPI keywords
  const refPatterns = [
    /(?:UTR|UPI\s*Ref(?:\s*No\.?)?|Ref(?:\s*No\.?)?|Reference\s*(?:No\.?|ID)?|Txn\s*(?:ID|Ref))\s*[:#-]?\s*([A-Z0-9]{10,22})/i,
    /\bUPI\/(?:CR|DR)\/([0-9]{12})\b/i,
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
