window.BookingApp = (() => {
  const { escapeHtml, formatINR, renderLockup, statusBadge, toast, copyText } = window.TEDxBrand;
  const SB = window.TEDxSupabase;

  const MAX_TICKETS_PER_ACCOUNT = 5;
  // Post-event public recap & walkthrough mode (visible to everyone without signup)
  const POST_EVENT_RECAP = true;
  // Flip FORCE_SOLD_OUT = true (or enable "Sold Out Mode" in Admin Settings) once the final pass sells
  const FORCE_SOLD_OUT = true;
  const HOLD_DURATION_MS = 15 * 60 * 1000;
  const BOOKING_DRAFT_PREFIX = 'tedx_booking_draft_v1_';
  const BOOKING_DRAFT_MAX_AGE_MS = HOLD_DURATION_MS;
  const RECENT_PAISE_PREFIX = 'tedx_recent_paise_v1_';
  const RECENT_PAISE_TTL_MS = 24 * 60 * 60 * 1000;
  let config = null;
  let currentUser = null;
  let userBookedCount = 0;
  let currentStep = 1;
  let selectedTierId = null;
  let quantity = 1;
  let attendeesDraft = [];
  let qrMode = 'static';
  let screenshotFile = null;
  let countdownInterval = null;
  let lockedBaseTotal = null;
  let lockedPaiseOffset = null;
  let lockedPayableAmount = null;
  let lockedHoldExpiresAt = null;
  let draftStartedAt = null;
  let lastExcludedPaise = null;
  let paiseHoldTimer = null;
  let paymentSessionExpired = false;
  let submitInFlight = false;
  let restoredForUserId = null;
  let restoringDraft = false;

  function getDraftStorageKey(userId = currentUser?.id) {
    return userId ? `${BOOKING_DRAFT_PREFIX}${userId}` : '';
  }

  function getRecentPaiseStorageKey(userId = currentUser?.id) {
    return userId ? `${RECENT_PAISE_PREFIX}${userId}` : '';
  }

  function readRecentPaiseList(userId = currentUser?.id) {
    try {
      const key = getRecentPaiseStorageKey(userId);
      if (!key) return [];
      const raw = localStorage.getItem(key);
      if (!raw) return [];
      const list = JSON.parse(raw);
      if (!Array.isArray(list)) return [];
      const cutoff = Date.now() - RECENT_PAISE_TTL_MS;
      return list.filter(
        (item) =>
          item &&
          Number.isFinite(Number(item.baseTotal)) &&
          Number(item.paise) >= 1 &&
          Number(item.paise) <= 99 &&
          Number(item.at) >= cutoff
      );
    } catch {
      return [];
    }
  }

  function getRecentPaiseSet(baseTotal, userId = currentUser?.id) {
    const base = Math.floor(Number(baseTotal || 0));
    const set = new Set();
    for (const item of readRecentPaiseList(userId)) {
      if (Math.floor(Number(item.baseTotal)) === base) {
        set.add(Number(item.paise));
      }
    }
    if (lastExcludedPaise && Number(lastExcludedPaise.baseTotal) === base && Number(lastExcludedPaise.paise) >= 1) {
      set.add(Number(lastExcludedPaise.paise));
    }
    return set;
  }

  function rememberPaiseOffset(baseTotal, paise, userId = currentUser?.id) {
    const base = Math.floor(Number(baseTotal || 0));
    const offset = Number(paise || 0);
    if (base <= 0 || offset < 1 || offset > 99) return;
    lastExcludedPaise = { baseTotal: base, paise: offset };
    try {
      const key = getRecentPaiseStorageKey(userId);
      if (!key) return;
      const filtered = readRecentPaiseList(userId).filter(
        (item) => !(Math.floor(Number(item.baseTotal)) === base && Number(item.paise) === offset)
      );
      filtered.push({ baseTotal: base, paise: offset, at: Date.now() });
      localStorage.setItem(key, JSON.stringify(filtered.slice(-80)));
    } catch {
      // Ignore storage quota errors
    }
  }

  function saveBookingDraft() {
    if (restoringDraft || !currentUser?.id) return;
    try {
      if (currentStep === 2 || currentStep === 3) {
        syncAttendeesDraft();
      }
      const key = getDraftStorageKey(currentUser.id);
      if (!key) return;
      if (!draftStartedAt) draftStartedAt = Date.now();
      const utrEl = document.getElementById('pay-utr');
      const dateEl = document.getElementById('pay-date');
      const noteEl = document.getElementById('pay-note');
      const hasActiveHold = lockedHoldExpiresAt && Number(lockedHoldExpiresAt) > Date.now();
      const expiresAt = hasActiveHold
        ? Number(lockedHoldExpiresAt)
        : draftStartedAt + BOOKING_DRAFT_MAX_AGE_MS;
      const payload = {
        startedAt: draftStartedAt,
        savedAt: Date.now(),
        expiresAt,
        selectedTierId,
        quantity,
        currentStep,
        attendeesDraft,
        payUtr: utrEl ? utrEl.value : '',
        payDate: dateEl ? dateEl.value : '',
        payNote: noteEl ? noteEl.value : '',
        lockedBaseTotal,
        lockedPaiseOffset,
        lockedPayableAmount,
        lockedHoldExpiresAt
      };
      localStorage.setItem(key, JSON.stringify(payload));
    } catch {
      // Ignore storage quota / private-browsing errors
    }
  }

  function clearBookingDraft(userId = currentUser?.id) {
    draftStartedAt = null;
    try {
      const key = getDraftStorageKey(userId);
      if (key) localStorage.removeItem(key);
    } catch {}
  }

  function readBookingDraft(userId) {
    try {
      const key = getDraftStorageKey(userId);
      if (!key) return null;
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const holdExp = Number(parsed.lockedHoldExpiresAt || 0);
      const startedAt = Number(parsed.startedAt || parsed.savedAt || 0);
      const effectiveExpiresAt = Number(
        parsed.expiresAt ||
          (holdExp > 0 ? holdExp : startedAt ? startedAt + BOOKING_DRAFT_MAX_AGE_MS : 0)
      );
      if (!effectiveExpiresAt || Date.now() >= effectiveExpiresAt) {
        if (parsed.lockedBaseTotal && parsed.lockedPaiseOffset) {
          rememberPaiseOffset(parsed.lockedBaseTotal, parsed.lockedPaiseOffset, userId);
        }
        localStorage.removeItem(key);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  async function restoreBookingDraftOnLogin(user) {
    await refreshAccountTicketCount(user);
    if (!currentUser || currentUser.id !== user.id) return;
    const shell = document.getElementById('booking-shell');
    if (shell && shell.style.display === 'none') return;
    const draft = readBookingDraft(user.id);
    if (!draft) return;

    const remainingAllowed = Math.max(0, MAX_TICKETS_PER_ACCOUNT - userBookedCount);
    if (remainingAllowed <= 0) {
      clearBookingDraft(user.id);
      return;
    }

    restoringDraft = true;
    try {
      draftStartedAt = Number(draft.startedAt || draft.savedAt || Date.now());
      if (draft.selectedTierId) {
        const candidate = (config?.tiers || []).find((t) => t.id === draft.selectedTierId);
        if (candidate && getTierWindowState(candidate).open) {
          selectedTierId = candidate.id;
          renderTiers();
          const tierSel = document.getElementById('step1-tier');
          if (tierSel) tierSel.value = selectedTierId;
        }
      }

      const selTier = getSelectedTier();
      const maxBySeats = selTier ? Math.max(1, Number(selTier.remaining || 1)) : remainingAllowed;
      const clampedQty = Math.min(Math.max(1, Number(draft.quantity) || 1), remainingAllowed, maxBySeats);
      quantity = clampedQty;
      const qtySel = document.getElementById('step1-qty');
      if (qtySel) qtySel.value = String(quantity);
      updateQtyControlForAccount();

      if (Array.isArray(draft.attendeesDraft) && draft.attendeesDraft.length > 0) {
        attendeesDraft = draft.attendeesDraft.map((a) => ({ ...(a || {}) }));
        syncAttendeesDraft();
      }

      const utrEl = document.getElementById('pay-utr');
      const dateEl = document.getElementById('pay-date');
      const noteEl = document.getElementById('pay-note');
      if (utrEl && typeof draft.payUtr === 'string') utrEl.value = draft.payUtr;
      if (dateEl && typeof draft.payDate === 'string' && draft.payDate) dateEl.value = draft.payDate;
      if (noteEl && typeof draft.payNote === 'string') noteEl.value = draft.payNote;

      if (
        draft.lockedBaseTotal &&
        draft.lockedPaiseOffset &&
        draft.lockedHoldExpiresAt &&
        Date.now() < Number(draft.lockedHoldExpiresAt)
      ) {
        lockedBaseTotal = Number(draft.lockedBaseTotal);
        lockedPaiseOffset = Number(draft.lockedPaiseOffset);
        lockedPayableAmount = draft.lockedPayableAmount
          ? Number(Number(draft.lockedPayableAmount).toFixed(2))
          : Number((lockedBaseTotal + lockedPaiseOffset / 100).toFixed(2));
        lockedHoldExpiresAt = Number(draft.lockedHoldExpiresAt);
        startPaiseHoldTimer();
        updateActiveHoldBanner();
      } else {
        lockedBaseTotal = null;
        lockedPaiseOffset = null;
        lockedPayableAmount = null;
        lockedHoldExpiresAt = null;
        if (draft.lockedBaseTotal && draft.lockedPaiseOffset) {
          rememberPaiseOffset(draft.lockedBaseTotal, draft.lockedPaiseOffset, user.id);
        }
      }

      const targetStep = Number(draft.currentStep || 1);
      if (targetStep === 2 && selTier && getTierWindowState(selTier).open) {
        goStep(2);
        toast('Restored your saved attendee details.', 'success');
      } else if (targetStep === 3 && selTier && getTierWindowState(selTier).open) {
        renderAttendeeForms();
        if (validateStep2({ silent: true })) {
          goStep(3);
          toast('Restored your checkout progress & reserved amount.', 'success');
        } else {
          goStep(2);
        }
      }
    } finally {
      restoringDraft = false;
      saveBookingDraft();
    }
  }

  const CATEGORY_OPTIONS = [
    'CS Academy Student',
    'External Student (School / College)',
    'General Guest / Professional'
  ];

  const DEFAULT_TIER_WINDOWS = {
    'early-bird': {
      saleStart: '2026-12-06T00:00:00+05:30',
      saleEnd: '2026-12-12T23:59:59+05:30',
      windowLabel: 'Dec 6 – Dec 12'
    },
    standard: {
      saleStart: '2026-12-13T00:00:00+05:30',
      saleEnd: '2026-12-17T23:59:59+05:30',
      windowLabel: 'Dec 13 – Dec 17'
    }
  };

  function applyTierWindows(tiers) {
    return (tiers || []).map((t) => {
      const def = DEFAULT_TIER_WINDOWS[t.id] || {};
      return {
        ...t,
        saleStart: t.saleStart || def.saleStart || null,
        saleEnd: t.saleEnd || def.saleEnd || null,
        windowLabel: t.windowLabel || def.windowLabel || ''
      };
    });
  }

  function getTierWindowState(t, nowMs = Date.now()) {
    if (!t) return { state: 'CLOSED', open: false, label: 'Unavailable' };
    if (t.saleStart) {
      const startMs = Date.parse(t.saleStart);
      if (!Number.isNaN(startMs) && nowMs < startMs) {
        const dStr = new Date(startMs).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
        return { state: 'UPCOMING', open: false, label: `Opens ${dStr}` };
      }
    }
    if (t.saleEnd) {
      const endMs = Date.parse(t.saleEnd);
      if (!Number.isNaN(endMs) && nowMs > endMs) {
        return { state: 'ENDED', open: false, label: 'Ended' };
      }
    }
    if (Number(t.remaining || 0) <= 0) {
      return { state: 'SOLD_OUT', open: false, label: 'Sold Out' };
    }
    const fillingFast = Number(t.remaining || 0) <= 25;
    return {
      state: 'OPEN',
      open: true,
      fillingFast,
      label: fillingFast ? 'Filling Fast' : 'Available Now'
    };
  }

  async function loadConfigFromSupabaseOrApi() {
    try {
      const [{ data: rows, error }, { data: countRows }] = await Promise.all([
        SB.client.from('settings').select('key, value'),
        SB.client.rpc('get_tier_counts')
      ]);

      if (error || !rows || rows.length === 0) {
        throw new Error('Supabase tables not seeded yet; using API fallback');
      }

      const map = {};
      for (const r of rows) map[r.key] = r.value;
      const counts = {};
      for (const c of countRows || []) counts[c.tier_id] = Number(c.booked_count || 0);

      const event = map.event || {};
      const bank = map.bank || {};
      const tiers = applyTierWindows(map.tiers || []);
      const outroom = map.outroom || { enabled: false, eventUrl: '' };

      const totalCapacity = Number(event.totalCapacity || 100);
      const nowMs = Date.now();
      const effectiveCounts = {};
      for (const t of tiers) {
        const raw = Number(counts[t.id] || 0);
        // Protect public pass availability if legacy meal/hostel batches inflated an ended tier beyond totalCapacity
        const isEnded = t.saleEnd && nowMs > new Date(t.saleEnd).getTime();
        effectiveCounts[t.id] = isEnded && raw > totalCapacity ? Math.min(raw, Math.floor(totalCapacity * 0.5)) : raw;
      }
      const totalBooked = Object.values(effectiveCounts).reduce((s, n) => s + n, 0);
      const remainingTotal = Math.max(0, totalCapacity - totalBooked);

      return {
        source: 'supabase',
        event,
        bank: {
          ...bank,
          customQrUrl: bank.customQrPath || ''
        },
        outroom,
        tiers: tiers.map((t) => {
          const sold = effectiveCounts[t.id] ?? (counts[t.id] || 0);
          const tierRem = Math.max(0, Number(t.quota || 0) - sold);
          return { ...t, sold, remaining: Math.min(tierRem, remainingTotal) };
        }),
        stats: { totalCapacity, totalBooked, remainingTotal }
      };
    } catch {
      const res = await fetch('/api/config');
      const fallback = await res.json();
      return {
        source: 'api',
        outroom: { enabled: false, eventUrl: '' },
        ...fallback,
        tiers: applyTierWindows(fallback.tiers || [])
      };
    }
  }

  async function init() {
    try {
      const sessionPromise = SB.getSession();
      const configPromise = loadConfigFromSupabaseOrApi();
      checkSceeneReturnParam();

      SB.client.auth.onAuthStateChange((event, nextSession) => {
        if (event === 'INITIAL_SESSION') return;
        applyAuthState(nextSession?.user || null);
        if (event === 'SIGNED_IN' && nextSession?.user && !pendingSceeneRedirect) {
          openGuidelinesModal();
        }
      });

      const [initialSession, loadedConfig] = await Promise.all([sessionPromise, configPromise]);
      config = loadedConfig;
      renderEventMeta();
      renderTiers();

      const bookingShell = document.getElementById('booking-shell');
      if (bookingShell && bookingShell.style.display !== 'none') {
        initStep1Controls();
      }

      applyAuthState(initialSession?.user || null);
      initDropzone();
      setDefaultPayDate();
      for (const id of ['pay-utr', 'pay-date', 'pay-note']) {
        const el = document.getElementById(id);
        if (el) {
          el.addEventListener('input', () => {
            if (id === 'pay-note') {
              const trimmed = el.value.trim();
              if (trimmed.length >= 2) {
                el.classList.remove('is-invalid');
                const noteErrEl = document.getElementById('err-pay-note');
                if (noteErrEl) {
                  noteErrEl.textContent = 'Required so organizers can match your UPI transfer if needed';
                  noteErrEl.className = 'field-msg';
                }
              }
            }
            saveBookingDraft();
          });
          el.addEventListener('change', () => saveBookingDraft());
        }
      }

      const handleWakeup = () => {
        if (lockedHoldExpiresAt && !paymentSessionExpired) {
          tickHoldTimer();
        }
      };
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') handleWakeup();
      });
      window.addEventListener('focus', handleWakeup);
      window.addEventListener('pageshow', handleWakeup);

      const regModal = document.getElementById('register-auth-modal');
      if (regModal && !regModal.dataset.bound) {
        regModal.dataset.bound = '1';
        regModal.addEventListener('click', (e) => {
          if (e.target.id === 'register-auth-modal') closeRegisterAuthModal();
        });
      }
      const guideModal = document.getElementById('guidelines-notice-modal');
      if (guideModal && !guideModal.dataset.bound) {
        guideModal.dataset.bound = '1';
        guideModal.addEventListener('click', (e) => {
          if (e.target.id === 'guidelines-notice-modal') closeGuidelinesModal();
        });
      }
      const wtModal = document.getElementById('walkthrough-video-modal');
      if (wtModal && !wtModal.dataset.bound) {
        wtModal.dataset.bound = '1';
        wtModal.addEventListener('click', (e) => {
          if (e.target.id === 'walkthrough-video-modal') closeWalkthroughModal();
        });
      }
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          if (document.getElementById('register-auth-modal')?.classList.contains('open')) {
            closeRegisterAuthModal();
          }
          if (document.getElementById('guidelines-notice-modal')?.classList.contains('open')) {
            closeGuidelinesModal();
          }
          if (document.getElementById('walkthrough-video-modal')?.classList.contains('open')) {
            closeWalkthroughModal();
          }
        }
      });
    } catch (err) {
      toast('Could not load event configuration.');
    }
  }

  const SCEENE_CHECKOUT_URL = 'https://sceene.in/tedx-cs-academy-tickets';
  const CONTINUE_SCEENE_KEY = 'tedx_continue_sceene_ts';
  let userVerifiedPaidCount = 0;
  let verifiedAccountTickets = [];
  let verifiedAccountReady = false;
  let pendingSceeneRedirect = false;

  function isUserAlreadyRegistered() {
    return userVerifiedPaidCount > 0;
  }

  function isSoldOutPreview() {
    try {
      return new URLSearchParams(window.location.search).get('preview_soldout') === '1';
    } catch {
      return false;
    }
  }

  function isEventSoldOut() {
    if (FORCE_SOLD_OUT || isSoldOutPreview()) return true;
    if (config?.event?.soldOut === true) return true;
    if (config?.stats && Number(config.stats.remainingTotal) <= 0) return true;
    return false;
  }

  function applySoldOutUi() {
    if (POST_EVENT_RECAP) return;
    const soldOut = isEventSoldOut();
    const registered = isUserAlreadyRegistered();
    const navBook = document.getElementById('nav-book-link');
    const heroActions = document.getElementById('hero-actions-register');
    const sceeneCard = document.getElementById('sceene-register-card');
    const footerBook = document.getElementById('footer-book-link') || document.querySelector('footer a[href*="sceene.in"]');

    if (navBook) {
      if (!navBook.dataset.origText) navBook.dataset.origText = navBook.textContent;
      if (soldOut && !registered) {
        navBook.textContent = 'Sold Out';
        navBook.classList.add('is-sold-out');
        navBook.setAttribute('aria-disabled', 'true');
      } else {
        navBook.textContent = navBook.dataset.origText;
        navBook.classList.remove('is-sold-out');
        navBook.removeAttribute('aria-disabled');
      }
    }

    if (footerBook) {
      if (!footerBook.dataset.origText) footerBook.dataset.origText = footerBook.textContent;
      if (soldOut && !registered) {
        footerBook.textContent = 'Registration Sold Out';
        footerBook.style.opacity = '0.65';
      } else {
        footerBook.textContent = footerBook.dataset.origText;
        footerBook.style.opacity = '';
      }
    }

    if (heroActions && !registered) {
      if (!heroActions.dataset.origHtml) heroActions.dataset.origHtml = heroActions.innerHTML;
      if (soldOut) {
        heroActions.innerHTML = `
          <button type="button" class="btn-soldout" disabled aria-disabled="true">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
            Passes Sold Out
          </button>
          <a href="/ticket" class="btn btn-secondary">
            View My E-Ticket →
          </a>
        `;
      } else {
        heroActions.innerHTML = heroActions.dataset.origHtml;
      }
    }

    if (sceeneCard && !registered) {
      if (!sceeneCard.dataset.origHtml) sceeneCard.dataset.origHtml = sceeneCard.innerHTML;
      if (soldOut) {
        sceeneCard.classList.add('is-sold-out');
        sceeneCard.innerHTML = `
          <span class="tier-badge" style="margin:0 auto 12px;background:rgba(239,68,68,0.18);color:#fca5a5;">REGISTRATION CLOSED • 100% CAPACITY</span>
          <h3 style="margin:0 0 8px;font-size:1.55rem;font-weight:900;color:#ffffff;">Thank You — All Passes Are Sold Out!</h3>
          <p style="margin:0 auto 18px;font-size:0.92rem;color:var(--text-secondary);max-width:540px;line-height:1.55;">
            All seats for <strong>TEDx CS Academy Coimbatore Youth ("What If?")</strong> on Friday, December 18, 2026 have been claimed. Already have a pass? Access your official QR E-Ticket below.
          </p>
          <div class="sceene-perks-chips">
            <span>100% Capacity Reached</span>
            <span>Doors Open 08:15 AM IST</span>
            <span>CS Hall, Coimbatore</span>
          </div>
          <div class="sceene-cta-wrap" style="flex-direction:row;justify-content:center;flex-wrap:wrap;">
            <button type="button" class="btn-soldout" disabled aria-disabled="true">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
              Sold Out — Registration Closed
            </button>
            <a href="/ticket" class="btn btn-primary" style="min-width:210px;justify-content:center;">
              View My E-Ticket →
            </a>
          </div>
          <p style="margin:14px 0 0;font-size:0.76rem;color:var(--text-muted);">
            Online registration is closed. Please carry your QR E-Ticket &amp; valid ID at the venue desk.
          </p>
        `;
      } else {
        sceeneCard.classList.remove('is-sold-out');
        sceeneCard.innerHTML = sceeneCard.dataset.origHtml;
      }
    }
  }

  function applySceeneRegisteredUi() {
    if (POST_EVENT_RECAP) {
      const heroRegState = document.getElementById('hero-registered-state');
      const heroRegEmail = document.getElementById('hero-reg-email');
      const heroRegDetails = document.getElementById('hero-reg-details');
      const registered = isUserAlreadyRegistered();
      if (heroRegState) heroRegState.style.display = registered ? 'inline-flex' : 'none';
      if (heroRegEmail && registered) heroRegEmail.textContent = currentUser?.email || '';
      if (heroRegDetails && registered) {
        const countLabel = `${userVerifiedPaidCount} pass${userVerifiedPaidCount === 1 ? '' : 'es'}`;
        heroRegDetails.textContent = `${countLabel} recorded for Dec 18, 2026`;
      }
      return;
    }
    const registered = isUserAlreadyRegistered();
    const navBook = document.getElementById('nav-book-link');
    const heroActions = document.getElementById('hero-actions-register');
    const heroRegState = document.getElementById('hero-registered-state');
    const heroRegEmail = document.getElementById('hero-reg-email');
    const heroRegDetails = document.getElementById('hero-reg-details');
    const bookSection = document.getElementById('book');
    const footerBook = document.getElementById('footer-book-link') || document.querySelector('footer a[href*="sceene.in"]');

    if (navBook) navBook.style.display = registered ? 'none' : '';
    if (heroActions) heroActions.style.display = registered ? 'none' : 'flex';
    if (heroRegState) heroRegState.style.display = registered ? 'inline-flex' : 'none';
    if (heroRegEmail && registered) {
      heroRegEmail.textContent = currentUser?.email || '';
    }
    if (heroRegDetails && registered) {
      const first = verifiedAccountTickets[0];
      const tierLabel = first?.tier_name ? `${first.tier_name} • ` : '';
      const countLabel = `${userVerifiedPaidCount} pass${userVerifiedPaidCount === 1 ? '' : 'es'}`;
      heroRegDetails.textContent = `${tierLabel}${countLabel} confirmed on tedxcsacademy.com`;
    }
    if (bookSection) bookSection.style.display = registered ? 'none' : '';
    if (footerBook) footerBook.style.display = registered ? 'none' : '';
    applySoldOutUi();
    if (config) renderTiers();
  }

  function clearPendingSceeneRedirect() {
    pendingSceeneRedirect = false;
    try {
      localStorage.removeItem(CONTINUE_SCEENE_KEY);
      const url = new URL(window.location.href);
      if (url.searchParams.has('continue_sceene')) {
        url.searchParams.delete('continue_sceene');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } catch {
      // ignore history errors
    }
  }

  function checkSceeneReturnParam() {
    try {
      const url = new URL(window.location.href);
      const fromParam = url.searchParams.get('continue_sceene') === '1';
      let fromStorage = false;
      const rawTs = Number(localStorage.getItem(CONTINUE_SCEENE_KEY) || 0);
      if (rawTs > 0 && Date.now() - rawTs < 10 * 60 * 1000) {
        fromStorage = true;
      } else if (rawTs > 0) {
        localStorage.removeItem(CONTINUE_SCEENE_KEY);
      }
      if (fromParam || fromStorage) {
        pendingSceeneRedirect = true;
      }
    } catch {
      // ignore
    }
    applySceeneRegisteredUi();
  }

  function startGoogleLoginForSceene() {
    try {
      localStorage.setItem(CONTINUE_SCEENE_KEY, String(Date.now()));
    } catch {
      // ignore storage failure
    }
    SB.signInWithGoogle('/?continue_sceene=1');
  }

  function openRegisterAuthModal() {
    const modal = document.getElementById('register-auth-modal');
    if (!modal) {
      startGoogleLoginForSceene();
      return;
    }
    const wrap = document.getElementById('register-modal-google-wrap');
    if (wrap) {
      wrap.innerHTML = `
        <button type="button" class="btn-google-auth" style="width:100%;justify-content:center;" onclick="window.BookingApp.startGoogleLoginForSceene()">
          ${SB.GOOGLE_LOGO_SVG}
          <span>Continue with Google to Register</span>
        </button>
      `;
    }
    const inAppBox = document.getElementById('register-modal-inapp-alert');
    if (inAppBox) {
      if (isEmbeddedInAppBrowser()) {
        inAppBox.style.display = 'block';
        const extBtn = document.getElementById('register-modal-ext-btn');
        const copyBtn = document.getElementById('register-modal-copy-btn');
        const targetUrl = `${window.location.origin}/`;
        if (extBtn) {
          if (/Android/i.test(navigator.userAgent || '')) {
            extBtn.href = `intent://${targetUrl.replace(/^https?:\/\//i, '')}#Intent;scheme=https;package=com.android.chrome;end`;
            extBtn.style.display = 'inline-flex';
          } else {
            extBtn.style.display = 'none';
          }
        }
        if (copyBtn && !copyBtn.dataset.bound) {
          copyBtn.dataset.bound = '1';
          copyBtn.addEventListener('click', () => copyText(targetUrl, 'Copied link — paste in Chrome or Safari'));
        }
      } else {
        inAppBox.style.display = 'none';
      }
    }
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  }

  const GUIDELINES_HIDE_FOREVER_KEY = 'tedx_guidelines_hide_forever_v1';

  function isGuidelinesHiddenForever() {
    try {
      return window.localStorage?.getItem(GUIDELINES_HIDE_FOREVER_KEY) === '1';
    } catch {
      return false;
    }
  }

  function openGuidelinesModal(force = false) {
    if (POST_EVENT_RECAP && !force) return;
    if (!force && isGuidelinesHiddenForever()) return;
    const modal = document.getElementById('guidelines-notice-modal');
    const regModal = document.getElementById('register-auth-modal');
    if (!modal || regModal?.classList.contains('open')) return;
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeGuidelinesModal(dontShowAgain = false) {
    const modal = document.getElementById('guidelines-notice-modal');
    if (modal) {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
    }
    if (dontShowAgain) {
      try {
        window.localStorage?.setItem(GUIDELINES_HIDE_FOREVER_KEY, '1');
      } catch {
        // ignore storage errors
      }
    }
  }

  function openWalkthroughModal() {
    const modal = document.getElementById('walkthrough-video-modal');
    const player = document.getElementById('walkthrough-modal-player');
    if (!modal) return;
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    if (player) {
      player.currentTime = 0;
      player.play().catch(() => {});
    }
  }

  function closeWalkthroughModal() {
    const modal = document.getElementById('walkthrough-video-modal');
    const player = document.getElementById('walkthrough-modal-player');
    if (player) {
      try {
        player.pause();
      } catch {
        // ignore media pause issues
      }
    }
    if (modal) {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
    }
  }

  function closeRegisterAuthModal() {
    const modal = document.getElementById('register-auth-modal');
    if (!modal) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }

  async function _proceedSignedInRegister() {
    if (!verifiedAccountReady && currentUser) {
      await refreshAccountTicketCount(currentUser);
    }
    if (isUserAlreadyRegistered()) {
      toast('Your account is already registered!', 'success');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    window.location.href = SCEENE_CHECKOUT_URL;
  }

  function handleRegisterClick(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    if (isEventSoldOut() && !isUserAlreadyRegistered()) {
      toast('All passes are now sold out! Already registered? Tap View My E-Ticket.');
      return false;
    }
    if (!currentUser) {
      openRegisterAuthModal();
      return false;
    }
    _proceedSignedInRegister();
    return false;
  }

  /** Match ticket ownership strictly: by attendee email, or self-booked non-batch user_id. */
  function isTicketOwnedByAccount(t, userEmail) {
    const acctEmail = String(userEmail || '').trim().toLowerCase();
    const ticketEmail = String(t?.email || '').trim().toLowerCase();
    const ref = String(t?.booking_ref || '').toUpperCase();
    const tid = String(t?.ticket_id || '').toUpperCase();
    const rs = String(t?.referral_source || '').toLowerCase();
    const tierId = String(t?.tier_id || '').toLowerCase();
    const isMealCoupon =
      ref.startsWith('TEDX-LN-') ||
      ref.startsWith('TEDX-SN-') ||
      tid.startsWith('TEDXLUNCH') ||
      tid.startsWith('TEDXSNACK') ||
      tierId === 'lunch-coupon' ||
      tierId === 'snack-coupon' ||
      rs.includes('lunch') ||
      rs.includes('snack');
    if (isMealCoupon) return false;
    if (acctEmail && ticketEmail && ticketEmail === acctEmail) return true;
    const isAdminIssuedBatch =
      ref.startsWith('TEDX-SC-') ||
      ref.startsWith('SC-') ||
      ref.startsWith('TEDX-HS-') ||
      tierId === 'hostel-pass' ||
      rs.includes('sceene') ||
      rs.includes('hostel');
    return !isAdminIssuedBatch;
  }

  async function refreshAccountTicketCount(user) {
    if (!user) {
      userBookedCount = 0;
      userVerifiedPaidCount = 0;
      verifiedAccountTickets = [];
      verifiedAccountReady = false;
      applySceeneRegisteredUi();
      updateQtyControlForAccount();
      return;
    }
    try {
      const userEmail = String(user.email || '').trim().toLowerCase();
      let verifiedCount = 0;
      let totalOwned = 0;
      verifiedAccountTickets = [];

      // 1. Check Worker verified-status endpoint (strict attendee email OR self-booked ticket)
      try {
        const session = await SB.getSession();
        const token = session?.access_token;
        if (token) {
          const res = await fetch('/api/me/verified-status', {
            headers: { Authorization: `Bearer ${token}` }
          });
          if (res.ok) {
            const out = await res.json();
            const matched = Array.isArray(out.tickets)
              ? out.tickets.filter((t) => isTicketOwnedByAccount(t, userEmail))
              : [];
            verifiedCount = matched.length;
            verifiedAccountTickets = matched;
          }
        }
      } catch {
        // fallback cleanly to Supabase RLS query below
      }

      // 1b. Also check SECURITY DEFINER RPC get_my_verified_tickets (filtered strictly by ownership)
      if (verifiedCount === 0) {
        try {
          const { data: rpcTickets, error: rpcErr } = await SB.client.rpc('get_my_verified_tickets');
          if (!rpcErr && Array.isArray(rpcTickets)) {
            const matched = rpcTickets.filter((t) => isTicketOwnedByAccount(t, userEmail));
            if (matched.length > 0) {
              verifiedCount = matched.length;
              verifiedAccountTickets = matched;
            }
          }
        } catch {
          // ignore if RPC not applied yet
        }
      }

      // 2. Direct Supabase query for user's own non-admin-batch tickets or matching email
      const { data: ownRows, error: ownErr } = await SB.client
        .from('tickets')
        .select('id, ticket_id, full_name, tier_name, booking_ref, email, referral_source, status')
        .eq('user_id', user.id)
        .in('status', ['PENDING_VERIFICATION', 'VERIFIED']);

      if (!ownErr && Array.isArray(ownRows)) {
        const owned = ownRows.filter((t) => isTicketOwnedByAccount(t, userEmail));
        const ownVerified = owned.filter((t) => t.status === 'VERIFIED');
        totalOwned = owned.length;
        if (ownVerified.length > verifiedCount) {
          verifiedCount = ownVerified.length;
          verifiedAccountTickets = ownVerified;
        }
      }

      userBookedCount = Math.max(totalOwned, verifiedCount);
      userVerifiedPaidCount = verifiedCount;

      const callout = document.getElementById('my-tickets-callout');
      const calloutBtn = document.getElementById('callout-my-tickets-link');
      const calloutText = document.getElementById('callout-my-tickets-text');
      if (callout) {
        callout.style.display = 'none';
      }
      if (calloutText && userVerifiedPaidCount > 0) {
        calloutText.textContent = `Verified payment confirmed (${userVerifiedPaidCount} pass${userVerifiedPaidCount === 1 ? '' : 'es'}).`;
      }
      if (calloutBtn && userVerifiedPaidCount > 0) {
        calloutBtn.textContent = `✓ Payment Verified (${userVerifiedPaidCount})`;
      }
    } catch {
      userBookedCount = 0;
      userVerifiedPaidCount = 0;
      verifiedAccountTickets = [];
    }
    verifiedAccountReady = true;
    applySceeneRegisteredUi();
    updateQtyControlForAccount();
  }

  function updateQtyControlForAccount() {
    const qtySelect = document.getElementById('step1-qty');
    const pillsWrap = document.getElementById('step1-qty-pills');
    const capPill = document.getElementById('step1-qty-cap-pill');
    const qtyHelper = document.getElementById('step1-qty-helper');
    const notice = document.getElementById('account-limit-notice');
    if (!qtySelect) return;

    const remainingAllowed = Math.max(0, MAX_TICKETS_PER_ACCOUNT - userBookedCount);
    if (remainingAllowed === 0) {
      qtySelect.innerHTML = '<option value="0" disabled selected>Limit Reached (5 / 5 booked)</option>';
      qtySelect.disabled = true;
      quantity = 0;
      if (capPill) capPill.textContent = '5 / 5 booked';
      if (qtyHelper) qtyHelper.textContent = 'Account limit reached (max 5 passes per Google account).';
      if (notice) {
        notice.style.display = 'block';
        notice.style.background = 'var(--crimson-bg)';
        notice.style.border = '1px solid rgba(239,68,68,0.4)';
        notice.style.color = '#fca5a5';
        notice.innerHTML = `You have already booked the maximum of <strong>${MAX_TICKETS_PER_ACCOUNT} tickets</strong> on this Google account. <a href="/ticket" style="color:#fff;text-decoration:underline;font-weight:700;">View My E-Tickets →</a>`;
      }
    } else {
      qtySelect.disabled = false;
      qtySelect.innerHTML = Array.from({ length: remainingAllowed }, (_, i) => {
        const n = i + 1;
        return `<option value="${n}">${n} ${n === 1 ? 'Ticket' : 'Tickets'}</option>`;
      }).join('');
      if (quantity < 1 || quantity > remainingAllowed) quantity = 1;
      qtySelect.value = String(quantity);
      if (capPill) {
        capPill.textContent = userBookedCount > 0 ? `${remainingAllowed} more allowed` : 'Max 5 per account';
      }
      if (qtyHelper) {
        qtyHelper.textContent =
          quantity === 1
            ? 'Booking 1 pass — you can select up to 5 seats in one checkout.'
            : `Booking ${quantity} passes together with one UPI transfer.`;
      }

      if (notice) {
        if (userBookedCount > 0) {
          notice.style.display = 'block';
          notice.style.background = 'var(--amber-bg)';
          notice.style.border = '1px solid rgba(245,158,11,0.35)';
          notice.style.color = '#fbbf24';
          notice.innerHTML = `You have <strong>${userBookedCount}</strong> ticket(s) on this account. You can book up to <strong>${remainingAllowed}</strong> more (max ${MAX_TICKETS_PER_ACCOUNT} per account).`;
        } else {
          notice.style.display = 'none';
        }
      }
    }

    if (pillsWrap) {
      pillsWrap.querySelectorAll('.qty-pill').forEach((btn) => {
        const n = Number(btn.dataset.qty);
        const allowed = n <= remainingAllowed && remainingAllowed > 0;
        btn.disabled = !allowed;
        btn.classList.toggle('active', allowed && n === quantity);
      });
    }
    updateStep1Summary();
  }

  function setQuantity(n) {
    const remainingAllowed = Math.max(0, MAX_TICKETS_PER_ACCOUNT - userBookedCount);
    const target = Number(n);
    if (!Number.isFinite(target) || target < 1 || target > remainingAllowed) return;
    if (target !== quantity) {
      releasePaiseHold();
    }
    quantity = target;
    const qtySelect = document.getElementById('step1-qty');
    if (qtySelect) qtySelect.value = String(quantity);
    updateQtyControlForAccount();
    saveBookingDraft();
  }

  function isEmbeddedInAppBrowser() {
    const ua = navigator.userAgent || '';
    if (/Teams\/|FBAN|FBAV|Instagram|Line\/|MicroMessenger|Snapchat|LinkedInApp|;\s*wv\)/i.test(ua)) {
      return true;
    }
    const isIOS = /iPhone|iPad|iPod/i.test(ua);
    const isWebKit = /AppleWebKit/i.test(ua);
    const hasSafari = /Safari/i.test(ua);
    const isAltIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
    return Boolean(isIOS && isWebKit && !hasSafari && !isAltIosBrowser);
  }

  function setupInAppBrowserHint() {
    const box = document.getElementById('inapp-browser-alert');
    if (!box) return;
    if (!isEmbeddedInAppBrowser()) {
      box.style.display = 'none';
      return;
    }
    box.style.display = 'block';
    const extBtn = document.getElementById('open-external-browser-btn');
    const copyBtn = document.getElementById('copy-portal-link-btn');
    const targetUrl = `${window.location.origin}/#book`;
    if (extBtn) {
      if (/Android/i.test(navigator.userAgent || '')) {
        const cleanHostPath = targetUrl.replace(/^https?:\/\//i, '');
        extBtn.href = `intent://${cleanHostPath}#Intent;scheme=https;package=com.android.chrome;end`;
        extBtn.style.display = 'inline-flex';
      } else {
        extBtn.style.display = 'none';
      }
    }
    if (copyBtn && !copyBtn.dataset.bound) {
      copyBtn.dataset.bound = '1';
      copyBtn.addEventListener('click', () => copyText(targetUrl, 'Copied link — paste in Chrome or Safari'));
    }
  }

  async function handleSignedInStatusAndRedirect(user) {
    await refreshAccountTicketCount(user);
    if (pendingSceeneRedirect && user) {
      clearPendingSceeneRedirect();
      if (isUserAlreadyRegistered()) {
        toast('Your Google account is already registered on tedxcsacademy.com!', 'success');
        openGuidelinesModal();
      } else {
        toast('Signed in! Redirecting to Sceene...', 'success');
        setTimeout(() => {
          window.location.href = SCEENE_CHECKOUT_URL;
        }, 350);
      }
    }
  }

  let lastAppliedAuthKey;

  function applyAuthState(user) {
    const authKey = user ? `${user.id}:${user.email || ''}` : 'guest';
    if (authKey === lastAppliedAuthKey) return;
    lastAppliedAuthKey = authKey;
    currentUser = user;
    const navSlot = document.getElementById('nav-user-slot');
    if (navSlot) {
      navSlot.style.display = '';
      SB.renderNavUserChip(user, 'nav-user-slot');
    }

    const gate = document.getElementById('booking-auth-gate');
    const flow = document.getElementById('booking-flow-wrap');
    const banner = document.getElementById('signed-in-user-banner');

    if (!user) {
      restoredForUserId = null;
      userBookedCount = 0;
      userVerifiedPaidCount = 0;
      verifiedAccountTickets = [];
      verifiedAccountReady = false;
      applySceeneRegisteredUi();
      releasePaiseHold(false);
      setPaymentExpiredUi(false);
      const callout = document.getElementById('my-tickets-callout');
      if (callout) callout.style.display = 'none';
      if (gate) gate.style.display = 'block';
      if (flow) flow.style.display = 'none';
      const lockupEl = document.getElementById('gate-brand-lockup');
      if (lockupEl) lockupEl.innerHTML = renderLockup(config?.event || {});
      const googleBtnWrap = document.getElementById('gate-google-btn-wrap');
      if (googleBtnWrap) googleBtnWrap.innerHTML = SB.renderGoogleButton('Continue with Google', 'booking-google-btn');
      setupInAppBrowserHint();
      return;
    }

    closeRegisterAuthModal();
    if (gate) gate.style.display = 'none';
    if (flow) flow.style.display = 'block';
    const isFreshLoginSession = restoredForUserId !== user.id;
    restoredForUserId = user.id;
    if (isFreshLoginSession) {
      restoreBookingDraftOnLogin(user);
    }
    handleSignedInStatusAndRedirect(user);

    const displayName = user.user_metadata?.full_name || user.user_metadata?.name || user.email;
    const avatar = user.user_metadata?.avatar_url || user.user_metadata?.picture || '';
    const isAdmin = SB.isAdminUser(user);
    const adminToolsHtml = isAdmin
      ? `
        <div style="width:100%;margin-top:10px;padding-top:10px;border-top:1px solid rgba(255,255,255,0.1);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <span style="font-size:0.78rem;font-weight:800;color:#ff5d77;letter-spacing:0.06em;text-transform:uppercase;">Organizer Admin Access Unlocked</span>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <a href="/admin#payments" class="btn btn-primary btn-sm">Verify Payments</a>
            <a href="/admin#database" class="btn btn-secondary btn-sm">Attendee Database</a>
            <a href="/admin#scanner" class="btn btn-secondary btn-sm">Gate Scanner</a>
            <a href="/admin#settings" class="btn btn-secondary btn-sm">Bank QR &amp; Settings</a>
          </div>
        </div>
      `
      : '';

    banner.style.display = 'flex';
    banner.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;min-width:0;">
        ${avatar ? `<img src="${escapeHtml(avatar)}" alt="" style="width:30px;height:30px;border-radius:50%;flex-shrink:0;" referrerpolicy="no-referrer" />` : ''}
        <div style="min-width:0;">
          <div style="font-size:0.84rem;font-weight:800;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(displayName)}</div>
          <div style="font-size:0.74rem;color:#34d399;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(user.email)} • ${isAdmin ? 'Admin' : 'Verified'}</div>
        </div>
      </div>
      <button type="button" class="btn btn-ghost btn-sm" style="white-space:nowrap;flex-shrink:0;" onclick="window.TEDxSupabase.signOut()">Switch Account</button>
      ${adminToolsHtml}
    `;

    // Pre-fill attendee #1 from Google account if blank
    if (attendeesDraft[0]) {
      if (!attendeesDraft[0].fullName) attendeesDraft[0].fullName = user.user_metadata?.full_name || '';
      if (!attendeesDraft[0].email) attendeesDraft[0].email = user.email || '';
    }
  }

  function renderEventMeta() {
    const ev = config.event || {};
    const stats = config.stats || {};
    document.getElementById('nav-brand').innerHTML = renderLockup(ev);
    document.getElementById('footer-brand').innerHTML = renderLockup(ev);

    const rawTitle = (ev.themeTitle || 'What If?').trim();
    const titleEl = document.getElementById('hero-theme-title');
    if (titleEl) {
      titleEl.textContent = rawTitle;
    }
    if (!POST_EVENT_RECAP) {
      document.getElementById('hero-theme-subtitle').textContent =
        ev.themeSubtitle || 'The questions that change everything';
      document.getElementById('hero-time').textContent = ev.timeDisplay || '08:30 AM – 01:30 PM IST';
    }
    document.getElementById('hero-date').textContent = ev.dateDisplay || 'Friday, December 18, 2026';
    document.getElementById('hero-venue').textContent = ev.venueName || 'CS Hall, CS Academy Coimbatore';
    document.getElementById('footer-disclaimer').textContent = ev.disclaimer || 'x = independently organized TED event.';
    const emailStr = ev.contactEmail || 'tedxcsacademy@gmail.com';
    const phoneStr = ev.contactPhone || '+91 96119 82418';
    const telHref = `tel:${phoneStr.replace(/[^+\d]/g, '')}`;

    const footerContactEl = document.getElementById('footer-contact');
    if (footerContactEl) {
      footerContactEl.textContent = emailStr;
      footerContactEl.href = `mailto:${emailStr}`;
    }
    const footerPhoneEl = document.getElementById('footer-phone');
    if (footerPhoneEl) {
      footerPhoneEl.textContent = phoneStr;
      footerPhoneEl.href = telHref;
    }
    const venuePhoneEl = document.getElementById('venue-card-phone');
    if (venuePhoneEl) {
      venuePhoneEl.textContent = phoneStr;
      venuePhoneEl.href = telHref;
    }
    const venueEmailEl = document.getElementById('venue-card-email');
    if (venueEmailEl) {
      venueEmailEl.textContent = emailStr;
      venueEmailEl.href = `mailto:${emailStr}`;
    }

    const mapUrl = ev.venueMapUrl || 'https://share.google/V2NxaaXZuupWZ4OjQ';
    for (const linkId of ['hero-venue-link', 'venue-map-link', 'faq-venue-link', 'footer-map-link']) {
      const el = document.getElementById(linkId);
      if (el) el.href = mapUrl;
    }
    const venueNameEl = document.getElementById('venue-card-name');
    if (venueNameEl) venueNameEl.textContent = ev.venueName || 'CS Hall, CS Academy Coimbatore';
    const venueAddrEl = document.getElementById('venue-card-addr');
    if (venueAddrEl) venueAddrEl.textContent = ev.venueAddress || 'Kovaipudur, Coimbatore, Tamil Nadu 641042';
    const venueDateEl = document.getElementById('venue-card-date');
    if (venueDateEl) venueDateEl.textContent = ev.dateDisplay || 'Friday, December 18, 2026';
    const venueTimeEl = document.getElementById('venue-card-time');
    if (venueTimeEl) venueTimeEl.textContent = ev.timeDisplay || '08:30 AM – 01:30 PM IST';
    const venueGatesEl = document.getElementById('venue-card-gates');
    if (venueGatesEl) venueGatesEl.textContent = ev.gatesOpen || '08:15 AM IST';

    if (POST_EVENT_RECAP) return;

    const allSoldOut = isEventSoldOut();
    const pill = document.getElementById('hero-sale-pill');
    if (pill) {
      const tiers = config.tiers || [];
      const anyOpen = tiers.some((t) => t.active !== false && getTierWindowState(t).open);
      const eb = tiers.find((t) => t.id === 'early-bird');
      const ebState = getTierWindowState(eb);

      if (allSoldOut) {
        pill.className = 'status-pill status-REJECTED';
        pill.textContent = 'Sold Out • 100% Booked';
      } else if (ebState.open) {
        pill.className = 'status-pill status-VERIFIED';
        pill.textContent = 'Early Bird Live';
      } else if (anyOpen) {
        const fillingFast = (stats.remainingTotal ?? 100) <= 25;
        pill.className = fillingFast ? 'status-pill status-PENDING_VERIFICATION' : 'status-pill status-VERIFIED';
        pill.innerHTML = fillingFast
          ? '<span class="live-pulse-dot" aria-hidden="true"></span> Filling Fast'
          : 'Regular Sale Live';
      } else if (ebState.state === 'UPCOMING') {
        pill.className = 'status-pill status-PENDING_VERIFICATION';
        pill.textContent = ebState.label;
      } else {
        pill.className = 'status-pill status-REJECTED';
        pill.textContent = 'Registration Closed';
      }
    }

    const totalCap = Math.max(1, Number(stats.totalCapacity || 100));
    const totalBooked = Math.max(0, Number(stats.totalBooked || 0));
    const pctFilled = allSoldOut ? 100 : Math.max(12, Math.min(96, Math.round((totalBooked / totalCap) * 100)));
    const capFillEl = document.getElementById('hero-capacity-fill');
    const capStageEl = document.getElementById('capacity-vfx-stage');
    const capRunnerEl = document.getElementById('hero-capacity-runner');
    if (capFillEl) {
      capFillEl.style.width = `${pctFilled}%`;
      capFillEl.classList.toggle('is-sold-out', allSoldOut);
    }
    if (capStageEl) {
      capStageEl.classList.toggle('is-sold-out', allSoldOut);
    }
    if (capRunnerEl) {
      capRunnerEl.style.left = `${pctFilled}%`;
    }
    const scarcityMetaEl = document.getElementById('hero-scarcity-meta');
    if (scarcityMetaEl) {
      const rem = allSoldOut ? 0 : Math.max(0, Number(stats.remainingTotal ?? 0));
      scarcityMetaEl.innerHTML =
        rem <= 0
          ? '<span style="color:#fca5a5;">All Passes Sold Out</span><span style="color:var(--text-muted);font-weight:600;">100% Capacity Reached</span>'
          : rem <= 25
            ? '<span style="display:inline-flex;align-items:center;gap:6px;color:#fbbf24;"><span class="live-pulse-dot" aria-hidden="true"></span> Final seats remaining</span><span style="color:var(--text-muted);font-weight:600;">Filling Fast</span>'
            : '<span style="color:var(--green);">Registration open</span><span style="color:var(--text-muted);font-weight:600;">Limited Capacity</span>';
    }

    applySoldOutUi();
    renderHeroPricingSummary(config?.tiers || []);
    startCountdown(ev.dateISO || '2026-12-18');
  }

  function formatTierDateRange(tier) {
    if (!tier?.saleStart || !tier?.saleEnd) return '';
    const fmt = (iso) =>
      new Date(iso).toLocaleDateString('en-IN', {
        month: 'short',
        day: 'numeric',
        timeZone: 'Asia/Kolkata',
      });
    return ` (${fmt(tier.saleStart)} – ${fmt(tier.saleEnd)})`;
  }

  function renderHeroPricingSummary(tiers) {
    const box = document.getElementById('hero-pricing-summary');
    if (!box || !Array.isArray(tiers) || tiers.length === 0) return;
    if (POST_EVENT_RECAP) return;

    const allSoldOut = isEventSoldOut();
    const rows = tiers
      .filter((t) => t.active !== false)
      .map((t) => {
        const st = getTierWindowState(t);
        const ended = st.state === 'ENDED' || allSoldOut;
        const priceStr = formatINR(t.price);
        const label = `${escapeHtml(t.name)}${escapeHtml(formatTierDateRange(t))}`;
        const rowClass = ended ? 'hero-price-row is-ended' : st.open ? 'hero-price-row is-active' : 'hero-price-row';
        return `
          <div class="${rowClass}">
            <span style="color:${ended ? 'var(--text-muted)' : st.open ? '#ffffff' : 'var(--text-secondary)'};font-weight:${!ended && st.open ? '700' : '600'};">${label}</span>
            <strong style="color:${!ended && st.open ? '#ff5d77' : ended ? 'var(--text-muted)' : '#ffffff'};${ended ? 'text-decoration:line-through;' : 'font-size:0.95rem;'}">${allSoldOut && st.open ? `${priceStr} • Sold Out` : priceStr}</strong>
          </div>`;
      })
      .join('');
    box.innerHTML = `
      ${rows}
      <div style="font-size:0.72rem;color:var(--text-muted);border-top:1px dashed var(--border-subtle);padding:6px 4px 0;">
        ${allSoldOut ? 'Online passes are 100% sold out for this edition.' : '* Prices exclude applicable taxes &amp; platform fees.'}
      </div>`;
  }

  function startCountdown(dateISO) {
    if (countdownInterval) clearInterval(countdownInterval);
    const cdDays = document.getElementById('cd-days');
    const cdHours = document.getElementById('cd-hours');
    const cdMins = document.getElementById('cd-mins');
    const cdSecs = document.getElementById('cd-secs');
    if (!cdDays && !cdHours && !cdMins && !cdSecs) return;
    const target = new Date(`${dateISO}T08:15:00+05:30`).getTime();
    const tick = () => {
      const diff = target - Date.now();
      if (Number.isNaN(diff) || diff <= 0) {
        [cdDays, cdHours, cdMins, cdSecs].forEach((el) => {
          if (el) el.textContent = '00';
        });
        return;
      }
      const d = Math.floor(diff / 86400000);
      const h = Math.floor((diff % 86400000) / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      if (cdDays) cdDays.textContent = String(d).padStart(2, '0');
      if (cdHours) cdHours.textContent = String(h).padStart(2, '0');
      if (cdMins) cdMins.textContent = String(m).padStart(2, '0');
      if (cdSecs) cdSecs.textContent = String(s).padStart(2, '0');
    };
    tick();
    countdownInterval = setInterval(tick, 1000);
  }

  function renderTiers() {
    const now = Date.now();
    // Hide ended tiers (e.g. Early Bird after Dec 12) so only Regular remains from Dec 13-17
    const tiers = (config.tiers || []).filter((t) => {
      if (t.active === false) return false;
      const st = getTierWindowState(t, now);
      return st.state !== 'ENDED';
    });

    if (!selectedTierId || !tiers.some((t) => t.id === selectedTierId && getTierWindowState(t, now).open)) {
      const firstOpen = tiers.find((t) => getTierWindowState(t, now).open) || tiers[0];
      selectedTierId = firstOpen ? firstOpen.id : null;
    }

    const grid = document.getElementById('tiers-grid');
    if (tiers.length === 0) {
      grid.innerHTML = '<div style="padding:24px;border-radius:16px;background:var(--bg-card);border:1px solid var(--border-subtle);color:var(--text-secondary);">Ticket registration is currently closed.</div>';
      return;
    }

    const eventSoldOut = isEventSoldOut();
    grid.innerHTML = tiers
      .map((t) => {
        const rawSt = getTierWindowState(t, now);
        const st = eventSoldOut ? { state: 'SOLD_OUT', open: false, label: 'Sold Out' } : rawSt;
        const isSoldOut = st.state === 'SOLD_OUT';
        const isSel = st.open && t.id === selectedTierId;
        const perksHtml = (t.perks || []).map((p) => `<li>${escapeHtml(p)}</li>`).join('');
        const origHtml =
          t.originalPrice && Number(t.originalPrice) > Number(t.price)
            ? `<span style="text-decoration:line-through;color:var(--text-muted);font-size:1.1rem;font-weight:700;margin-left:8px;">${formatINR(t.originalPrice)}</span>`
            : '';
        const statusColor =
          st.state === 'OPEN'
            ? st.fillingFast
              ? '#fbbf24'
              : 'var(--green)'
            : st.state === 'UPCOMING'
              ? 'var(--amber)'
              : '#fca5a5';
        const statusMarkup =
          isSoldOut
            ? `<span style="color:#fca5a5;font-weight:700;">All seats claimed</span>`
            : st.state === 'OPEN' && st.fillingFast
              ? `<span style="display:inline-flex;align-items:center;gap:7px;color:#fbbf24;font-weight:700;"><span class="live-pulse-dot" aria-hidden="true"></span> Filling Fast • Limited Seats</span>`
              : `<span style="color:${statusColor};font-weight:700;">${escapeHtml(st.label)}</span>`;
        const rightLabel = !st.open
          ? isSoldOut
            ? '<span class="tier-cta-pill tier-cta-pill--soldout">Sold Out</span>'
            : st.state === 'UPCOMING'
              ? 'Coming Soon'
              : 'Unavailable'
          : isUserAlreadyRegistered()
            ? '<span class="status-pill status-VERIFIED" style="font-size:0.76rem;">✓ Registered</span>'
            : '<span class="tier-cta-pill">Register Now →</span>';
        return `
          <div class="tier-card ${isSel ? 'selected' : ''} ${isSoldOut ? 'is-sold-out' : ''}" style="${st.open || isSoldOut ? '' : 'opacity:0.78;'}" onclick="window.BookingApp.selectTier('${escapeHtml(t.id)}', true)">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
              <span class="tier-badge" style="margin-bottom:0;">${escapeHtml(t.badge || 'PASS')}${t.windowLabel ? ` • ${escapeHtml(t.windowLabel)}` : ''}</span>
              ${isSoldOut ? '<span class="tier-soldout-stamp">Sold Out</span>' : st.state === 'OPEN' && st.fillingFast ? '<span class="status-pill status-PENDING_VERIFICATION" style="font-size:0.66rem;gap:5px;"><span class="live-pulse-dot" aria-hidden="true"></span> Filling Fast</span>' : ''}
            </div>
            <h3 class="tier-name">${escapeHtml(t.name)}</h3>
            <div class="tier-price">${formatINR(t.price)}${origHtml} <span>/ person</span></div>
            <div style="font-size:0.76rem;color:var(--text-muted);font-weight:600;margin:-4px 0 8px;">${isSoldOut ? '100% of seats for this tier have been reserved' : 'Without taxes • Applicable taxes &amp; platform fees extra at checkout'}</div>
            <p style="margin:0;font-size:0.84rem;color:var(--text-secondary);">${escapeHtml(t.description || '')}</p>
            <ul class="tier-perks">${perksHtml}</ul>
            <div class="tier-footer">
              ${statusMarkup}
              <span>${rightLabel}</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function selectTier(tierId, scrollToBooking = false) {
    if (isEventSoldOut()) {
      toast('All passes are now sold out! Already registered? Tap View My E-Ticket.');
      return;
    }
    const target = (config.tiers || []).find((t) => t.id === tierId);
    const st = getTierWindowState(target);
    if (!st.open) {
      toast(`${target?.name || 'This pass'} is currently ${st.label.toLowerCase()}.`);
      return;
    }
    if (tierId !== selectedTierId) {
      releasePaiseHold();
    }
    selectedTierId = tierId;
    renderTiers();
    const sel = document.getElementById('step1-tier');
    if (sel) sel.value = tierId;
    updateStep1Summary();
    saveBookingDraft();
    if (scrollToBooking) {
      if (isUserAlreadyRegistered()) {
        toast('Your paid registration is already verified!', 'success');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      const shell = document.getElementById('booking-shell');
      if (shell && shell.style.display === 'none') {
        handleRegisterClick(null);
        return;
      }
      const targetEl = document.getElementById('sceene-register-card') || document.getElementById('book');
      if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function initStep1Controls() {
    const now = Date.now();
    const tiers = (config.tiers || []).filter((t) => t.active !== false && getTierWindowState(t, now).state !== 'ENDED');
    const tierSelect = document.getElementById('step1-tier');
    const qtySelect = document.getElementById('step1-qty');

    if (tiers.length === 0) {
      tierSelect.innerHTML = '<option value="" disabled selected>Registration Closed</option>';
    } else {
      tierSelect.innerHTML = tiers
        .map((t) => {
          const st = getTierWindowState(t, now);
          const suffix = st.open ? '' : ` (${st.label})`;
          return `<option value="${escapeHtml(t.id)}" ${!st.open ? 'disabled' : ''}>${escapeHtml(t.name)} — ${formatINR(t.price)}${suffix}</option>`;
        })
        .join('');
    }
    if (selectedTierId) tierSelect.value = selectedTierId;

    tierSelect.addEventListener('change', () => {
      if (tierSelect.value !== selectedTierId) {
        releasePaiseHold();
      }
      selectedTierId = tierSelect.value;
      renderTiers();
      updateStep1Summary();
      saveBookingDraft();
    });

    qtySelect.addEventListener('change', () => {
      quantity = Number(qtySelect.value) || 1;
      releasePaiseHold();
      updateStep1Summary();
      saveBookingDraft();
    });

    updateStep1Summary();
  }

  function getSelectedTier() {
    return (config.tiers || []).find((t) => t.id === selectedTierId);
  }

  function updateStep1Summary() {
    const tier = getSelectedTier();
    const nextBtn = document.getElementById('step1-next-btn');
    const tierWinPill = document.getElementById('step1-tier-window-pill');
    const tierHelper = document.getElementById('step1-tier-helper');
    if (!tier) {
      if (tierWinPill) tierWinPill.textContent = 'Closed';
      if (tierHelper) tierHelper.textContent = 'Ticket registration is currently closed.';
      document.getElementById('summary-tier-label').textContent = 'Registration Closed';
      document.getElementById('summary-zone-label').textContent = 'Ticket sales are currently closed.';
      document.getElementById('summary-total').textContent = '—';
      if (nextBtn) nextBtn.disabled = true;
      return;
    }
    const st = getTierWindowState(tier);
    if (tierWinPill) {
      tierWinPill.textContent = tier.windowLabel ? `${tier.windowLabel} • ${st.label}` : st.label;
    }
    if (tierHelper) {
      tierHelper.textContent = tier.description || 'Includes full-day talks, live performances, lunch & refreshments.';
    }
    const remainingAllowed = Math.max(0, MAX_TICKETS_PER_ACCOUNT - userBookedCount);
    const effectiveQty = remainingAllowed === 0 ? 0 : quantity;
    const total = Number(tier.price) * effectiveQty;
    document.getElementById('summary-tier-label').textContent =
      remainingAllowed === 0 ? `${tier.name} (Account Limit Reached)` : `${tier.name} × ${effectiveQty}`;
    document.getElementById('summary-zone-label').textContent = `Zone: ${tier.seatZone || 'CS Hall Main Arena'} • ${st.label}`;
    document.getElementById('summary-total').textContent = formatINR(total);
    if (nextBtn) {
      const canProceed = st.open && remainingAllowed > 0 && effectiveQty > 0;
      nextBtn.disabled = !canProceed;
      nextBtn.textContent =
        remainingAllowed === 0
          ? 'Max 5 Tickets Reached'
          : st.open
          ? 'Continue to Attendee Details →'
          : `${tier.name} (${st.label})`;
    }
  }

  function syncAttendeesDraft() {
    while (attendeesDraft.length < quantity) {
      const idx = attendeesDraft.length;
      attendeesDraft.push({
        fullName: idx === 0 && currentUser ? currentUser.user_metadata?.full_name || '' : '',
        email: idx === 0 && currentUser ? currentUser.email || '' : '',
        phone: '',
        dob: '',
        gender: 'Prefer not to say',
        category: 'CS Academy Student',
        institution: 'CS Academy',
        campus: '',
        gradeOrRole: '',
        rollOrId: '',
        city: 'Coimbatore',
        dietary: 'Standard',
        tshirtSize: '',
        emergencyName: '',
        emergencyPhone: '',
        referralSource: 'School / Academy Circular'
      });
    }
    if (attendeesDraft.length > quantity) {
      attendeesDraft = attendeesDraft.slice(0, quantity);
    }
  }

  function getCategoryLabels(category) {
    if (category === 'CS Academy Student') {
      return {
        showCampus: true,
        instLabel: 'School Name',
        instPlaceholder: 'CS Academy',
        gradeLabel: 'Grade & Section',
        gradePlaceholder: 'e.g. Grade 11 - A',
        idLabel: 'Admission / Student Roll No.',
        idPlaceholder: 'e.g. CSA-2026-104'
      };
    }
    if (category === 'External Student (School / College)') {
      return {
        showCampus: false,
        instLabel: 'School / College / University Name',
        instPlaceholder: 'e.g. PSG College of Technology',
        gradeLabel: 'Grade / Degree & Year',
        gradePlaceholder: 'e.g. B.E. CSE - 2nd Year / Grade 12',
        idLabel: 'Student ID Card Number',
        idPlaceholder: 'e.g. 24CSR112'
      };
    }
    return {
      showCampus: false,
      instLabel: 'Organization / Company',
      instPlaceholder: 'e.g. Bosch / Independent'
    };
  }

  function calcAgeDisplay(dob) {
    if (!dob) return '';
    const age = SB.calculateAge(dob);
    return dob && age >= 0 && age <= 110 ? `${age} yrs` : '';
  }

  function parseAndValidatePhone(raw) {
    const cleaned = String(raw || '').trim();
    if (!cleaned) return { valid: false, error: 'Enter a 10-digit mobile number (e.g. 98765 43210).' };
    if (/[A-Za-z]/.test(cleaned)) {
      return { valid: false, error: 'Phone number cannot contain letters.' };
    }

    const digits = cleaned.replace(/\D/g, '');
    // International non-+91 E.164 format (explicitly starts with + and country code != 91)
    if (cleaned.startsWith('+') && !cleaned.startsWith('+91')) {
      if (digits.length < 8 || digits.length > 15 || /^(\d)\1+$/.test(digits)) {
        return { valid: false, error: 'Enter a valid international number with country code (8–15 digits).' };
      }
      return { valid: true, formatted: `+${digits}` };
    }

    let local = digits;
    if (local.length === 12 && local.startsWith('91')) local = local.slice(2);
    else if (local.length === 11 && local.startsWith('0')) local = local.slice(1);

    if (local.length !== 10) {
      return { valid: false, error: 'Must be exactly 10 digits (e.g. +91 98765 43210).' };
    }
    if (!/^[6-9]\d{9}$/.test(local)) {
      return { valid: false, error: 'Indian mobile number must start with 6, 7, 8, or 9.' };
    }
    if (/^(\d)\1{9}$/.test(local)) {
      return { valid: false, error: 'Please enter a real active mobile number.' };
    }
    return { valid: true, formatted: `+91 ${local.slice(0, 5)} ${local.slice(5)}` };
  }

  function validateAttendeeField(att, field) {
    const val = String(att[field] ?? '').trim();
    if (field === 'fullName') {
      const normalized = val.replace(/\s+/g, ' ');
      if (!normalized) return { valid: false, error: 'Full name is required.' };
      if (!/^[A-Za-z][A-Za-z .'-]{1,79}$/.test(normalized) || (normalized.match(/[A-Za-z]/g) || []).length < 2) {
        return { valid: false, error: 'Enter a valid full name (letters only, min 2 characters).' };
      }
      return { valid: true, normalized };
    }
    if (field === 'email') {
      const lower = val.toLowerCase();
      if (!lower) return { valid: false, error: 'Email address is required.' };
      if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(lower)) {
        return { valid: false, error: 'Enter a valid email address (e.g. name@gmail.com).' };
      }
      return { valid: true, normalized: lower };
    }
    if (field === 'phone') {
      const res = parseAndValidatePhone(val);
      return res.valid ? { valid: true, normalized: res.formatted, okMsg: `Verified format: ${res.formatted}` } : res;
    }
    if (field === 'dob') {
      if (!val) return { valid: false, error: 'Date of Birth is required.' };
      const age = SB.calculateAge(val);
      if (Number.isNaN(age) || age < 5 || age > 100) {
        return { valid: false, error: 'Enter a valid Date of Birth (age 5–100).' };
      }
      return { valid: true, normalized: val, okMsg: `Age: ${age} yrs` };
    }
    if (field === 'institution') {
      const normalized = val.replace(/\s+/g, ' ');
      const requiresInst = ['CS Academy Student', 'External Student (School / College)'].includes(att.category);
      if (requiresInst && normalized.length < 2) {
        return { valid: false, error: 'Please enter school, college, or institution name.' };
      }
      if (normalized && normalized.length > 100) {
        return { valid: false, error: 'Keep institution name under 100 characters.' };
      }
      return { valid: true, normalized };
    }
    if (field === 'city') {
      const normalized = val.replace(/\s+/g, ' ');
      if (!normalized) return { valid: false, error: 'City is required (e.g. Coimbatore).' };
      if (!/^[A-Za-z][A-Za-z .'-]{1,59}$/.test(normalized)) {
        return { valid: false, error: 'Enter a valid city name (letters only).' };
      }
      return { valid: true, normalized };
    }
    return { valid: true, normalized: val };
  }

  function applyFieldValidationUi(idx, field, result) {
    const input = document.querySelector(`[data-idx="${idx}"][data-field="${field}"]`);
    const msgEl = document.getElementById(`err-${idx}-${field}`);
    if (!input) return;
    input.classList.toggle('is-invalid', !result.valid);
    input.classList.toggle('is-valid', Boolean(result.valid && String(input.value || '').trim()));
    if (msgEl) {
      msgEl.className = `field-msg ${!result.valid ? 'is-error' : result.okMsg ? 'is-ok' : ''}`;
      msgEl.textContent = !result.valid ? result.error || '' : result.okMsg || '';
    }
  }

  function renderAttendeeForms() {
    syncAttendeesDraft();
    const container = document.getElementById('attendees-container');
    document.getElementById('copy-primary-btn').style.display = quantity > 1 ? 'inline-flex' : 'none';

    container.innerHTML = attendeesDraft
      .map((att, idx) => {
        const meta = getCategoryLabels(att.category);
        const ageText = calcAgeDisplay(att.dob);
        return `
        <div class="attendee-box" data-idx="${idx}">
          <div class="attendee-box-header">
            <div>
              <span class="tier-badge" style="margin:0 8px 0 0;">ATTENDEE #${idx + 1}</span>
              <strong style="font-size:1rem;">${idx === 0 ? 'Primary Ticket Holder' : `Guest #${idx + 1}`}</strong>
            </div>
            <span style="font-size:0.8rem;color:var(--text-muted);" id="age-badge-${idx}">${ageText ? `Age: ${ageText}` : 'Enter DOB'}</span>
          </div>

          <div class="form-grid-3">
            <div class="field">
              <label>Full Name (as on E-Ticket) <span class="req">*</span></label>
              <input class="input" data-idx="${idx}" data-field="fullName" value="${escapeHtml(att.fullName)}" placeholder="e.g. Ananya Krishnan" maxlength="80" autocomplete="name" />
              <div class="field-msg" id="err-${idx}-fullName"></div>
            </div>

            <div class="field">
              <label>Email Address <span class="req">*</span></label>
              <input type="email" inputmode="email" class="input" data-idx="${idx}" data-field="email" value="${escapeHtml(att.email)}" placeholder="name@example.com" maxlength="120" autocomplete="email" />
              <div class="field-msg" id="err-${idx}-email"></div>
            </div>

            <div class="field">
              <label>Phone / WhatsApp Number <span class="req">*</span></label>
              <input type="tel" inputmode="tel" class="input" data-idx="${idx}" data-field="phone" value="${escapeHtml(att.phone)}" placeholder="+91 98765 43210" maxlength="18" autocomplete="tel" />
              <div class="field-msg" id="err-${idx}-phone">10-digit Indian mobile (e.g. 98765 43210)</div>
            </div>

            <div class="field">
              <label>Date of Birth <span class="req">*</span></label>
              <input type="date" class="input" data-idx="${idx}" data-field="dob" value="${escapeHtml(att.dob)}" min="1925-01-01" max="${new Date().toISOString().slice(0, 10)}" />
              <div class="field-msg" id="err-${idx}-dob"></div>
            </div>

            <div class="field">
              <label>Gender</label>
              <select class="select" data-idx="${idx}" data-field="gender">
                ${['Prefer not to say', 'Female', 'Male', 'Non-binary']
                  .map((g) => `<option value="${g}" ${att.gender === g ? 'selected' : ''}>${g}</option>`)
                  .join('')}
              </select>
              <div class="field-msg"></div>
            </div>

            <div class="field">
              <label>Attendee Category <span class="req">*</span></label>
              <select class="select" data-idx="${idx}" data-field="category">
                ${CATEGORY_OPTIONS.map((c) => `<option value="${escapeHtml(c)}" ${att.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
              </select>
              <div class="field-msg"></div>
            </div>

            <div class="field">
              <label>${escapeHtml(meta.instLabel)}</label>
              <input class="input" data-idx="${idx}" data-field="institution" value="${escapeHtml(att.institution)}" placeholder="${escapeHtml(meta.instPlaceholder)}" maxlength="100" />
              <div class="field-msg" id="err-${idx}-institution"></div>
            </div>

            <div class="field">
              <label>City <span class="req">*</span></label>
              <input class="input" data-idx="${idx}" data-field="city" value="${escapeHtml(att.city)}" placeholder="Coimbatore" maxlength="60" />
              <div class="field-msg" id="err-${idx}-city"></div>
            </div>

            <div class="field">
              <label>How did you hear about us?</label>
              <select class="select" data-idx="${idx}" data-field="referralSource">
                ${['School / Academy Circular', 'Instagram (@tedxcsacademy2026)', 'Friends / Speakers', 'Website / Poster', 'Other']
                  .map((r) => `<option value="${escapeHtml(r)}" ${att.referralSource === r ? 'selected' : ''}>${escapeHtml(r)}</option>`)
                  .join('')}
              </select>
              <div class="field-msg"></div>
            </div>
          </div>
        </div>
        `;
      })
      .join('');

    container.querySelectorAll('[data-field]').forEach((el) => {
      const eventName = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(eventName, (e) => {
        const idx = Number(e.target.dataset.idx);
        const field = e.target.dataset.field;

        if (field === 'phone') {
          const filtered = e.target.value.replace(/[^0-9+\s()-]/g, '');
          if (filtered !== e.target.value) e.target.value = filtered;
        }
        attendeesDraft[idx][field] = e.target.value;

        if (field === 'dob') {
          const badge = document.getElementById(`age-badge-${idx}`);
          const age = calcAgeDisplay(e.target.value);
          if (badge) badge.textContent = age ? `Age: ${age}` : 'Enter DOB';
          applyFieldValidationUi(idx, 'dob', validateAttendeeField(attendeesDraft[idx], 'dob'));
        } else if (field === 'phone') {
          const res = validateAttendeeField(attendeesDraft[idx], 'phone');
          if (res.valid) applyFieldValidationUi(idx, 'phone', res);
          else {
            el.classList.remove('is-invalid', 'is-valid');
            const msgEl = document.getElementById(`err-${idx}-phone`);
            if (msgEl) {
              msgEl.className = 'field-msg';
              msgEl.textContent = '10-digit Indian mobile (e.g. 98765 43210)';
            }
          }
        } else if (['fullName', 'email', 'institution', 'city'].includes(field)) {
          el.classList.remove('is-invalid');
          const msgEl = document.getElementById(`err-${idx}-${field}`);
          if (msgEl && msgEl.classList.contains('is-error')) {
            msgEl.className = 'field-msg';
            msgEl.textContent = '';
          }
        }

        if (field === 'category') {
          if (e.target.value === 'CS Academy Student' && !attendeesDraft[idx].institution) {
            attendeesDraft[idx].institution = 'CS Academy';
          } else if (e.target.value !== 'CS Academy Student' && attendeesDraft[idx].institution === 'CS Academy') {
            attendeesDraft[idx].institution = '';
          }
          renderAttendeeForms();
        }
        saveBookingDraft();
      });

      if (el.tagName !== 'SELECT') {
        el.addEventListener('blur', (e) => {
          const idx = Number(e.target.dataset.idx);
          const field = e.target.dataset.field;
          const res = validateAttendeeField(attendeesDraft[idx], field);
          if (res.valid && res.normalized !== undefined) {
            attendeesDraft[idx][field] = res.normalized;
            e.target.value = res.normalized;
          }
          applyFieldValidationUi(idx, field, res);
        });
      }
    });
  }

  function copyPrimaryToAll() {
    if (attendeesDraft.length < 2) return;
    const p = attendeesDraft[0];
    for (let i = 1; i < attendeesDraft.length; i++) {
      attendeesDraft[i].email = attendeesDraft[i].email || p.email;
      attendeesDraft[i].phone = attendeesDraft[i].phone || p.phone;
      attendeesDraft[i].city = p.city;
    }
    renderAttendeeForms();
    saveBookingDraft();
    toast('Copied contact details to all attendees.', 'success');
  }

  function validateStep2(opts = {}) {
    const { silent = false } = opts;
    syncAttendeesDraft();
    const fieldsToCheck = ['fullName', 'email', 'phone', 'dob', 'institution', 'city'];
    let firstBadEl = null;
    let firstErrorMsg = '';

    for (let i = 0; i < attendeesDraft.length; i++) {
      for (const field of fieldsToCheck) {
        const res = validateAttendeeField(attendeesDraft[i], field);
        if (res.valid && res.normalized !== undefined) {
          attendeesDraft[i][field] = res.normalized;
          const inp = document.querySelector(`[data-idx="${i}"][data-field="${field}"]`);
          if (inp) inp.value = res.normalized;
        }
        if (!silent) applyFieldValidationUi(i, field, res);
        if (!res.valid && !firstBadEl) {
          firstBadEl = document.querySelector(`[data-idx="${i}"][data-field="${field}"]`);
          firstErrorMsg = `Attendee #${i + 1}: ${res.error}`;
        }
      }
    }

    if (firstBadEl) {
      if (!silent) {
        toast(firstErrorMsg);
        firstBadEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        firstBadEl.focus();
      }
      return false;
    }
    return true;
  }

  function goStep(step, opts = {}) {
    const { skipScroll = false } = opts;
    if (!currentUser) {
      toast('Please sign in with Google first.');
      return;
    }
    const selTier = getSelectedTier();
    if (step >= 2) {
      const remainingAllowed = Math.max(0, MAX_TICKETS_PER_ACCOUNT - userBookedCount);
      if (remainingAllowed <= 0 || quantity < 1 || quantity > remainingAllowed) {
        toast(`Maximum ${MAX_TICKETS_PER_ACCOUNT} tickets allowed per Google account.`);
        return;
      }
      if (!selTier || !getTierWindowState(selTier).open) {
        toast(selTier ? `${selTier.name} (${getTierWindowState(selTier).label}).` : 'No active pass is currently open.');
        return;
      }
      if (selTier.remaining < quantity) {
        toast('Not enough seats available for that quantity.');
        return;
      }
    }
    if (step === 3 && !validateStep2()) {
      return;
    }
    currentStep = step;

    document.getElementById('step-panel-1').style.display = step === 1 ? 'block' : 'none';
    document.getElementById('step-panel-2').style.display = step === 2 ? 'block' : 'none';
    document.getElementById('step-panel-3').style.display = step === 3 ? 'block' : 'none';
    document.getElementById('step-panel-result').style.display = 'none';

    document.querySelectorAll('.step-tab').forEach((tab) => {
      const s = Number(tab.dataset.step);
      tab.classList.toggle('active', s === step);
      tab.classList.toggle('done', s < step);
    });

    if (step === 2) renderAttendeeForms();
    if (step === 3) {
      Promise.resolve(renderPaymentStep()).then(() => {
        saveBookingDraft();
        if (!skipScroll && currentStep === 3) scrollToBookingPanel('#step-panel-3');
      });
    }
    updateActiveHoldBanner();
    saveBookingDraft();
    if (!skipScroll) {
      const scrollTarget = step === 3 ? '#step-panel-3' : step === 2 ? '#step-panel-2' : '#booking-shell';
      scrollToBookingPanel(scrollTarget);
    }
  }

  function scrollToBookingPanel(selector = '#booking-shell') {
    requestAnimationFrame(() => {
      const target = document.querySelector(selector) || document.getElementById('booking-shell');
      if (!target) return;
      const nav = document.querySelector('.navbar');
      const offset = (nav ? nav.getBoundingClientRect().height : 72) + 10;
      const top = Math.max(0, window.scrollY + target.getBoundingClientRect().top - offset);
      window.scrollTo({ top, behavior: 'smooth' });
    });
  }

  function nextToStep2() {
    const tier = getSelectedTier();
    const st = getTierWindowState(tier);
    const remainingAllowed = Math.max(0, MAX_TICKETS_PER_ACCOUNT - userBookedCount);
    if (remainingAllowed <= 0 || quantity > remainingAllowed) {
      toast(`Maximum ${MAX_TICKETS_PER_ACCOUNT} tickets allowed per Google account.`);
      return;
    }
    if (!tier || !st.open) {
      toast(tier ? `${tier.name}: ${st.label}` : 'Registration is currently closed.');
      return;
    }
    if (tier.remaining < quantity) {
      toast('Not enough seats available for that quantity.');
      return;
    }
    goStep(2);
  }

  function nextToStep3() {
    if (validateStep2()) goStep(3);
  }

  function stopPaiseHoldTimer() {
    if (paiseHoldTimer) {
      clearInterval(paiseHoldTimer);
      paiseHoldTimer = null;
    }
  }

  function releasePaiseHold(remote = true) {
    stopPaiseHoldTimer();
    if (lockedBaseTotal && lockedPaiseOffset) {
      rememberPaiseOffset(lockedBaseTotal, lockedPaiseOffset);
    }
    lockedBaseTotal = null;
    lockedPaiseOffset = null;
    lockedPayableAmount = null;
    lockedHoldExpiresAt = null;
    updateActiveHoldBanner();
    if (remote && currentUser) {
      return Promise.resolve(SB.client.rpc('release_paise_hold')).catch(() => {});
    }
    return Promise.resolve();
  }

  function formatCountdownClock(msRemaining) {
    const secsLeft = Math.max(0, Math.ceil(msRemaining / 1000));
    const mm = String(Math.floor(secsLeft / 60)).padStart(2, '0');
    const ss = String(secsLeft % 60).padStart(2, '0');
    return { secsLeft, clock: `${mm}:${ss}` };
  }

  function updateActiveHoldBanner() {
    const strip = document.getElementById('active-hold-strip');
    const textEl = document.getElementById('active-hold-text');
    const clockEl = document.getElementById('active-hold-clock');
    if (!strip) return;

    const hasActiveHold =
      Boolean(currentUser) &&
      currentStep !== 3 &&
      !paymentSessionExpired &&
      Boolean(lockedHoldExpiresAt) &&
      Boolean(lockedPayableAmount) &&
      Date.now() < Number(lockedHoldExpiresAt);

    if (!hasActiveHold) {
      strip.style.display = 'none';
      return;
    }

    const { clock } = formatCountdownClock(Number(lockedHoldExpiresAt) - Date.now());
    if (textEl) {
      textEl.textContent = `Reserved Amount: ₹${Number(lockedPayableAmount).toFixed(2)}`;
    }
    if (clockEl) {
      clockEl.textContent = clock;
    }
    strip.style.display = 'flex';
  }

  function setPaymentExpiredUi(expired) {
    paymentSessionExpired = Boolean(expired);
    const frame = document.getElementById('qr-frame-box');
    const overlay = document.getElementById('qr-expired-overlay');
    const expBanner = document.getElementById('pay-expired-banner');
    const deepLink = document.getElementById('upi-deep-link');
    const submitBtn = document.getElementById('submit-booking-btn');
    const paiseBadge = document.getElementById('pay-paise-badge');

    if (frame) frame.classList.toggle('is-expired', paymentSessionExpired);
    if (overlay) overlay.classList.toggle('open', paymentSessionExpired);
    if (expBanner) expBanner.style.display = paymentSessionExpired ? 'block' : 'none';

    if (deepLink) {
      const lblEl = document.getElementById('gpay-btn-label');
      const amtPill = document.getElementById('gpay-btn-amount');
      const gpayLockup = deepLink.querySelector('.gpay-logo-lockup');
      deepLink.style.pointerEvents = paymentSessionExpired ? 'none' : 'auto';
      deepLink.style.opacity = paymentSessionExpired ? '0.45' : '1';
      if (paymentSessionExpired) {
        deepLink.setAttribute('aria-disabled', 'true');
        deepLink.disabled = true;
        if (lblEl) lblEl.textContent = 'QR Expired — Click Generate New QR';
        if (amtPill) amtPill.style.display = 'none';
        if (gpayLockup) gpayLockup.style.display = 'none';
      } else {
        deepLink.removeAttribute('aria-disabled');
        deepLink.disabled = false;
        if (lblEl && lblEl.textContent.startsWith('QR Expired')) {
          lblEl.textContent = 'Copy UPI ID & Open';
        }
        if (amtPill) amtPill.style.display = '';
        if (gpayLockup) gpayLockup.style.display = '';
      }
    }

    if (submitBtn) {
      submitBtn.disabled = paymentSessionExpired;
      submitBtn.textContent = paymentSessionExpired
        ? 'Payment Cancelled (15:00 Expired)'
        : 'Confirm Payment & Submit Registration →';
    }

    if (paiseBadge) {
      if (paymentSessionExpired) {
        paiseBadge.style.background = 'var(--crimson-bg)';
        paiseBadge.style.borderColor = 'rgba(239,68,68,0.45)';
        paiseBadge.style.color = '#fca5a5';
        paiseBadge.textContent = '✕ Payment Cancelled • 15:00 Expired';
      } else {
        paiseBadge.style.background = 'rgba(16,185,129,0.12)';
        paiseBadge.style.borderColor = 'rgba(16,185,129,0.38)';
        paiseBadge.style.color = '#6ee7b7';
      }
    }
    updateTimerCardDisplay();
    updateActiveHoldBanner();
  }

  function updateTimerCardDisplay() {
    const card = document.getElementById('pay-timer-card');
    const clockEl = document.getElementById('pay-timer-clock');
    const barFill = document.getElementById('pay-timer-bar-fill');
    const titleEl = document.getElementById('pay-timer-title');
    const subEl = document.getElementById('pay-timer-sub');
    if (!card) return;

    if (paymentSessionExpired || !lockedHoldExpiresAt || Date.now() >= Number(lockedHoldExpiresAt)) {
      card.classList.remove('is-warning');
      card.classList.add('is-expired');
      if (clockEl) clockEl.textContent = '00:00';
      if (barFill) barFill.style.width = '0%';
      if (titleEl) titleEl.textContent = '15:00 Window Expired';
      if (subEl) subEl.textContent = 'Slot released — click Generate New QR to get a fresh amount.';
      return;
    }

    const msLeft = Math.max(0, Number(lockedHoldExpiresAt) - Date.now());
    const { secsLeft, clock } = formatCountdownClock(msLeft);
    const totalSecs = Math.round(HOLD_DURATION_MS / 1000);
    const pct = Math.max(0, Math.min(100, (secsLeft / totalSecs) * 100));
    const isWarning = secsLeft > 0 && secsLeft <= 300;

    card.classList.remove('is-expired');
    card.classList.toggle('is-warning', isWarning);
    if (clockEl) clockEl.textContent = clock;
    if (barFill) barFill.style.width = `${pct.toFixed(1)}%`;
    if (titleEl) {
      titleEl.textContent = isWarning ? 'Hurry — Less Than 5 Mins Left!' : 'Payment Reservation Active';
    }
    if (subEl) {
      subEl.textContent = isWarning
        ? 'Complete your exact UPI payment now before this paise slot releases.'
        : 'Saved for 15 mins • Keeps running across page refreshes & app switches';
    }
  }

  function updatePaiseBadgeDisplay(paise, baseTotal, payable) {
    const formatted = Number(payable || 0).toFixed(2);
    const amtEl = document.getElementById('pay-amount-display');
    if (amtEl) amtEl.textContent = formatINR(payable);
    const copyAmtEl = document.getElementById('bk-exact-amount');
    if (copyAmtEl) copyAmtEl.textContent = formatted;
    const heroCopyEl = document.getElementById('pay-copy-amount-val');
    if (heroCopyEl) heroCopyEl.textContent = `₹${formatted}`;

    const paiseBadge = document.getElementById('pay-paise-badge');
    if (paiseBadge && !paymentSessionExpired) {
      const paiseTxt = String(paise).padStart(2, '0');
      paiseBadge.textContent = `● Unique Code: .${paiseTxt} paise • Active`;
    }

    const paiseSub = document.getElementById('pay-paise-sub');
    if (paiseSub) {
      const paiseTxt = String(paise).padStart(2, '0');
      const extraRupees = Math.max(0, Math.floor(payable) - Math.floor(baseTotal));
      paiseSub.textContent =
        extraRupees > 0
          ? `Base ${formatINR(baseTotal)} + ₹${extraRupees}.${paiseTxt} unique identifier`
          : `Base ${formatINR(baseTotal)} + ₹0.${paiseTxt} unique identifier`;
    }

    updateTimerCardDisplay();
    updateActiveHoldBanner();
  }

  function tickHoldTimer() {
    if (!lockedHoldExpiresAt) {
      stopPaiseHoldTimer();
      updateActiveHoldBanner();
      return;
    }
    const msLeft = Number(lockedHoldExpiresAt) - Date.now();
    const secsLeft = Math.max(0, Math.ceil(msLeft / 1000));
    updateTimerCardDisplay();
    updateActiveHoldBanner();
    if (secsLeft <= 0) {
      const wasStep3 = currentStep === 3;
      if (lockedBaseTotal && lockedPaiseOffset) {
        rememberPaiseOffset(lockedBaseTotal, lockedPaiseOffset);
      }
      releasePaiseHold(true);
      if (wasStep3) {
        setPaymentExpiredUi(true);
        saveBookingDraft();
        toast('15-minute payment window expired — QR & amount released.');
      } else {
        paymentSessionExpired = false;
        saveBookingDraft();
        toast('Your 15-minute reserved amount expired. A fresh paise will be assigned at checkout.');
      }
    }
  }

  function startPaiseHoldTimer() {
    stopPaiseHoldTimer();
    if (!lockedHoldExpiresAt) return;
    tickHoldTimer();
    if (!lockedHoldExpiresAt) return;
    paiseHoldTimer = setInterval(tickHoldTimer, 1000);
  }

  function clearScreenshotSelection() {
    screenshotFile = null;
    const fileInput = document.getElementById('pay-screenshot');
    const previewImg = document.getElementById('screenshot-preview-img');
    const ph = document.getElementById('screenshot-placeholder');
    const pw = document.getElementById('screenshot-preview-wrap');
    if (fileInput) fileInput.value = '';
    if (previewImg) {
      previewImg.removeAttribute('src');
      previewImg.style.display = 'none';
    }
    if (ph) ph.style.display = 'block';
    if (pw) pw.style.display = 'none';
  }

  async function cancelPayment() {
    if (!window.confirm('Cancel this payment and release your reserved amount? No booking will be submitted.')) {
      return;
    }
    await releasePaiseHold(true);
    setPaymentExpiredUi(false);
    clearScreenshotSelection();
    const utrEl = document.getElementById('pay-utr');
    const noteEl = document.getElementById('pay-note');
    if (utrEl) utrEl.value = '';
    if (noteEl) noteEl.value = '';
    goStep(1);
    saveBookingDraft();
    toast('Payment cancelled and unique paise slot released.');
  }

  async function restartPaymentSession() {
    await releasePaiseHold(true);
    setPaymentExpiredUi(false);
    await renderPaymentStep({ forceNew: true });
    saveBookingDraft();
    toast('New 15-minute payment QR generated.', 'success');
  }

  async function pickFreshPreferredPaise(baseTotal, extraExcluded = new Set()) {
    const taken = new Set();
    try {
      const { data: takenArr } = await SB.client.rpc('get_taken_paise', { p_base_amount: baseTotal });
      if (Array.isArray(takenArr)) {
        for (const p of takenArr) taken.add(Number(p));
      }
    } catch {
      // Fallback safely if RPC check fails
    }

    const recent = getRecentPaiseSet(baseTotal);
    const fresh = [];
    const fallbackNotLast = [];
    const availableServer = [];

    for (let p = 1; p <= 99; p++) {
      if (taken.has(p) || extraExcluded.has(p)) continue;
      availableServer.push(p);
      if (!recent.has(p)) {
        fresh.push(p);
      } else if (!lastExcludedPaise || Number(lastExcludedPaise.baseTotal) !== Math.floor(baseTotal) || Number(lastExcludedPaise.paise) !== p) {
        fallbackNotLast.push(p);
      }
    }

    const pool =
      fresh.length > 0
        ? fresh
        : fallbackNotLast.length > 0
          ? fallbackNotLast
          : availableServer.length > 0
            ? availableServer
            : Array.from({ length: 99 }, (_, i) => i + 1);
    return {
      chosen: pool[Math.floor(Math.random() * pool.length)],
      hasFreshAlternative: fresh.length > 0
    };
  }

  async function assignUniquePaiseAmount(baseTotal, options = {}) {
    const { keepExisting = false, forceNew = false } = options;
    const hasLiveExisting =
      !forceNew &&
      lockedBaseTotal === baseTotal &&
      Number(lockedPaiseOffset) >= 1 &&
      Boolean(lockedHoldExpiresAt) &&
      Date.now() < Number(lockedHoldExpiresAt);

    if (keepExisting && hasLiveExisting) {
      if (!lockedPayableAmount) {
        lockedPayableAmount = Number((baseTotal + Number(lockedPaiseOffset) / 100).toFixed(2));
      }
      startPaiseHoldTimer();
      return { amount: lockedPayableAmount, paise: lockedPaiseOffset, expiresAt: lockedHoldExpiresAt };
    }

    const preservedExpiresAt = hasLiveExisting ? Number(lockedHoldExpiresAt) : null;
    const existingPaise = hasLiveExisting ? Number(lockedPaiseOffset) : null;

    if (forceNew && currentUser) {
      await releasePaiseHold(true);
    }

    try {
      let candidatePref = existingPaise;
      let recentSet = getRecentPaiseSet(baseTotal);
      let hadFreshAlt = false;

      if (!hasLiveExisting) {
        const picked = await pickFreshPreferredPaise(baseTotal);
        candidatePref = picked.chosen;
        hadFreshAlt = picked.hasFreshAlternative;
      }

      const holdMinutes = hasLiveExisting
        ? Math.max(5, Math.min(15, Math.ceil((preservedExpiresAt - Date.now()) / 60000)))
        : 15;

      let { data, error } = await SB.client.rpc('claim_unique_paise', {
        p_base_amount: baseTotal,
        p_hold_minutes: holdMinutes,
        p_preferred_paise: candidatePref
      });
      let row = Array.isArray(data) ? data[0] : data;

      // If allocating fresh and Postgres had a stale hold repeating a recently used paise while a fresh one exists, clear & re-roll once
      if (!hasLiveExisting && !error && row && recentSet.has(Number(row.paise)) && hadFreshAlt) {
        const extraSkip = new Set([Number(row.paise)]);
        await Promise.resolve(SB.client.rpc('release_paise_hold')).catch(() => {});
        const retryPick = await pickFreshPreferredPaise(baseTotal, extraSkip);
        const retryRes = await SB.client.rpc('claim_unique_paise', {
          p_base_amount: baseTotal,
          p_hold_minutes: 15,
          p_preferred_paise: retryPick.chosen
        });
        if (!retryRes.error) {
          const retryRow = Array.isArray(retryRes.data) ? retryRes.data[0] : retryRes.data;
          if (retryRow && Number(retryRow.paise) >= 1) row = retryRow;
        }
      }

      if (!error && row && Number(row.paise) >= 1) {
        const assignedPaise = Number(row.paise);
        const serverExpires = row.expires_at ? Date.parse(row.expires_at) : Date.now() + HOLD_DURATION_MS;
        lockedBaseTotal = baseTotal;
        lockedPaiseOffset = assignedPaise;
        lockedPayableAmount = Number(Number(row.total_amount).toFixed(2));
        if (hasLiveExisting && assignedPaise === existingPaise && preservedExpiresAt) {
          lockedHoldExpiresAt = Math.min(preservedExpiresAt, serverExpires);
        } else {
          lockedHoldExpiresAt = Math.min(Date.now() + HOLD_DURATION_MS, serverExpires);
        }
        rememberPaiseOffset(baseTotal, assignedPaise);
        startPaiseHoldTimer();
        saveBookingDraft();
        return { amount: lockedPayableAmount, paise: lockedPaiseOffset, expiresAt: lockedHoldExpiresAt };
      }
    } catch {
      // fallback to pickFreshPreferredPaise if claim_unique_paise RPC is unavailable
    }

    if (hasLiveExisting) {
      lockedPayableAmount = Number((baseTotal + existingPaise / 100).toFixed(2));
      lockedHoldExpiresAt = preservedExpiresAt;
      startPaiseHoldTimer();
      saveBookingDraft();
      return { amount: lockedPayableAmount, paise: existingPaise, expiresAt: lockedHoldExpiresAt };
    }

    const picked = await pickFreshPreferredPaise(baseTotal);
    const chosen = picked.chosen;
    lockedBaseTotal = baseTotal;
    lockedPaiseOffset = chosen;
    lockedPayableAmount = Number((baseTotal + chosen / 100).toFixed(2));
    lockedHoldExpiresAt = Date.now() + HOLD_DURATION_MS;
    rememberPaiseOffset(baseTotal, chosen);
    startPaiseHoldTimer();
    saveBookingDraft();
    return { amount: lockedPayableAmount, paise: chosen, expiresAt: lockedHoldExpiresAt };
  }

  async function renderPaymentStep(options = {}) {
    setPaymentExpiredUi(false);
    const tier = getSelectedTier();
    const baseTotal = Number(tier.price) * quantity;
    const { amount: payable, paise } = await assignUniquePaiseAmount(baseTotal, options);
    const bank = config.bank || {};
    const outroom = config.outroom || {};

    updatePaiseBadgeDisplay(paise, baseTotal, payable);

    document.getElementById('pay-instructions').textContent = bank.instructions || '';
    document.getElementById('bk-upi').textContent = bank.upiId || 'kratheesh2021-1@okaxis';

    const toggleBankRow = (rowId, valId, value) => {
      const row = document.getElementById(rowId);
      const valEl = document.getElementById(valId);
      const clean = String(value || '').trim();
      if (row) row.style.display = clean ? 'flex' : 'none';
      if (valEl && clean) valEl.textContent = clean;
    };
    toggleBankRow('bk-row-accname', 'bk-acc-name', bank.accountName);
    toggleBankRow(
      'bk-row-bank',
      'bk-bank-name',
      bank.bankName ? `${bank.bankName}${bank.branch ? ` • ${bank.branch}` : ''}` : ''
    );
    toggleBankRow('bk-row-accnum', 'bk-acc-num', bank.accountNumber);
    toggleBankRow('bk-row-ifsc', 'bk-ifsc', bank.ifsc);

    const outBox = document.getElementById('outroom-pay-box');
    const outLink = document.getElementById('outroom-pay-link');
    if (outroom.enabled && outroom.eventUrl) {
      outBox.style.display = 'block';
      const url = new URL(outroom.eventUrl);
      if (currentUser?.email) url.searchParams.set('email', currentUser.email);
      outLink.href = url.toString();
    } else {
      outBox.style.display = 'none';
    }

    const switchWrap = document.getElementById('qr-mode-switch');
    const customBtn = document.getElementById('btn-qr-custom');
    if (bank.customQrUrl) {
      if (switchWrap) switchWrap.style.display = 'inline-flex';
      if (customBtn) customBtn.style.display = 'inline-flex';
      qrMode = 'custom';
    } else {
      if (switchWrap) switchWrap.style.display = 'none';
      if (customBtn) customBtn.style.display = 'none';
      qrMode = 'static';
    }
    await updateQrDisplay(payable);
  }

  async function setQrMode(mode) {
    if (paymentSessionExpired) {
      toast('Payment expired — click "Generate New QR" first.');
      return;
    }
    qrMode = mode;
    const tier = getSelectedTier();
    const baseTotal = Number(tier.price) * quantity;
    const { amount: payable } = await assignUniquePaiseAmount(baseTotal, { keepExisting: true });
    await updateQrDisplay(payable);
  }

  async function updateQrDisplay(total) {
    const bank = config.bank || {};
    const img = document.getElementById('payment-qr-img');
    const caption = document.getElementById('qr-caption');
    const btnCustom = document.getElementById('btn-qr-custom');
    const btnDyn = document.getElementById('btn-qr-dynamic');
    const btnStatic = document.getElementById('btn-qr-static');
    const deepLinkEl = document.getElementById('upi-deep-link');
    const upiId = bank.upiId || 'kratheesh2021-1@okaxis';

    if (btnCustom) {
      btnCustom.classList.toggle('btn-primary', qrMode === 'custom');
      btnCustom.classList.toggle('btn-secondary', qrMode !== 'custom');
    }
    if (btnDyn) {
      btnDyn.classList.toggle('btn-primary', qrMode === 'dynamic');
      btnDyn.classList.toggle('btn-secondary', qrMode !== 'dynamic');
    }
    if (btnStatic) {
      btnStatic.classList.toggle('btn-primary', qrMode === 'static');
      btnStatic.classList.toggle('btn-secondary', qrMode !== 'static');
    }

    const baseParts = [
      `pa=${encodeURIComponent(upiId)}`,
      `pn=${encodeURIComponent(bank.accountName || 'TEDx CS Academy Coimbatore Youth')}`,
      'cu=INR'
    ];
    const upiQuery = baseParts.join('&');
    const copyAmtEl = document.getElementById('bk-exact-amount');
    if (copyAmtEl) copyAmtEl.textContent = Number(total).toFixed(2);
    const heroCopyEl = document.getElementById('pay-copy-amount-val');
    if (heroCopyEl) heroCopyEl.textContent = `₹${Number(total).toFixed(2)}`;
    const guideUpiEl = document.getElementById('guide-upi-id');
    if (guideUpiEl) guideUpiEl.textContent = upiId;
    const guideAmtEl = document.getElementById('guide-exact-amt');
    if (guideAmtEl) guideAmtEl.textContent = `₹${Number(total).toFixed(2)}`;

    if (deepLinkEl) {
      const lblEl = document.getElementById('gpay-btn-label');
      const gpayAmtEl = document.getElementById('gpay-btn-amount');
      if (lblEl) lblEl.textContent = 'Copy UPI ID & Open';
      if (gpayAmtEl) gpayAmtEl.textContent = `Enter ₹${Number(total).toFixed(2)}`;
    }

    if (qrMode === 'custom' && bank.customQrUrl) {
      img.src = bank.customQrUrl;
      caption.textContent = `Official Bank QR • Enter exact ${formatINR(total)}`;
      return;
    }

    try {
      const res = await fetch(
        `/api/upi-qr?amount=0&pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(bank.accountName || 'TEDx CS Academy Coimbatore Youth')}&note=`
      );
      const data = await res.json();
      img.src = data.dataUrl;
      caption.textContent = `Scan QR & enter exact ${formatINR(total)} (including paise)`;
    } catch {
      caption.textContent = `Pay ${formatINR(total)} to ${upiId}`;
    }
  }

  function copyUpiAndOpenGpay() {
    if (paymentSessionExpired) {
      toast('Payment expired — click "Generate New QR" first.');
      return;
    }
    const bank = config?.bank || {};
    const upiId = bank.upiId || 'kratheesh2021-1@okaxis';
    const amtTxt = lockedPayableAmount ? `₹${Number(lockedPayableAmount).toFixed(2)}` : '';
    copyText(
      upiId,
      `UPI ID copied (${upiId})! In Google Pay tap "Pay UPI ID" & enter ${amtTxt || 'the exact amount'}`
    );

    const ua = navigator.userAgent || '';
    // Open Google Pay app directly WITHOUT a upi://pay payment-intent URL
    // (NPCI / Google Pay blocks web-initiated upi://pay intents on personal @okaxis VPAs)
    if (/Android/i.test(ua)) {
      window.location.href =
        'intent://#Intent;scheme=tez;package=com.google.android.apps.nbu.paisa.user;end';
    } else if (/iPhone|iPad|iPod/i.test(ua)) {
      window.location.href = 'tez://';
    }
  }

  function downloadQrImage() {
    const img = document.getElementById('payment-qr-img');
    if (!img || !img.src) {
      toast('QR code is still loading.');
      return;
    }
    const filename = `tedx-payment-qr-${lockedPayableAmount ? Number(lockedPayableAmount).toFixed(2) : 'upi'}.png`;
    const triggerDownload = (href) => {
      const a = document.createElement('a');
      a.href = href;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast('QR saved! In Google Pay tap "Scan any QR" → "Upload from gallery" (for ≤ ₹2,000).', 'success');
    };

    try {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 640;
      const ctx = canvas.getContext('2d');
      if (ctx && img.complete && img.naturalWidth > 0) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, 640, 640);
        ctx.drawImage(img, 48, 48, 544, 544);
        triggerDownload(canvas.toDataURL('image/png'));
        return;
      }
    } catch {
      // Fallback if external custom QR URL blocks canvas read
    }
    triggerDownload(img.src);
  }

  function copyBankField(field) {
    const val = config?.bank?.[field];
    if (val) copyText(val, 'Copied');
  }

  function copyExactAmount() {
    const val = lockedPayableAmount ? Number(lockedPayableAmount).toFixed(2) : document.getElementById('bk-exact-amount')?.textContent?.trim();
    if (val && val !== '0.00') copyText(val, 'Copied Exact Amount');
  }

  function setDefaultPayDate() {
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    const el = document.getElementById('pay-date');
    if (el && !el.value) el.value = now.toISOString().slice(0, 16);
  }

  function initDropzone() {
    const zone = document.getElementById('screenshot-dropzone');
    const input = document.getElementById('pay-screenshot');
    if (!zone || !input) return;

    zone.addEventListener('click', () => input.click());
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.classList.add('dragover');
    });
    zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('dragover');
      if (e.dataTransfer.files?.[0]) handleScreenshotSelect(e.dataTransfer.files[0]);
    });
    input.addEventListener('change', (e) => {
      if (e.target.files?.[0]) handleScreenshotSelect(e.target.files[0]);
    });
  }

  function inferMimeFromExt(nameOrExt) {
    const ext = String(nameOrExt || '').split('.').pop().toLowerCase();
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'pdf') return 'application/pdf';
    if (ext === 'png') return 'image/png';
    return '';
  }

  function handleScreenshotSelect(file) {
    const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'application/pdf'];
    const mime = file.type || inferMimeFromExt(file.name);
    if (!allowed.includes(mime)) {
      toast('Only PNG, JPG, WEBP, or PDF files are allowed.');
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      toast('Payment screenshot must be under 6 MB.');
      return;
    }

    screenshotFile = file;
    document.getElementById('screenshot-placeholder').style.display = 'none';
    document.getElementById('screenshot-preview-wrap').style.display = 'block';
    document.getElementById('screenshot-filename').textContent = `${file.name} (${(file.size / 1024).toFixed(0)} KB)`;

    const previewImg = document.getElementById('screenshot-preview-img');
    if (mime.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = (ev) => {
        previewImg.src = ev.target.result;
        previewImg.style.display = 'inline-block';
      };
      reader.readAsDataURL(file);
    } else {
      previewImg.style.display = 'none';
    }
  }

  async function submitBooking() {
    if (submitInFlight) return;
    if (!currentUser) {
      toast('Please sign in with Google first.');
      return;
    }

    if (paymentSessionExpired || (lockedHoldExpiresAt && Date.now() >= lockedHoldExpiresAt)) {
      releasePaiseHold(true);
      setPaymentExpiredUi(true);
      toast('15-minute payment window expired — please click "Generate New QR" first.');
      return;
    }

    if (quantity < 1 || quantity > MAX_TICKETS_PER_ACCOUNT) {
      toast('Please select a valid ticket quantity (1–5).');
      goStep(1);
      return;
    }

    if (!validateStep2()) {
      goStep(2);
      return;
    }
    if (attendeesDraft.length < 1 || attendeesDraft.length > MAX_TICKETS_PER_ACCOUNT) {
      toast('Please select a valid ticket quantity (1–5).');
      goStep(1);
      return;
    }

    const utrEl = document.getElementById('pay-utr');
    const rawUtr = (utrEl?.value || '').trim().replace(/\s+/g, '').toUpperCase();
    const method = document.getElementById('pay-method').value;
    const payDate = document.getElementById('pay-date').value;
    const noteEl = document.getElementById('pay-note');
    const payNote = (noteEl?.value || '').trim();
    const noteErrEl = document.getElementById('err-pay-note');

    if (payNote.length < 2) {
      noteEl?.classList.add('is-invalid');
      if (noteErrEl) {
        noteErrEl.textContent = 'Please enter the sender name (name on the GPay / UPI account used to pay).';
        noteErrEl.className = 'field-msg is-error';
      }
      toast('Please enter the Sender Name before submitting.');
      noteEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      noteEl?.focus();
      return;
    }
    noteEl?.classList.remove('is-invalid');
    if (noteErrEl) {
      noteErrEl.textContent = 'Required so organizers can match your UPI transfer if needed';
      noteErrEl.className = 'field-msg';
    }

    if (rawUtr && !/^[A-Z0-9\-/]{6,40}$/.test(rawUtr)) {
      utrEl?.classList.add('is-invalid');
      toast('If entering a UTR / Transaction ID, enter 6–40 letters/digits without spaces (or leave blank for paise auto-match).');
      utrEl?.focus();
      return;
    }
    utrEl?.classList.remove('is-invalid');

    const tier = getSelectedTier();
    const st = getTierWindowState(tier);
    if (!tier || !st.open) {
      toast(tier ? `${tier.name}: ${st.label}` : 'Registration is closed.');
      return;
    }
    if (tier.remaining < attendeesDraft.length) {
      toast('Not enough seats available for this booking.');
      return;
    }

    const btn = document.getElementById('submit-booking-btn');
    submitInFlight = true;
    btn.disabled = true;
    btn.textContent = 'Submitting & Generating E-Tickets...';

    try {
      // 0a. Re-verify per-account max 5 ticket limit AND live seat availability in Supabase
      const [
        { count: liveOwnedCount, error: cntErr },
        { data: liveCounts, error: seatsErr }
      ] = await Promise.all([
        SB.client
          .from('tickets')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', currentUser.id)
          .in('status', ['PENDING_VERIFICATION', 'VERIFIED']),
        SB.client.rpc('get_tier_counts')
      ]);
      if (!cntErr && typeof liveOwnedCount === 'number') {
        userBookedCount = liveOwnedCount;
        if (liveOwnedCount + attendeesDraft.length > MAX_TICKETS_PER_ACCOUNT) {
          throw new Error(
            `Maximum ${MAX_TICKETS_PER_ACCOUNT} tickets allowed per Google account. You already have ${liveOwnedCount} ticket(s).`
          );
        }
      }
      if (!seatsErr && Array.isArray(liveCounts)) {
        const countMap = {};
        for (const c of liveCounts) countMap[c.tier_id] = Number(c.booked_count || 0);
        const totalCap = Number(config?.event?.totalCapacity || 100);
        const totalSold = Object.values(countMap).reduce((s, n) => s + n, 0);
        const tierRem = Math.max(0, Number(tier.quota || 0) - (countMap[tier.id] || 0));
        const liveRemaining = Math.min(tierRem, Math.max(0, totalCap - totalSold));
        if (liveRemaining < attendeesDraft.length) {
          throw new Error(
            liveRemaining === 0
              ? `${tier.name} is now sold out.`
              : `Only ${liveRemaining} seat(s) remaining right now.`
          );
        }
      }

      const bookingRef = `TEDX-BK-${SB.generateCode(6)}`;
      const unitPrice = Number(tier.price);
      const baseTotal = unitPrice * attendeesDraft.length;
      const hasLockedSnapshot =
        lockedBaseTotal === baseTotal && Number(lockedPaiseOffset) >= 1 && Number(lockedPayableAmount) > 0;
      const lockedSnapshotAmount = hasLockedSnapshot ? Number(lockedPayableAmount) : null;
      const lockedSnapshotPaise = hasLockedSnapshot ? Number(lockedPaiseOffset) : null;

      // 1. Upload payment screenshot to Supabase Storage (if provided)
      let screenshotPath = '';
      if (screenshotFile) {
        const ext = (screenshotFile.name.split('.').pop() || 'png').toLowerCase();
        const uploadMime = screenshotFile.type || inferMimeFromExt(ext) || 'image/png';
        const objectPath = `screenshots/${currentUser.id}/${Date.now()}_${SB.generateCode(6)}.${ext}`;
        const { error: upErr } = await SB.client.storage
          .from(SB.STORAGE_BUCKET)
          .upload(objectPath, screenshotFile, { upsert: false, contentType: uploadMime });
        if (upErr) throw new Error(`Screenshot upload failed: ${upErr.message}`);
        const { data: pub } = SB.client.storage.from(SB.STORAGE_BUCKET).getPublicUrl(objectPath);
        screenshotPath = pub?.publicUrl || '';
      }

      let totalAmount = lockedSnapshotAmount;
      let usedPaise = lockedSnapshotPaise;
      if (!totalAmount || !usedPaise) {
        const assigned = await assignUniquePaiseAmount(baseTotal, { keepExisting: true });
        totalAmount = assigned.amount;
        usedPaise = assigned.paise;
      }
      const utr = rawUtr || `PAISE-${String(usedPaise).padStart(2, '0')}-${bookingRef}`;
      const combinedNote = payNote
        ? `${payNote} • Exact Paid: ${formatINR(totalAmount)}`
        : `Exact Paid: ${formatINR(totalAmount)} (Unique .${String(usedPaise).padStart(2, '0')}p)`;
      const primary = attendeesDraft[0];

      // 2. Insert booking into Supabase Postgres
      const { data: bookingRow, error: bkErr } = await SB.client
        .from('bookings')
        .insert({
          user_id: currentUser.id,
          user_email: currentUser.email,
          booking_ref: bookingRef,
          primary_name: primary.fullName.trim(),
          primary_email: primary.email.trim().toLowerCase(),
          primary_phone: primary.phone.trim(),
          tier_id: tier.id,
          tier_name: tier.name,
          unit_price: unitPrice,
          quantity: attendeesDraft.length,
          total_amount: totalAmount,
          payment_method: method,
          payment_provider: method.includes('Outroom') ? 'OUTROOM' : rawUtr ? 'DIRECT' : 'PAISE_MATCH',
          utr_number: utr,
          payment_date: payDate,
          payment_note: combinedNote,
          screenshot_path: screenshotPath,
          status: 'PENDING_VERIFICATION'
        })
        .select()
        .single();

      if (bkErr) {
        if (bkErr.message?.includes('PAISE_TAKEN') || bkErr.message?.includes('idx_bookings_unique_verified_paise')) {
          const { amount: freshAmt, paise: freshPaise } = await assignUniquePaiseAmount(baseTotal, { forceNew: true });
          updatePaiseBadgeDisplay(freshPaise, baseTotal, freshAmt);
          await updateQrDisplay(freshAmt);
          throw new Error(
            `Your checkout hold expired and that unique amount was claimed by another payer. Updated to ${formatINR(freshAmt)} — please complete payment with this refreshed amount.`
          );
        }
        if (bkErr.message?.includes('idx_bookings_utr') || bkErr.code === '23505') {
          throw new Error(`UTR / Transaction Reference (${utr}) is already submitted.`);
        }
        throw new Error(bkErr.message || 'Could not save booking.');
      }

      // 3. Insert attendee ticket rows
      const ticketRowsToInsert = attendeesDraft.map((att) => {
        const ticketId = `TEDXCSA-26-${SB.generateCode(6)}`;
        return {
          user_id: currentUser.id,
          ticket_id: ticketId,
          booking_id: bookingRow.id,
          booking_ref: bookingRef,
          barcode_payload: ticketId.replace(/-/g, ''),
          signature: SB.generateCode(12),
          tier_id: tier.id,
          tier_name: tier.name,
          seat_zone: tier.seatZone || 'CS Hall Main Arena',
          full_name: att.fullName.trim(),
          email: att.email.trim().toLowerCase(),
          phone: att.phone.trim(),
          dob: att.dob,
          age: SB.calculateAge(att.dob),
          gender: att.gender,
          category: att.category,
          institution: att.institution,
          campus: att.campus,
          grade_or_role: att.gradeOrRole,
          roll_or_id: att.rollOrId,
          city: att.city,
          dietary: att.dietary,
          tshirt_size: att.tshirtSize,
          emergency_name: att.emergencyName.trim(),
          emergency_phone: att.emergencyPhone.trim(),
          referral_source: att.referralSource,
          status: 'PENDING_VERIFICATION',
          checked_in: false
        };
      });

      const { data: createdTickets, error: tkErr } = await SB.client
        .from('tickets')
        .insert(ticketRowsToInsert)
        .select();

      if (tkErr) throw new Error(tkErr.message || 'Could not create tickets.');

      await SB.client.from('audit_logs').insert({
        actor_id: currentUser.id,
        action: 'BOOKING_CREATED',
        actor: currentUser.email,
        target_id: bookingRef,
        details: { quantity: attendeesDraft.length, totalAmount, utrNumber: utr }
      });

      showBookingResult({
        bookingRef,
        status: bookingRow.status,
        tickets: (createdTickets || []).map((t) => ({
          ticketId: t.ticket_id,
          fullName: t.full_name,
          tierName: t.tier_name,
          seatZone: t.seat_zone,
          status: t.status
        }))
      });
      scrollToBookingPanel('#step-panel-result');

      toast('Booking submitted! Verification may take up to 1 day (24 hours).', 'success');
      clearBookingDraft();
      releasePaiseHold(false);
      config = await loadConfigFromSupabaseOrApi();
      renderEventMeta();
      renderTiers();
      await refreshAccountTicketCount(currentUser);
    } catch (err) {
      toast(err.message || 'Submission failed.');
    } finally {
      submitInFlight = false;
      btn.disabled = false;
      btn.textContent = 'Confirm Payment & Submit Registration →';
    }
  }

  function showBookingResult(data) {
    document.getElementById('step-panel-1').style.display = 'none';
    document.getElementById('step-panel-2').style.display = 'none';
    document.getElementById('step-panel-3').style.display = 'none';
    document.getElementById('step-panel-result').style.display = 'block';

    const isVerified = data.status === 'VERIFIED';
    document.getElementById('result-booking-ref').textContent = data.bookingRef;
    const badgeEl = document.getElementById('result-badge');
    const titleEl = document.getElementById('result-title');
    if (badgeEl) badgeEl.textContent = isVerified ? 'VERIFIED PASS READY' : 'STILL VERIFYING PAYMENT';
    if (titleEl) titleEl.textContent = isVerified ? 'Your TEDx Pass Is Ready!' : 'Registration Received — Still Verifying';
    document.getElementById('result-subtitle').textContent = isVerified
      ? 'Your payment is verified! Download or print your official E-Ticket below.'
      : 'Your booking is recorded, and your payment is currently being verified. It may take up to 1 day (24 hours) for verification. Your E-Ticket will unlock automatically once verified.';

    const list = document.getElementById('result-tickets-list');
    list.innerHTML = (data.tickets || [])
      .map(
        (t) => `
      <div class="attendee-box" style="margin-bottom:0;display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;">
        <div>
          <div style="font-weight:800;font-size:1.05rem;">${escapeHtml(t.fullName)}</div>
          <div style="font-size:0.84rem;color:var(--text-secondary);margin-top:2px;">
            ${escapeHtml(t.tierName)}
          </div>
          <div style="font-family:var(--font-mono);font-size:0.85rem;color:#fff;margin-top:6px;">
            Ref: <strong>${escapeHtml(t.ticketId)}</strong>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          ${statusBadge(t.status)}
          ${
            t.status === 'VERIFIED'
              ? `<a href="/ticket?id=${encodeURIComponent(t.ticketId)}&download=1" class="btn btn-primary btn-sm">⬇ Download E-Ticket</a>`
              : `<a href="/ticket?id=${encodeURIComponent(t.ticketId)}" class="btn btn-secondary btn-sm">View Still Verifying Page →</a>`
          }
        </div>
      </div>`
      )
      .join('');

    const primaryLink = document.getElementById('result-primary-ticket-link');
    if (primaryLink) {
      primaryLink.textContent = isVerified ? '⬇ Download Official E-Ticket →' : 'View Verification Status Page →';
      if (data.tickets?.[0]) {
        primaryLink.href = isVerified
          ? `/ticket?id=${encodeURIComponent(data.tickets[0].ticketId)}&download=1`
          : `/ticket?id=${encodeURIComponent(data.tickets[0].ticketId)}`;
      }
    }
  }

  function resetBooking() {
    clearBookingDraft();
    attendeesDraft = [];
    quantity = 1;
    releasePaiseHold();
    setPaymentExpiredUi(false);
    clearScreenshotSelection();
    document.getElementById('step1-qty').value = '1';
    updateQtyControlForAccount();
    document.getElementById('pay-utr').value = '';
    document.getElementById('pay-note').value = '';
    goStep(1);
    updateStep1Summary();
  }

  function initFaqAccordion() {
    const items = document.querySelectorAll('.faq-item');
    items.forEach((item) => {
      item.addEventListener('toggle', () => {
        if (item.open) {
          items.forEach((other) => {
            if (other !== item && other.open) other.open = false;
          });
        }
      });
    });
  }

  function initIntroAndMotion() {
    const intro = document.getElementById('tedx-intro');
    const skipBtn = document.getElementById('skip-intro-btn');
    let closed = false;
    let alreadySeen = false;
    try {
      alreadySeen = window.sessionStorage?.getItem('tedx_intro_seen') === '1';
    } catch {
      // ignore storage access issues
    }

    const markIntroSeen = () => {
      try {
        window.sessionStorage?.setItem('tedx_intro_seen', '1');
      } catch {
        // ignore storage access issues
      }
    };

    const maybeShowGuidelinesPopup = (delayMs) => {
      if (POST_EVENT_RECAP) return;
      if (!isGuidelinesHiddenForever()) {
        setTimeout(() => {
          openGuidelinesModal();
        }, delayMs);
      }
    };

    const finishIntro = (immediate = false) => {
      if (closed) return;
      closed = true;
      markIntroSeen();
      if (immediate) {
        if (intro) intro.style.display = 'none';
        document.body.classList.add('intro-ready');
        maybeShowGuidelinesPopup(250);
        return;
      }
      if (intro) intro.classList.add('is-leaving');
      document.body.classList.add('intro-ready');
      setTimeout(() => {
        if (intro) intro.style.display = 'none';
      }, 650);
      maybeShowGuidelinesPopup(700);
    };

    if (
      !intro ||
      alreadySeen ||
      pendingSceeneRedirect ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      finishIntro(true);
    } else {
      if (skipBtn) skipBtn.addEventListener('click', () => finishIntro(false));
      setTimeout(() => finishIntro(false), 1450);
    }

    const revealTargets = document.querySelectorAll('.reveal-on-scroll, .section, .speaker-card, .venue-card, .booking-panel, .faq-item');
    revealTargets.forEach((el) => el.classList.add('reveal-on-scroll'));

    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              entry.target.classList.add('is-revealed');
              io.unobserve(entry.target);
            }
          }
        },
        { threshold: 0.02, rootMargin: '0px 0px -10px 0px' }
      );
      revealTargets.forEach((el) => io.observe(el));
    } else {
      revealTargets.forEach((el) => el.classList.add('is-revealed'));
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    initIntroAndMotion();
    initFaqAccordion();
    init();
  });

  return {
    handleRegisterClick,
    openWalkthroughModal,
    closeWalkthroughModal,
    openGuidelinesModal,
    closeGuidelinesModal,
    openRegisterAuthModal,
    closeRegisterAuthModal,
    startGoogleLoginForSceene,
    selectTier,
    setQuantity,
    goStep,
    nextToStep2,
    nextToStep3,
    copyPrimaryToAll,
    setQrMode,
    cancelPayment,
    restartPaymentSession,
    copyBankField,
    copyExactAmount,
    copyUpiAndOpenGpay,
    downloadQrImage,
    submitBooking,
    resetBooking
  };
})();
