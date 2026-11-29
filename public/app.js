(async function () {
  // Mobile navigation & dropdown toggles
  const nv = document.getElementById('nv');
  const mb = document.getElementById('mb');

  if (mb && nv) {
    if (!nv.querySelector('a[href="/portal"]')) {
      const mobilePortal = document.createElement('a');
      mobilePortal.href = '/portal';
      mobilePortal.textContent = 'Customer Portal';
      mobilePortal.className = 'mobile-only-nav';
      nv.appendChild(mobilePortal);
    }

    mb.addEventListener('click', () => {
      const open = nv.classList.toggle('open');
      mb.setAttribute('aria-expanded', String(open));
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && nv.classList.contains('open')) {
        nv.classList.remove('open');
        mb.setAttribute('aria-expanded', 'false');
        mb.focus();
      }
    });

    document.addEventListener('click', (e) => {
      if (nv.classList.contains('open') && !nv.contains(e.target) && e.target !== mb) {
        nv.classList.remove('open');
        mb.setAttribute('aria-expanded', 'false');
      }
    });
  }

  document.querySelectorAll('.nav-dd > button').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const parent = btn.parentElement;
      const wasOpen = parent.classList.contains('open');
      document.querySelectorAll('.nav-dd').forEach((d) => d.classList.remove('open'));
      if (!wasOpen) parent.classList.add('open');
    });
  });

  document.addEventListener('click', () => {
    document.querySelectorAll('.nav-dd').forEach((d) => d.classList.remove('open'));
  });

  // Hero quick tracking widget
  const heroTrackForm = document.getElementById('hero-track-form');
  const heroTrackInput = document.getElementById('hero-track-input');
  if (heroTrackForm && heroTrackInput) {
    heroTrackForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = heroTrackInput.value.trim().toUpperCase();
      if (!val) {
        heroTrackInput.focus();
        return;
      }
      window.location.href = '/tracking?ref=' + encodeURIComponent(val);
    });
  }

  // FAQ accordion behavior
  document.querySelectorAll('.faq-q').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = btn.closest('.faq-item');
      const isOpen = item.classList.toggle('open');
      btn.setAttribute('aria-expanded', String(isOpen));
    });
  });

  // Load Supabase client module dynamically and initialize site-wide real-time notifications
  let fb = null;
  try {
    fb = await import('/supabase-client.js?v=20261129e');
    if (fb && typeof fb.startRealtimeNotifications === 'function') {
      fb.startRealtimeNotifications();
    }
  } catch {
    fb = null;
  }

  // Operational reach counting animation + live delivery auto-updates
  const statElements = [
    document.getElementById('cms-stat-shipments'),
    document.getElementById('cms-stat-countries'),
    document.getElementById('cms-stat-ontime'),
    document.getElementById('cms-stat-support'),
  ].filter(Boolean);

  function parseMetricValue(raw) {
    const str = String(raw ?? '').trim();
    const match = str.match(/^([^\d-]*)(-?[\d,]+(?:\.\d+)?)(.*)$/);
    if (!match) return null;
    const prefix = match[1] || '';
    const numStr = match[2];
    const suffix = match[3] || '';
    const num = Number(numStr.replace(/,/g, ''));
    if (Number.isNaN(num)) return null;
    const dotIdx = numStr.indexOf('.');
    const decimals = dotIdx >= 0 ? numStr.length - dotIdx - 1 : 0;
    const useCommas = numStr.includes(',') || (Math.abs(num) >= 1000 && !/^(k|\/)/i.test(suffix));
    return { raw: str, prefix, num, decimals, useCommas, suffix };
  }

  function formatMetricNumber(val, meta) {
    const rounded = meta.decimals > 0 ? Number(val.toFixed(meta.decimals)) : Math.round(val);
    let formatted;
    if (meta.useCommas) {
      formatted = rounded.toLocaleString('en-US', {
        minimumFractionDigits: meta.decimals,
        maximumFractionDigits: meta.decimals,
      });
    } else if (meta.decimals > 0) {
      formatted = rounded.toFixed(meta.decimals);
    } else {
      formatted = String(rounded);
    }
    return `${meta.prefix}${formatted}${meta.suffix}`;
  }

  const statAnimations = new WeakMap();
  const statTargets = new WeakMap();
  let statsRevealed = false;

  function animateStatElement(el, targetRaw, { fromCurrent = false, duration = 1400 } = {}) {
    if (!el) return;
    const strTarget = String(targetRaw ?? '').trim();
    if (!strTarget) return;
    statTargets.set(el, strTarget);

    const prevRaf = statAnimations.get(el);
    if (prevRaf) cancelAnimationFrame(prevRaf);

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const targetMeta = parseMetricValue(strTarget);
    if (!targetMeta || reducedMotion) {
      el.textContent = strTarget;
      return;
    }

    let startVal = 0;
    if (fromCurrent) {
      const currentMeta = parseMetricValue(el.textContent);
      if (currentMeta) startVal = currentMeta.num;
    }

    if (Math.abs(targetMeta.num - startVal) < 1e-9) {
      el.textContent = strTarget;
      return;
    }

    const startTime = performance.now();
    const step = (now) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = startVal + (targetMeta.num - startVal) * eased;
      if (t >= 1) {
        el.textContent = strTarget;
        statAnimations.delete(el);
        return;
      }
      el.textContent = formatMetricNumber(current, targetMeta);
      statAnimations.set(el, requestAnimationFrame(step));
    };

    if (!fromCurrent) {
      el.textContent = formatMetricNumber(0, targetMeta);
    }
    statAnimations.set(el, requestAnimationFrame(step));
  }

  function applySiteContentStats(content, isLiveUpdate = false) {
    if (!content) return;
    const statMap = {
      'cms-stat-shipments': content.statShipments,
      'cms-stat-countries': content.statCountries,
      'cms-stat-ontime': content.statOnTime,
      'cms-stat-support': content.statSupport,
    };
    Object.entries(statMap).forEach(([id, val]) => {
      const el = document.getElementById(id);
      if (!el || !val) return;
      const cleanVal = String(val).trim();
      if (!cleanVal) return;
      const prevTarget = statTargets.get(el) || el.textContent.trim();
      statTargets.set(el, cleanVal);
      if (statsRevealed) {
        if (cleanVal !== el.textContent.trim() || isLiveUpdate) {
          animateStatElement(el, cleanVal, { fromCurrent: true, duration: isLiveUpdate ? 750 : 900 });
        }
      } else if (prevTarget !== cleanVal) {
        el.textContent = cleanVal;
      }
    });
  }

  if (statElements.length > 0) {
    statElements.forEach((el) => {
      statTargets.set(el, el.textContent.trim());
    });

    const statsGrid = document.querySelector('.stats-grid') || statElements[0];
    const triggerInitialStatsCount = () => {
      if (statsRevealed) return;
      statsRevealed = true;
      statElements.forEach((el, idx) => {
        const target = statTargets.get(el) || el.textContent.trim();
        animateStatElement(el, target, { fromCurrent: false, duration: 1250 + idx * 140 });
      });
    };

    if ('IntersectionObserver' in window && statsGrid) {
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            observer.disconnect();
            triggerInitialStatsCount();
          }
        },
        { threshold: 0.15 }
      );
      observer.observe(statsGrid);
    } else {
      triggerInitialStatsCount();
    }

    if (fb && typeof fb.subscribeSiteStatsUpdates === 'function') {
      fb.subscribeSiteStatsUpdates((updatedContent) => {
        applySiteContentStats(updatedContent, true);
      });
    }
  }

  // Hydrate Admin-managed siteContent on Homepage
  const heroPrefixEl = document.getElementById('cms-hero-prefix');
  const heroAccentEl = document.getElementById('cms-hero-accent');
  const heroSubEl = document.getElementById('cms-hero-sub');
  const announceBar = document.getElementById('cms-announce');
  if (fb && (heroPrefixEl || announceBar || statElements.length > 0)) {
    try {
      const content = await fb.loadSiteContent();
      if (content) {
        if (heroPrefixEl && content.heroHeadlinePrefix) {
          heroPrefixEl.textContent = content.heroHeadlinePrefix;
        }
        if (heroAccentEl && content.heroHeadlineAccent) {
          heroAccentEl.textContent = content.heroHeadlineAccent;
        }
        if (heroSubEl && content.heroSubtitle) {
          heroSubEl.textContent = content.heroSubtitle;
        }
        if (announceBar) {
          if (content.announcementActive && content.announcementText) {
            announceBar.textContent = content.announcementText;
            announceBar.hidden = false;
          } else {
            announceBar.hidden = true;
          }
        }
        applySiteContentStats(content, false);
      }
    } catch {
      // Keep default copy if offline or uninitialized
    }
  }

  // Tracking page logic (Firestore live lookup + /api/track fallback)
  const refInput = document.getElementById('ref');
  const resBox = document.getElementById('res');
  const goBtn = document.getElementById('go');

  if (refInput && resBox && goBtn) {
    const esc = (s) =>
      String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

    const params = new URLSearchParams(window.location.search);
    const queryRef = params.get('ref');
    if (queryRef) {
      refInput.value = queryRef.trim().toUpperCase();
    }

    const renderShipment = (s) => {
      let html =
        '<div class="card">' +
        '<div class="row"><span>' + esc(s.origin) + ' → ' + esc(s.destination) + '</span>' +
        '<span>' + esc(s.status) + '</span></div>' +
        '<div class="bar2"><i id="pb"></i></div>' +
        '<div class="track-meta">' +
        '<span><strong>' + esc(s.trackingNumber || s.reference) + '</strong> · Current location: ' + esc(s.currentLocation || s.origin) + '</span>' +
        '<span>' + esc(s.mode) + ' · ETA: ' + esc(s.eta) + '</span>' +
        '</div>' +
        (s.carrierRef ? '<p class="fine" style="margin:10px 0 0">' + esc(s.carrierRef) + '</p>' : '') +
        '<ul class="tl">';

      (s.events || []).forEach((ev) => {
        const cls = ev.state === 'done' ? 'd' : ev.state === 'current' ? 'n' : '';
        const meta = [ev.location, ev.time].filter(Boolean).join(' · ');
        html += '<li class="' + cls + '"><b>' + esc(ev.title) + '</b><span>' + esc(meta) + '</span></li>';
      });

      html += '</ul></div>';
      resBox.innerHTML = html;

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const pb = document.getElementById('pb');
          if (pb) pb.style.width = Math.max(5, Math.min(100, Number(s.progress) || 0)) + '%';
        });
      });
    };

    const lookup = async () => {
      const val = refInput.value.trim().toUpperCase();
      if (!val) {
        resBox.innerHTML = '<div class="card"><p>Enter a SwiftMove tracking number to view live milestones.</p></div>';
        return;
      }

      goBtn.disabled = true;
      goBtn.textContent = 'Checking...';

      try {
        // 1. Check live Firestore tracking collection across devices/sessions
        if (fb) {
          try {
            const live = await fb.lookupPublicTracking(val);
            if (live) {
              renderShipment(live);
              return;
            }
          } catch {
            // Fall through to backend API lookup
          }
        }

        // 2. Fallback to /api/track endpoint
        const r = await fetch('/api/track?ref=' + encodeURIComponent(val));
        const data = await r.json();
        if (!r.ok || !data.ok) {
          resBox.innerHTML =
            '<div class="card"><p>' + esc((data && data.error) || 'Shipment not found.') + '</p></div>';
          return;
        }
        renderShipment(data.shipment);
      } catch {
        resBox.innerHTML =
          '<div class="card"><p>Unable to reach tracking service right now. Please try again shortly.</p></div>';
      } finally {
        goBtn.disabled = false;
        goBtn.textContent = 'Track';
      }
    };

    goBtn.addEventListener('click', lookup);
    refInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        lookup();
      }
    });

    document.querySelectorAll('[data-track-ref]').forEach((btn) => {
      btn.addEventListener('click', () => {
        refInput.value = btn.getAttribute('data-track-ref') || '';
        lookup();
      });
    });

    lookup();
  }

  // Contact / Quote Request Form
  const cf = document.getElementById('cf');
  if (cf) {
    const statusBox = document.getElementById('ok');
    const submitBtn = cf.querySelector('button[type="submit"]');
    const serviceParam = new URLSearchParams(window.location.search).get('service');
    const svSelect = document.getElementById('sv');
    if (serviceParam && svSelect) {
      for (let i = 0; i < svSelect.options.length; i++) {
        if (svSelect.options[i].value.toLowerCase() === serviceParam.toLowerCase()) {
          svSelect.selectedIndex = i;
          break;
        }
      }
    }

    cf.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!statusBox || !submitBtn) return;

      const val = (id) => {
        const el = document.getElementById(id);
        return el ? el.value.trim() : '';
      };

      const hp = val('wb');
      if (hp) {
        statusBox.className = 'msg ok';
        statusBox.textContent = 'Thank you. Our team will review your request shortly.';
        cf.reset();
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Sending...';
      statusBox.className = 'msg';
      statusBox.textContent = '';

      const currentUser = fb && typeof fb.getCurrentAuthUser === 'function' ? fb.getCurrentAuthUser() : null;
      const referenceId = 'Q-' + Date.now().toString(36).toUpperCase().slice(-6);
      const payload = {
        referenceId,
        customerUid: currentUser?.uid || '',
        name: val('nm'),
        email: val('em'),
        company: val('co'),
        phone: val('ph'),
        service: val('sv'),
        origin: val('or'),
        destination: val('ds'),
        weight: val('wt'),
        message: val('ms'),
        website: hp,
      };

      try {
        let result;
        if (fb && typeof fb.submitQuoteToFirestore === 'function') {
          result = await fb.submitQuoteToFirestore(payload);
        } else {
          const resp = await fetch('/api/quote', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          result = await resp.json();
          if (!resp.ok || !result.ok) {
            throw new Error((result && result.error) || 'Please check your details and try again.');
          }
        }
        statusBox.className = 'msg ok';
        statusBox.textContent = result.message || `Quote request ${referenceId} received.`;
        cf.reset();
      } catch (err) {
        statusBox.className = 'msg err';
        statusBox.textContent = err?.message || 'Connection error. Please try again or reach us on WhatsApp.';
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Send message';
      }
    });
  }
})();
