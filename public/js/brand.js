window.TEDxBrand = (() => {
  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatINR(amount) {
    const num = Number(amount || 0);
    const hasPaise = Math.round(num * 100) % 100 !== 0;
    return (
      '₹' +
      num.toLocaleString('en-IN', {
        minimumFractionDigits: hasPaise ? 2 : 0,
        maximumFractionDigits: hasPaise ? 2 : 0
      })
    );
  }

  function renderLockup(eventCfg = {}) {
    const main = escapeHtml(eventCfg.brandMain || 'TED');
    const sup = escapeHtml(eventCfg.brandSup || 'x');
    const line1 = escapeHtml(eventCfg.chapterLine1 || 'CS Academy');
    const line2 = escapeHtml(eventCfg.chapterLine2 || 'Coimbatore');
    const youth = escapeHtml(eventCfg.chapterYouth !== undefined ? eventCfg.chapterYouth : 'Youth');
    return `
      <span class="tedx-lockup">
        <span class="tedx-wordmark">
          <span class="ted">${main}</span><span class="x-sup">${sup}</span>
        </span>
        <span class="tedx-chapter">
          <span class="line1">${line1}</span>
          ${
            line2 || youth
              ? `<span class="line2">${line2}${youth ? ` <strong class="youth-word">${youth}</strong>` : ''}</span>`
              : ''
          }
        </span>
      </span>
    `;
  }

  function statusBadge(status, checkedIn = false) {
    if (checkedIn) {
      return '<span class="status-pill status-CHECKED_IN">● Checked In</span>';
    }
    if (status === 'VERIFIED') {
      return '<span class="status-pill status-VERIFIED">✓ Verified Pass</span>';
    }
    if (status === 'REJECTED') {
      return '<span class="status-pill status-REJECTED">✕ Rejected</span>';
    }
    return '<span class="status-pill status-PENDING_VERIFICATION">◷ Pending Verification</span>';
  }

  function toast(message, type = 'info') {
    let stack = document.getElementById('toast-stack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'toast-stack';
      stack.className = 'toast-stack';
      document.body.appendChild(stack);
    }
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  async function copyText(text, label = 'Copied') {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${label}: ${text}`, 'success');
    } catch {
      toast('Copy failed — please select and copy manually.');
    }
  }

  function formatDateDisplay(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }

  return {
    escapeHtml,
    formatINR,
    renderLockup,
    statusBadge,
    toast,
    copyText,
    formatDateDisplay
  };
})();
