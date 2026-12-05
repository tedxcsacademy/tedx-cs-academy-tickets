window.BookingApp = (() => {
  const { escapeHtml, formatINR, renderLockup, statusBadge, toast, copyText } = window.TEDxBrand;
  const SB = window.TEDxSupabase;

  let config = null;
  let currentUser = null;
  let currentStep = 1;
  let selectedTierId = null;
  let quantity = 1;
  let attendeesDraft = [];
  let qrMode = 'dynamic';
  let screenshotFile = null;
  let countdownInterval = null;

  const CATEGORY_OPTIONS = [
    'CS Academy Student',
    'External Student (School / College)',
    'CS Academy Parent / Alumni',
    'Faculty / Staff',
    'General Guest / Professional'
  ];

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
      const tiers = map.tiers || [];
      const outroom = map.outroom || { enabled: false, eventUrl: '' };

      const totalCapacity = Number(event.totalCapacity || 100);
      const totalBooked = Object.values(counts).reduce((s, n) => s + n, 0);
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
          const sold = counts[t.id] || 0;
          const tierRem = Math.max(0, Number(t.quota || 0) - sold);
          return { ...t, sold, remaining: Math.min(tierRem, remainingTotal) };
        }),
        stats: { totalCapacity, totalBooked, remainingTotal }
      };
    } catch {
      const res = await fetch('/api/config');
      const fallback = await res.json();
      return { source: 'api', outroom: { enabled: false, eventUrl: '' }, ...fallback };
    }
  }

  async function init() {
    try {
      config = await loadConfigFromSupabaseOrApi();
      renderEventMeta();
      renderTiers();
      initStep1Controls();
      initDropzone();
      setDefaultPayDate();

      const session = await SB.getSession();
      applyAuthState(session?.user || null);

      SB.client.auth.onAuthStateChange((_event, nextSession) => {
        applyAuthState(nextSession?.user || null);
      });
    } catch (err) {
      toast('Could not load event configuration.');
    }
  }

  function applyAuthState(user) {
    currentUser = user;
    SB.renderNavUserChip(user, 'nav-user-slot');

    const gate = document.getElementById('booking-auth-gate');
    const flow = document.getElementById('booking-flow-wrap');
    const banner = document.getElementById('signed-in-user-banner');

    if (!user) {
      gate.style.display = 'block';
      flow.style.display = 'none';
      document.getElementById('gate-brand-lockup').innerHTML = renderLockup(config?.event || {});
      document.getElementById('gate-google-btn-wrap').innerHTML = SB.renderGoogleButton('Continue with Google', 'booking-google-btn');
      return;
    }

    gate.style.display = 'none';
    flow.style.display = 'block';

    const displayName = user.user_metadata?.full_name || user.user_metadata?.name || user.email;
    const avatar = user.user_metadata?.avatar_url || user.user_metadata?.picture || '';
    banner.style.display = 'flex';
    banner.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;">
        ${avatar ? `<img src="${escapeHtml(avatar)}" alt="" style="width:32px;height:32px;border-radius:50%;" referrerpolicy="no-referrer" />` : ''}
        <div>
          <div style="font-size:0.86rem;font-weight:800;color:#fff;">Signed in with Google: ${escapeHtml(displayName)}</div>
          <div style="font-size:0.76rem;color:#34d399;">${escapeHtml(user.email)} • Verified account</div>
        </div>
      </div>
      <div style="display:flex;gap:8px;">
        <a href="/ticket.html" class="btn btn-ghost btn-sm">My Tickets</a>
        <button type="button" class="btn btn-ghost btn-sm" onclick="window.TEDxSupabase.signOut()">Switch Account</button>
      </div>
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

    document.getElementById('hero-theme-title').textContent = ev.themeTitle || 'UNBOUND';
    document.getElementById('hero-theme-subtitle').textContent =
      ev.themeSubtitle || 'Ideas in Motion — Youth, Innovation & Courage';
    document.getElementById('hero-date').textContent = ev.dateDisplay || 'Friday, December 18, 2026';
    document.getElementById('hero-time').textContent = ev.timeDisplay || '09:00 AM – 04:30 PM IST';
    document.getElementById('hero-venue').textContent = ev.venueName || 'CS Hall, CS Academy Coimbatore';
    document.getElementById('footer-disclaimer').textContent = ev.disclaimer || 'x = independently organized TED event.';
    document.getElementById('footer-contact').textContent = `${ev.contactEmail || ''} • ${ev.contactPhone || ''}`;

    const totalCap = stats.totalCapacity || 100;
    const remaining = stats.remainingTotal ?? totalCap;
    const pct = Math.min(100, Math.round(((totalCap - remaining) / Math.max(1, totalCap)) * 100));
    document.getElementById('seats-remaining').textContent = remaining;
    document.getElementById('seats-total').textContent = totalCap;
    document.getElementById('capacity-fill').style.width = `${pct}%`;

    startCountdown(ev.dateISO || '2026-12-18');
  }

  function startCountdown(dateISO) {
    if (countdownInterval) clearInterval(countdownInterval);
    const target = new Date(`${dateISO}T08:15:00+05:30`).getTime();
    const tick = () => {
      const diff = target - Date.now();
      if (Number.isNaN(diff) || diff <= 0) {
        ['cd-days', 'cd-hours', 'cd-mins', 'cd-secs'].forEach((id) => {
          document.getElementById(id).textContent = '00';
        });
        return;
      }
      const d = Math.floor(diff / 86400000);
      const h = Math.floor((diff % 86400000) / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      document.getElementById('cd-days').textContent = String(d).padStart(2, '0');
      document.getElementById('cd-hours').textContent = String(h).padStart(2, '0');
      document.getElementById('cd-mins').textContent = String(m).padStart(2, '0');
      document.getElementById('cd-secs').textContent = String(s).padStart(2, '0');
    };
    tick();
    countdownInterval = setInterval(tick, 1000);
  }

  function renderTiers() {
    const tiers = (config.tiers || []).filter((t) => t.active !== false);
    if (!selectedTierId && tiers.length > 0) {
      const firstAvail = tiers.find((t) => t.remaining > 0) || tiers[0];
      selectedTierId = firstAvail.id;
    }

    const grid = document.getElementById('tiers-grid');
    grid.innerHTML = tiers
      .map((t) => {
        const isSel = t.id === selectedTierId;
        const soldOut = t.remaining <= 0;
        const perksHtml = (t.perks || []).map((p) => `<li>${escapeHtml(p)}</li>`).join('');
        const origHtml =
          t.originalPrice && Number(t.originalPrice) > Number(t.price)
            ? `<span style="text-decoration:line-through;color:var(--text-muted);font-size:1.1rem;font-weight:700;margin-left:8px;">${formatINR(t.originalPrice)}</span>`
            : '';
        return `
          <div class="tier-card ${isSel ? 'selected' : ''}" onclick="window.BookingApp.selectTier('${escapeHtml(t.id)}', true)">
            <span class="tier-badge">${escapeHtml(t.badge || 'PASS')}</span>
            <h3 class="tier-name">${escapeHtml(t.name)}</h3>
            <div class="tier-price">${formatINR(t.price)}${origHtml} <span>/ person</span></div>
            <p style="margin:0;font-size:0.84rem;color:var(--text-secondary);">${escapeHtml(t.description || '')}</p>
            <ul class="tier-perks">${perksHtml}</ul>
            <div class="tier-footer">
              <span style="color:${soldOut ? 'var(--crimson)' : 'var(--green)'};font-weight:700;">
                ${soldOut ? 'Sold Out' : `${t.remaining} seats left`}
              </span>
              <span style="font-weight:800;color:${isSel ? 'var(--ted-red)' : '#fff'};">
                ${isSel ? '✓ Selected' : 'Select →'}
              </span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function selectTier(tierId, scrollToBooking = false) {
    selectedTierId = tierId;
    renderTiers();
    const sel = document.getElementById('step1-tier');
    if (sel) sel.value = tierId;
    updateStep1Summary();
    if (scrollToBooking) {
      document.getElementById('book').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function initStep1Controls() {
    const tiers = (config.tiers || []).filter((t) => t.active !== false);
    const tierSelect = document.getElementById('step1-tier');
    const qtySelect = document.getElementById('step1-qty');

    tierSelect.innerHTML = tiers
      .map(
        (t) =>
          `<option value="${escapeHtml(t.id)}" ${t.remaining <= 0 ? 'disabled' : ''}>${escapeHtml(t.name)} — ${formatINR(t.price)} (${t.remaining} left)</option>`
      )
      .join('');
    if (selectedTierId) tierSelect.value = selectedTierId;

    tierSelect.addEventListener('change', () => {
      selectedTierId = tierSelect.value;
      renderTiers();
      updateStep1Summary();
    });

    qtySelect.addEventListener('change', () => {
      quantity = Number(qtySelect.value) || 1;
      updateStep1Summary();
    });

    updateStep1Summary();
  }

  function getSelectedTier() {
    return (config.tiers || []).find((t) => t.id === selectedTierId);
  }

  function updateStep1Summary() {
    const tier = getSelectedTier();
    if (!tier) return;
    const total = Number(tier.price) * quantity;
    document.getElementById('summary-tier-label').textContent = `${tier.name} × ${quantity}`;
    document.getElementById('summary-zone-label').textContent = `Zone: ${tier.seatZone || 'CS Hall Main Arena'} • ${tier.remaining} available`;
    document.getElementById('summary-total').textContent = formatINR(total);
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
        campus: 'Coimbatore (Kovaipudur)',
        gradeOrRole: '',
        rollOrId: '',
        city: 'Coimbatore',
        dietary: 'Veg',
        tshirtSize: 'M',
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
    if (category === 'CS Academy Parent / Alumni') {
      return {
        showCampus: true,
        instLabel: 'Affiliation / Ward Name',
        instPlaceholder: 'e.g. Parent of Aarav (Grade 9)',
        gradeLabel: 'Relation / Alumni Batch',
        gradePlaceholder: 'e.g. Parent / Class of 2022',
        idLabel: 'Ward Admission No. (Optional)',
        idPlaceholder: 'Optional'
      };
    }
    if (category === 'Faculty / Staff') {
      return {
        showCampus: true,
        instLabel: 'Institution',
        instPlaceholder: 'CS Academy',
        gradeLabel: 'Department & Designation',
        gradePlaceholder: 'e.g. Computer Science Faculty',
        idLabel: 'Staff ID',
        idPlaceholder: 'e.g. EMP-042'
      };
    }
    return {
      showCampus: false,
      instLabel: 'Organization / Company',
      instPlaceholder: 'e.g. Bosch / Independent',
      gradeLabel: 'Role / Designation',
      gradePlaceholder: 'e.g. Software Architect / Founder',
      idLabel: 'Govt / Work ID Last 4 Digits (Optional)',
      idPlaceholder: 'Optional'
    };
  }

  function calcAgeDisplay(dob) {
    if (!dob) return '';
    const age = SB.calculateAge(dob);
    return dob && age >= 0 && age <= 110 ? `${age} yrs` : '';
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
              <label>Full Name (as on E-Ticket &amp; Cert) <span class="req">*</span></label>
              <input class="input" data-idx="${idx}" data-field="fullName" value="${escapeHtml(att.fullName)}" placeholder="e.g. Ananya Krishnan" />
            </div>

            <div class="field">
              <label>Email Address <span class="req">*</span></label>
              <input type="email" class="input" data-idx="${idx}" data-field="email" value="${escapeHtml(att.email)}" placeholder="name@example.com" />
            </div>

            <div class="field">
              <label>Phone / WhatsApp Number <span class="req">*</span></label>
              <input type="tel" class="input" data-idx="${idx}" data-field="phone" value="${escapeHtml(att.phone)}" placeholder="+91 98765 43210" />
            </div>

            <div class="field">
              <label>Date of Birth <span class="req">*</span></label>
              <input type="date" class="input" data-idx="${idx}" data-field="dob" value="${escapeHtml(att.dob)}" max="${new Date().toISOString().slice(0, 10)}" />
            </div>

            <div class="field">
              <label>Gender</label>
              <select class="select" data-idx="${idx}" data-field="gender">
                ${['Prefer not to say', 'Female', 'Male', 'Non-binary']
                  .map((g) => `<option value="${g}" ${att.gender === g ? 'selected' : ''}>${g}</option>`)
                  .join('')}
              </select>
            </div>

            <div class="field">
              <label>Attendee Category <span class="req">*</span></label>
              <select class="select" data-idx="${idx}" data-field="category">
                ${CATEGORY_OPTIONS.map((c) => `<option value="${escapeHtml(c)}" ${att.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
              </select>
            </div>

            <div class="field">
              <label>${escapeHtml(meta.instLabel)}</label>
              <input class="input" data-idx="${idx}" data-field="institution" value="${escapeHtml(att.institution)}" placeholder="${escapeHtml(meta.instPlaceholder)}" />
            </div>

            ${
              meta.showCampus
                ? `
              <div class="field">
                <label>CS Academy Campus</label>
                <select class="select" data-idx="${idx}" data-field="campus">
                  ${['Coimbatore (Kovaipudur)', 'Erode', 'Valliyoor', 'Other Campus']
                    .map((cp) => `<option value="${escapeHtml(cp)}" ${att.campus === cp ? 'selected' : ''}>${escapeHtml(cp)}</option>`)
                    .join('')}
                </select>
              </div>`
                : `
              <div class="field">
                <label>City</label>
                <input class="input" data-idx="${idx}" data-field="city" value="${escapeHtml(att.city)}" placeholder="Coimbatore" />
              </div>`
            }

            <div class="field">
              <label>${escapeHtml(meta.gradeLabel)}</label>
              <input class="input" data-idx="${idx}" data-field="gradeOrRole" value="${escapeHtml(att.gradeOrRole)}" placeholder="${escapeHtml(meta.gradePlaceholder)}" />
            </div>

            <div class="field">
              <label>${escapeHtml(meta.idLabel)}</label>
              <input class="input" data-idx="${idx}" data-field="rollOrId" value="${escapeHtml(att.rollOrId)}" placeholder="${escapeHtml(meta.idPlaceholder)}" />
            </div>

            <div class="field">
              <label>Dietary Preference (Lunch &amp; Snacks) <span class="req">*</span></label>
              <select class="select" data-idx="${idx}" data-field="dietary">
                ${['Veg', 'Non-Veg', 'Jain', 'Vegan', 'Nut-Free / Allergy (Mention in note)']
                  .map((d) => `<option value="${escapeHtml(d)}" ${att.dietary === d ? 'selected' : ''}>${escapeHtml(d)}</option>`)
                  .join('')}
              </select>
            </div>

            <div class="field">
              <label>Event Merch / T-Shirt Size</label>
              <select class="select" data-idx="${idx}" data-field="tshirtSize">
                ${['XS', 'S', 'M', 'L', 'XL', 'XXL']
                  .map((sz) => `<option value="${sz}" ${att.tshirtSize === sz ? 'selected' : ''}>${sz}</option>`)
                  .join('')}
              </select>
            </div>

            <div class="field">
              <label>Emergency Contact Name <span class="req">*</span></label>
              <input class="input" data-idx="${idx}" data-field="emergencyName" value="${escapeHtml(att.emergencyName)}" placeholder="Parent / Guardian / Spouse Name" />
            </div>

            <div class="field">
              <label>Emergency Contact Phone <span class="req">*</span></label>
              <input type="tel" class="input" data-idx="${idx}" data-field="emergencyPhone" value="${escapeHtml(att.emergencyPhone)}" placeholder="+91 98765 00000" />
            </div>

            <div class="field">
              <label>How did you hear about us?</label>
              <select class="select" data-idx="${idx}" data-field="referralSource">
                ${['School / Academy Circular', 'Instagram (@tedxcsacademy)', 'Friends / Speakers', 'Website / Poster', 'Other']
                  .map((r) => `<option value="${escapeHtml(r)}" ${att.referralSource === r ? 'selected' : ''}>${escapeHtml(r)}</option>`)
                  .join('')}
              </select>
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
        attendeesDraft[idx][field] = e.target.value;

        if (field === 'dob') {
          const badge = document.getElementById(`age-badge-${idx}`);
          const age = calcAgeDisplay(e.target.value);
          if (badge) badge.textContent = age ? `Age: ${age}` : 'Enter DOB';
        }
        if (field === 'category') {
          if (e.target.value === 'CS Academy Student' && !attendeesDraft[idx].institution) {
            attendeesDraft[idx].institution = 'CS Academy';
            attendeesDraft[idx].campus = 'Coimbatore (Kovaipudur)';
          }
          renderAttendeeForms();
        }
      });
    });
  }

  function copyPrimaryToAll() {
    if (attendeesDraft.length < 2) return;
    const p = attendeesDraft[0];
    for (let i = 1; i < attendeesDraft.length; i++) {
      attendeesDraft[i].email = attendeesDraft[i].email || p.email;
      attendeesDraft[i].phone = attendeesDraft[i].phone || p.phone;
      attendeesDraft[i].emergencyName = p.emergencyName;
      attendeesDraft[i].emergencyPhone = p.emergencyPhone;
      attendeesDraft[i].city = p.city;
    }
    renderAttendeeForms();
    toast('Copied contact & emergency details to all attendees.', 'success');
  }

  function validateStep2() {
    syncAttendeesDraft();
    for (let i = 0; i < attendeesDraft.length; i++) {
      const a = attendeesDraft[i];
      if (!a.fullName.trim() || !a.email.trim() || !a.phone.trim() || !a.dob.trim() || !a.emergencyName.trim() || !a.emergencyPhone.trim()) {
        toast(`Please fill all required fields (*) for Attendee #${i + 1}.`);
        return false;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email.trim())) {
        toast(`Attendee #${i + 1} has an invalid email address.`);
        return false;
      }
      const age = SB.calculateAge(a.dob);
      if (age < 5 || age > 100) {
        toast(`Attendee #${i + 1} has an invalid Date of Birth.`);
        return false;
      }
    }
    return true;
  }

  function goStep(step) {
    if (!currentUser) {
      toast('Please sign in with Google first.');
      return;
    }
    if (step === 2 && !getSelectedTier()) {
      toast('Please select a ticket tier first.');
      return;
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
    if (step === 3) renderPaymentStep();
  }

  function nextToStep2() {
    const tier = getSelectedTier();
    if (!tier || tier.remaining < quantity) {
      toast('Not enough seats left in this tier.');
      return;
    }
    goStep(2);
  }

  function nextToStep3() {
    if (validateStep2()) goStep(3);
  }

  async function renderPaymentStep() {
    const tier = getSelectedTier();
    const total = Number(tier.price) * quantity;
    const bank = config.bank || {};
    const outroom = config.outroom || {};

    document.getElementById('pay-amount-display').textContent = formatINR(total);
    document.getElementById('pay-instructions').textContent = bank.instructions || '';
    document.getElementById('bk-acc-name').textContent = bank.accountName || '—';
    document.getElementById('bk-bank-name').textContent = `${bank.bankName || '—'}${bank.branch ? ` • ${bank.branch}` : ''}`;
    document.getElementById('bk-acc-num').textContent = bank.accountNumber || '—';
    document.getElementById('bk-ifsc').textContent = bank.ifsc || '—';
    document.getElementById('bk-upi').textContent = bank.upiId || '—';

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

    const customBtn = document.getElementById('btn-qr-custom');
    if (bank.customQrUrl) {
      customBtn.style.display = 'inline-flex';
      qrMode = 'custom';
    } else {
      customBtn.style.display = 'none';
      qrMode = 'dynamic';
    }
    await updateQrDisplay(total);
  }

  async function setQrMode(mode) {
    qrMode = mode;
    const tier = getSelectedTier();
    await updateQrDisplay(Number(tier.price) * quantity);
  }

  async function updateQrDisplay(total) {
    const bank = config.bank || {};
    const img = document.getElementById('payment-qr-img');
    const caption = document.getElementById('qr-caption');
    const btnCustom = document.getElementById('btn-qr-custom');
    const btnDyn = document.getElementById('btn-qr-dynamic');

    btnCustom.classList.toggle('btn-primary', qrMode === 'custom');
    btnCustom.classList.toggle('btn-secondary', qrMode !== 'custom');
    btnDyn.classList.toggle('btn-primary', qrMode === 'dynamic');
    btnDyn.classList.toggle('btn-secondary', qrMode !== 'dynamic');

    if (qrMode === 'custom' && bank.customQrUrl) {
      img.src = bank.customQrUrl;
      caption.textContent = `Official Bank QR • Pay exact ${formatINR(total)}`;
      return;
    }

    try {
      const note = `TEDx CSA ${quantity}x ${getSelectedTier()?.id || 'pass'}`;
      const res = await fetch(`/api/upi-qr?amount=${encodeURIComponent(total)}&note=${encodeURIComponent(note)}`);
      const data = await res.json();
      img.src = data.dataUrl;
      caption.textContent = `Exact UPI QR (${formatINR(total)}) • ${bank.upiId}`;
    } catch {
      caption.textContent = 'Use UPI ID or Bank Account details below';
    }
  }

  function copyBankField(field) {
    const val = config?.bank?.[field];
    if (val) copyText(val, 'Copied');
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

  function handleScreenshotSelect(file) {
    screenshotFile = file;
    document.getElementById('screenshot-placeholder').style.display = 'none';
    document.getElementById('screenshot-preview-wrap').style.display = 'block';
    document.getElementById('screenshot-filename').textContent = `${file.name} (${(file.size / 1024).toFixed(0)} KB)`;

    const previewImg = document.getElementById('screenshot-preview-img');
    if (file.type.startsWith('image/')) {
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
    if (!currentUser) {
      toast('Please sign in with Google first.');
      return;
    }

    const utr = document.getElementById('pay-utr').value.trim();
    const method = document.getElementById('pay-method').value;
    const payDate = document.getElementById('pay-date').value;
    const payNote = document.getElementById('pay-note').value.trim();

    if (!utr || utr.length < 4) {
      toast('Please enter your UTR / Transaction Reference Number.');
      return;
    }

    const tier = getSelectedTier();
    if (!tier || tier.remaining < attendeesDraft.length) {
      toast('Not enough seats remaining in this tier.');
      return;
    }

    const btn = document.getElementById('submit-booking-btn');
    btn.disabled = true;
    btn.textContent = 'Submitting & Generating E-Tickets...';

    try {
      // 1. Upload payment screenshot to Supabase Storage (if provided)
      let screenshotPath = '';
      if (screenshotFile) {
        const ext = (screenshotFile.name.split('.').pop() || 'png').toLowerCase();
        const objectPath = `screenshots/${currentUser.id}/${Date.now()}_${SB.generateCode(6)}.${ext}`;
        const { error: upErr } = await SB.client.storage
          .from(SB.STORAGE_BUCKET)
          .upload(objectPath, screenshotFile, { upsert: false, contentType: screenshotFile.type });
        if (upErr) throw new Error(`Screenshot upload failed: ${upErr.message}`);
        const { data: pub } = SB.client.storage.from(SB.STORAGE_BUCKET).getPublicUrl(objectPath);
        screenshotPath = pub?.publicUrl || '';
      }

      const bookingRef = `TEDX-BK-${SB.generateCode(6)}`;
      const unitPrice = Number(tier.price);
      const totalAmount = unitPrice * attendeesDraft.length;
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
          payment_provider: method.includes('Outroom') ? 'OUTROOM' : 'DIRECT',
          utr_number: utr,
          payment_date: payDate,
          payment_note: payNote,
          screenshot_path: screenshotPath,
          status: 'PENDING_VERIFICATION'
        })
        .select()
        .single();

      if (bkErr) {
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

      toast('Booking saved to Supabase! Your E-Ticket & Barcode pass is ready.', 'success');
      config = await loadConfigFromSupabaseOrApi();
      renderEventMeta();
      renderTiers();
    } catch (err) {
      toast(err.message || 'Submission failed.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Complete Booking & Generate E-Ticket';
    }
  }

  function showBookingResult(data) {
    document.getElementById('step-panel-1').style.display = 'none';
    document.getElementById('step-panel-2').style.display = 'none';
    document.getElementById('step-panel-3').style.display = 'none';
    document.getElementById('step-panel-result').style.display = 'block';

    document.getElementById('result-booking-ref').textContent = data.bookingRef;
    document.getElementById('result-subtitle').textContent =
      data.status === 'VERIFIED'
        ? 'Your payment is verified! Download or print your official E-Ticket below.'
        : 'Your registration & payment proof are saved in Supabase. You can preview your E-Ticket now — once verified, your pass upgrades to VERIFIED automatically!';

    const list = document.getElementById('result-tickets-list');
    list.innerHTML = (data.tickets || [])
      .map(
        (t) => `
      <div class="attendee-box" style="margin-bottom:0;display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;">
        <div>
          <div style="font-weight:800;font-size:1.05rem;">${escapeHtml(t.fullName)}</div>
          <div style="font-size:0.84rem;color:var(--text-secondary);margin-top:2px;">
            ${escapeHtml(t.tierName)} • ${escapeHtml(t.seatZone)}
          </div>
          <div style="font-family:var(--font-mono);font-size:0.85rem;color:#fff;margin-top:6px;">
            ID: <strong>${escapeHtml(t.ticketId)}</strong>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          ${statusBadge(t.status)}
          <a href="/ticket.html?id=${encodeURIComponent(t.ticketId)}" class="btn btn-primary btn-sm">Open E-Ticket &amp; Barcode →</a>
        </div>
      </div>`
      )
      .join('');

    if (data.tickets?.[0]) {
      document.getElementById('result-primary-ticket-link').href = `/ticket.html?id=${encodeURIComponent(data.tickets[0].ticketId)}`;
    }
  }

  function resetBooking() {
    attendeesDraft = [];
    quantity = 1;
    screenshotFile = null;
    document.getElementById('step1-qty').value = '1';
    document.getElementById('pay-utr').value = '';
    document.getElementById('pay-note').value = '';
    document.getElementById('screenshot-placeholder').style.display = 'block';
    document.getElementById('screenshot-preview-wrap').style.display = 'none';
    goStep(1);
    updateStep1Summary();
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    selectTier,
    goStep,
    nextToStep2,
    nextToStep3,
    copyPrimaryToAll,
    setQrMode,
    copyBankField,
    submitBooking,
    resetBooking
  };
})();
