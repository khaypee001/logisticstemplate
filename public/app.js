(function () {
  var nv = document.getElementById('nv');
  var mb = document.getElementById('mb');

  if (mb && nv) {
    mb.addEventListener('click', function () {
      var open = nv.classList.toggle('open');
      mb.setAttribute('aria-expanded', String(open));
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nv.classList.contains('open')) {
        nv.classList.remove('open');
        mb.setAttribute('aria-expanded', 'false');
        mb.focus();
      }
    });

    document.addEventListener('click', function (e) {
      if (nv.classList.contains('open') && !nv.contains(e.target) && e.target !== mb) {
        nv.classList.remove('open');
        mb.setAttribute('aria-expanded', 'false');
      }
    });
  }

  var refInput = document.getElementById('ref');
  var resBox = document.getElementById('res');
  var goBtn = document.getElementById('go');

  if (refInput && resBox && goBtn) {
    var esc = function (s) {
      return String(s).replace(/[&<>"]/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
      });
    };

    var params = new URLSearchParams(window.location.search);
    var queryRef = params.get('ref');
    if (queryRef) {
      refInput.value = queryRef.trim().toUpperCase();
    }

    var renderShipment = function (s) {
      var html =
        '<div class="card">' +
        '<div class="row"><span>' + esc(s.origin) + '</span><span>' + esc(s.destination) + '</span></div>' +
        '<div class="bar2"><i id="pb"></i></div>' +
        '<div class="track-meta">' +
        '<span><strong>' + esc(s.reference) + '</strong> · ' + esc(s.status) + '</span>' +
        '<span>' + esc(s.mode) + ' · ETA: ' + esc(s.eta) + '</span>' +
        '</div>' +
        '<p class="fine" style="margin:10px 0 0">' + esc(s.carrierRef) + '</p>' +
        '<ul class="tl">';

      s.events.forEach(function (ev) {
        var cls = ev.state === 'done' ? 'd' : ev.state === 'current' ? 'n' : '';
        html += '<li class="' + cls + '"><b>' + esc(ev.title) + '</b><span>' + esc(ev.time) + '</span></li>';
      });

      html += '</ul></div>';
      resBox.innerHTML = html;

      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          var pb = document.getElementById('pb');
          if (pb) pb.style.width = Math.max(5, Math.min(100, Number(s.progress) || 0)) + '%';
        });
      });
    };

    var lookup = function () {
      var val = refInput.value.trim().toUpperCase();
      if (!val) {
        resBox.innerHTML = '<div class="card"><p>Enter a SwiftMove tracking reference to see its status.</p></div>';
        return;
      }

      goBtn.disabled = true;
      goBtn.textContent = 'Checking...';

      fetch('/api/track?ref=' + encodeURIComponent(val))
        .then(function (r) {
          return r.json().then(function (data) {
            return { ok: r.ok, data: data };
          });
        })
        .then(function (result) {
          if (!result.ok || !result.data.ok) {
            resBox.innerHTML =
              '<div class="card"><p>' +
              esc((result.data && result.data.error) || 'Shipment not found.') +
              '</p></div>';
            return;
          }
          renderShipment(result.data.shipment);
        })
        .catch(function () {
          resBox.innerHTML =
            '<div class="card"><p>Unable to reach tracking service right now. Please try again shortly.</p></div>';
        })
        .finally(function () {
          goBtn.disabled = false;
          goBtn.textContent = 'Track';
        });
    };

    goBtn.addEventListener('click', lookup);
    refInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        lookup();
      }
    });

    document.querySelectorAll('[data-track-ref]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        refInput.value = btn.getAttribute('data-track-ref') || '';
        lookup();
      });
    });

    lookup();
  }

  var cf = document.getElementById('cf');
  if (cf) {
    var statusBox = document.getElementById('ok');
    var submitBtn = cf.querySelector('button[type="submit"]');
    var serviceParam = new URLSearchParams(window.location.search).get('service');
    var svSelect = document.getElementById('sv');
    if (serviceParam && svSelect) {
      for (var i = 0; i < svSelect.options.length; i++) {
        if (svSelect.options[i].value.toLowerCase() === serviceParam.toLowerCase()) {
          svSelect.selectedIndex = i;
          break;
        }
      }
    }

    cf.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!statusBox || !submitBtn) return;

      var val = function (id) {
        var el = document.getElementById(id);
        return el ? el.value.trim() : '';
      };

      submitBtn.disabled = true;
      submitBtn.textContent = 'Sending...';
      statusBox.className = 'msg';
      statusBox.textContent = '';

      fetch('/api/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: val('nm'),
          email: val('em'),
          company: val('co'),
          phone: val('ph'),
          service: val('sv'),
          message: val('ms'),
          website: val('wb'),
        }),
      })
        .then(function (r) {
          return r.json().then(function (data) {
            return { ok: r.ok, data: data };
          });
        })
        .then(function (result) {
          if (!result.ok || !result.data.ok) {
            statusBox.className = 'msg err';
            statusBox.textContent =
              (result.data && result.data.error) || 'Please check your details and try again.';
            return;
          }
          statusBox.className = 'msg ok';
          statusBox.textContent = result.data.message;
          cf.reset();
        })
        .catch(function () {
          statusBox.className = 'msg err';
          statusBox.textContent = 'Connection error. Please try again or reach us on WhatsApp.';
        })
        .finally(function () {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Send message';
        });
    });
  }
})();
