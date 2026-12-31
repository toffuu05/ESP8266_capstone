/* ==========================================================================
   config.js - "Configure" view for the PyraGuard dashboard
     1. User + emergency-contact form   -> GET/POST /api/profile
     2. Wi-Fi status / scan / connect   -> /status /scan /connect /forget
   Load AFTER script.js so the #config route is handled last.
   ========================================================================== */
(function () {
  'use strict';

  var view = document.getElementById('view-config');
  if (!view) return;

  var ROUTE = '#config';
  var $ = function (id) { return document.getElementById(id); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  /* ---------- shared helpers ---------- */
  function getJson(url, opts) {
    var c = new AbortController();
    var t = setTimeout(function () { c.abort(); }, 6000);
    var o = Object.assign({ signal: c.signal, cache: 'no-store' }, opts || {});
    return fetch(url, o)
      .then(function (r) { return r.json(); })
      .finally(function () { clearTimeout(t); });
  }

  /* ======================================================================
     PART 1 - PROFILE FORM
     ====================================================================== */
  var FIELDS = [
    { key: 'name',    id: 'pfName'    },
    { key: 'phone',   id: 'pfPhone'   },
    { key: 'ecName',  id: 'pfEcName'  },
    { key: 'ecPhone', id: 'pfEcPhone' },
    { key: 'ecRel',   id: 'pfEcRel'   }
  ];

  var profile = null;            // last values saved on the device
  var profileLoaded = false;
  var profileLoading = false;
  var noteTimer = null;

  var NAME_RE;
  try { NAME_RE = new RegExp("^[\\p{L}][\\p{L}\\p{M} .'\\-]{1,59}$", 'u'); }
  catch (e) { NAME_RE = /^[^\x00-\x1f]{2,60}$/; }

  // Accepts 09XXXXXXXXX or +639XXXXXXXXX (spaces, dashes, dots, brackets allowed).
  // Returns the canonical +639XXXXXXXXX, or null when invalid.
  function normalizePhone(v) {
    var s = String(v || '').replace(/[\s\-().]/g, '');
    if (/^09\d{9}$/.test(s)) return '+63' + s.slice(1);
    if (/^\+639\d{9}$/.test(s)) return s;
    return null;
  }
  function formatPhone(e) {
    var m = /^\+63(\d{3})(\d{3})(\d{4})$/.exec(e || '');
    return m ? '+63 ' + m[1] + ' ' + m[2] + ' ' + m[3] : (e || '');
  }

  function setNote(text, kind) {
    var n = $('pfNote');
    clearTimeout(noteTimer);
    n.textContent = text || '';
    n.className = 'cfg-note ' + (kind || '');
    if (kind === 'success') noteTimer = setTimeout(function () { n.textContent = ''; }, 4000);
  }

  function showErrors(errs) {
    FIELDS.forEach(function (f) {
      var input = $(f.id), out = $(f.id + 'Err');
      if (!out) return;
      var msg = errs && errs[f.key];
      out.hidden = !msg;
      out.textContent = msg || '';
      if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    });
  }

  function fillForm(p) {
    p = p || {};
    $('pfName').value    = p.name || '';
    $('pfPhone').value   = p.phone ? formatPhone(p.phone) : '';
    $('pfEcName').value  = p.ecName || '';
    $('pfEcPhone').value = p.ecPhone ? formatPhone(p.ecPhone) : '';
    $('pfEcRel').value   = p.ecRel || '';
    if ($('pfEcRel').value !== (p.ecRel || '')) $('pfEcRel').value = '';   // unknown value -> blank
    showErrors(null);
  }

  function validate() {
    var errs = {};
    var name = $('pfName').value.trim();
    var phone = normalizePhone($('pfPhone').value);
    var ecName = $('pfEcName').value.trim();
    var ecPhone = normalizePhone($('pfEcPhone').value);

    if (!NAME_RE.test(name)) errs.name = 'Enter your full name (2-60 characters).';
    if (!phone) errs.phone = 'Enter a valid number, e.g. 0917 123 4567 or +63 917 123 4567.';
    if (!NAME_RE.test(ecName)) errs.ecName = 'Enter the emergency contact\u2019s name (2-60 characters).';
    if (!ecPhone) errs.ecPhone = 'Enter a valid number, e.g. 0918 765 4321 or +63 918 765 4321.';
    if (phone && ecPhone && phone === ecPhone) errs.ecPhone = 'Must be different from your own number.';

    return {
      errs: errs,
      values: { name: name, phone: phone || '', ecName: ecName, ecPhone: ecPhone || '',
                ecRel: $('pfEcRel').value }
    };
  }

  function loadProfile() {
    if (profileLoaded || profileLoading) return;
    profileLoading = true;
    getJson('/api/profile')
      .then(function (p) { profile = p; profileLoaded = true; fillForm(p); })
      .catch(function () {
        setNote('Device API not reachable. Expected when previewing on a PC; saved details load on the ESP8266.', 'info');
      })
      .then(function () { profileLoading = false; });
  }

  $('profileForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var v = validate();
    showErrors(v.errs);
    var bad = Object.keys(v.errs);
    if (bad.length) {
      setNote('Please fix the highlighted fields.', 'error');
      var first = FIELDS.filter(function (f) { return v.errs[f.key]; })[0];
      if (first) $(first.id).focus();
      return;
    }

    $('pfSave').disabled = true;
    setNote('Saving…', 'info');
    try {
      var d = await getJson('/api/profile', { method: 'POST', body: new URLSearchParams(v.values) });
      if (d.ok) {
        profile = d.profile; profileLoaded = true;
        fillForm(profile);
        setNote('Saved to device.', 'success');
      } else if (d.errors) {
        showErrors(d.errors);
        setNote('Please fix the highlighted fields.', 'error');
      } else {
        setNote(d.error || 'The device rejected the data.', 'error');
      }
    } catch (err) {
      setNote('Could not reach the device. Check your connection and try again.', 'error');
    }
    $('pfSave').disabled = false;
  });

  $('pfReset').addEventListener('click', function () {
    fillForm(profile);
    setNote('Changes discarded.', 'info');
    clearTimeout(noteTimer);
    noteTimer = setTimeout(function () { $('pfNote').textContent = ''; }, 2500);
  });

  FIELDS.forEach(function (f) {
    var el = $(f.id);
    el.addEventListener('input', function () {          // clear a field's error as soon as it is edited
      var out = $(f.id + 'Err');
      if (out && !out.hidden) { out.hidden = true; el.removeAttribute('aria-invalid'); }
    });
  });
  ['pfPhone', 'pfEcPhone'].forEach(function (id) {       // tidy formatting when leaving the field
    $(id).addEventListener('blur', function () {
      var n = normalizePhone($(id).value);
      if (n) $(id).value = formatPhone(n);
    });
  });

  /* ======================================================================
     PART 2 - WI-FI
     ====================================================================== */
  var status = null;        // last /status reply
  var noContact = false;    // last /status request failed
  var busy = false;         // a user-submitted connection attempt is running
  var busyStart = 0;
  var scanned = false;
  var autoRouted = false;
  var shownError = '';
  var pollTimer = null;
  var forgetArmed = false;

  function setChip(el, cls, text) { el.className = 'status-chip ' + cls; el.textContent = text; }

  function showMsg(text, kind) {
    var m = $('cfgMsg');
    m.hidden = false;
    m.className = 'cfg-alert ' + (kind || 'info');
    m.textContent = text;
  }

  function setBusy(b) {
    $('cfgGo').disabled = b;
    $('cfgGo').textContent = b ? 'Connecting…' : 'Connect';
  }

  function bars(r) { return r > -55 ? '▂▄▆█' : r > -67 ? '▂▄▆' : r > -80 ? '▂▄' : '▂'; }
  function signalLabel(r) { return r > -55 ? 'Excellent' : r > -67 ? 'Good' : r > -80 ? 'Fair' : 'Weak'; }

  function fmtUptime(s) {
    var d = Math.floor(s / 86400); s %= 86400;
    var h = Math.floor(s / 3600);  s %= 3600;
    var m = Math.floor(s / 60);
    return (d ? d + 'd ' : '') + h + 'h ' + m + 'm';
  }

  /* ---------- routing ---------- */
  function showConfigView() {
    document.querySelectorAll('.view').forEach(function (v) { v.classList.toggle('active', v === view); });
    document.querySelectorAll('.sidebar-nav .nav-item').forEach(function (a) {
      a.classList.toggle('active', a.getAttribute('href') === ROUTE);
    });
  }

  function onRoute() {
    var on = location.hash === ROUTE;
    document.body.classList.toggle('route-config', on);   // hides banner/strip, swaps topbar title
    if (on) { showConfigView(); refresh(); loadProfile(); }
    else if (!busy) { clearTimeout(pollTimer); }
  }

  /* ---------- status polling ---------- */
  function schedule() {
    clearTimeout(pollTimer);
    if (location.hash !== ROUTE && !busy) return;      // only poll while the view is open
    pollTimer = setTimeout(refresh, busy ? 1500 : 5000);
  }

  function refresh() {
    return getJson('/status')
      .then(function (s) { status = s; noContact = false; })
      .catch(function () { noContact = true; })
      .then(function () {
        if (status && status.ap && !location.hash && !autoRouted) {
          autoRouted = true;                            // setup mode: open Configure automatically
          location.hash = ROUTE;
        }
        render();
        trackConnection();
        schedule();
      });
  }

  function trackConnection() {
    if (!busy) return;
    if (status && !noContact) {
      if (status.state === 'connected') {
        busy = false; setBusy(false);
        showMsg('Connected to "' + status.ssid + '". IP address: ' + status.ip +
                '. Reconnect your phone to your home Wi-Fi, then open http://' + status.ip, 'success');
      } else if (status.state === 'failed') {
        busy = false; setBusy(false);
        shownError = status.error || '';
        showMsg(status.error || 'Connection failed.', 'error');
      } else {
        showMsg('Connecting to the network…', 'info');
      }
    } else {
      showMsg('Connecting… (the setup network may drop for a moment)', 'info');
    }
    if (busy && Date.now() - busyStart > 60000) {
      busy = false; setBusy(false);
      showMsg('Lost contact with the device. If it connected, find its IP address in your router. ' +
              'Otherwise rejoin ESP8266_Setup and try again.', 'error');
    }
  }

  /* ---------- rendering ---------- */
  function render() {
    var chip = $('cfgModeChip');
    var s = status;
    if (!s) { setChip(chip, noContact ? 'bad' : 'warn', noContact ? 'NO CONTACT' : 'CHECKING'); return; }

    var setup = !!s.ap;
    var connecting = s.state === 'connecting';

    view.classList.toggle('is-setup', setup);
    $('cfgSetupCard').hidden = !setup;
    $('cfgManagedCard').hidden = setup;

    if (noContact) setChip(chip, 'bad', 'NO CONTACT');
    else if (setup) setChip(chip, 'warn', connecting ? 'CONNECTING' : 'SETUP MODE');
    else if (s.online) setChip(chip, 'ok', 'ONLINE');
    else setChip(chip, connecting ? 'warn' : 'bad', connecting ? 'CONNECTING' : 'OFFLINE');

    // Sidebar badge: only shown when something needs attention (keeps the menu clean when online)
    var sb = $('sbWifi');
    if (sb) {
      if (setup) { sb.hidden = false; sb.className = 'badge warn'; sb.textContent = 'SETUP'; }
      else if (!s.online) { sb.hidden = false; sb.className = 'badge muted'; sb.textContent = 'OFFLINE'; }
      else { sb.hidden = true; }
    }

    $('cfgMode').textContent = setup ? (s.online ? 'Setup AP + Station' : 'Setup AP') : 'Station';
    $('cfgSsidNow').textContent = s.online ? s.ssid : '—';
    $('cfgIp').textContent = s.online ? s.ip : '—';
    $('cfgRssi').textContent = s.online ? s.rssi + ' dBm (' + signalLabel(s.rssi) + ')' : '—';
    $('cfgSaved').textContent = s.saved ? s.savedSsid : 'None';
    $('cfgMac').textContent = s.mac || '—';
    $('cfgHeap').textContent = (s.heap / 1024).toFixed(1) + ' KB';
    $('cfgUptime').textContent = fmtUptime(s.uptime || 0);

    $('cfgManagedText').textContent = s.online
      ? 'Connected to "' + s.ssid + '" with IP ' + s.ip + '.'
      : (connecting ? 'Connecting to the saved network…' : 'Not connected to any network.');

    if (setup && s.state === 'failed' && s.error && !busy && s.error !== shownError) {
      shownError = s.error;
      showMsg(s.error, 'error');
    }

    if (setup && !scanned && location.hash === ROUTE) { scanned = true; loadNetworks(false); }
  }

  /* ---------- network scan ---------- */
  function listHint(text) {
    var d = document.createElement('div');
    d.className = 'cfg-hint center';
    d.textContent = text;
    var l = $('cfgList'); l.innerHTML = ''; l.appendChild(d);
  }

  function renderList(nets) {
    var list = $('cfgList'); list.innerHTML = '';
    if (!nets.length) { listHint('No networks found. Tap Rescan.'); return; }
    nets.forEach(function (n) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'cfg-net';
      var name = document.createElement('span'); name.textContent = n.ssid;
      var meta = document.createElement('span'); meta.className = 'cfg-net-meta mono';
      meta.textContent = (n.secure ? '🔒 ' : '') + bars(n.rssi);
      b.appendChild(name); b.appendChild(meta);
      b.onclick = function () { $('cfgSsid').value = n.ssid; $('cfgPass').focus(); };
      list.appendChild(b);
    });
  }

  async function loadNetworks(refreshScan) {
    listHint('Scanning…');
    for (var i = 0; i < 10; i++) {
      try {
        var d = await getJson('/scan' + (refreshScan && i === 0 ? '?refresh=1' : ''));
        if (!d.scanning) { renderList(d.networks || []); return; }
      } catch (e) { /* retry */ }
      await sleep(1200);
    }
    listHint('Scan failed. Tap Rescan.');
  }

  /* ---------- Wi-Fi actions ---------- */
  $('cfgRescan').onclick = function () { loadNetworks(true); };

  $('cfgShow').onclick = function () {
    var p = $('cfgPass'), show = p.type === 'password';
    p.type = show ? 'text' : 'password';
    $('cfgShow').textContent = show ? 'Hide' : 'Show';
  };

  $('cfgGo').onclick = async function () {
    var ssid = $('cfgSsid').value, pass = $('cfgPass').value;
    if (!ssid) { showMsg('Please choose or enter a network name.', 'error'); return; }
    if (pass.length && pass.length < 8) {
      showMsg('Password must be at least 8 characters (or empty for an open network).', 'error'); return;
    }
    setBusy(true);
    showMsg('Sending credentials…', 'info');
    try {
      var d = await getJson('/connect', { method: 'POST', body: new URLSearchParams({ ssid: ssid, pass: pass }) });
      if (!d.ok) { showMsg(d.error || 'Rejected by device.', 'error'); setBusy(false); return; }
    } catch (e) {
      showMsg('Could not reach the device. Are you still connected to ESP8266_Setup?', 'error');
      setBusy(false); return;
    }
    busy = true; busyStart = Date.now(); shownError = '';
    refresh();
  };

  $('cfgForget').onclick = async function () {
    var b = $('cfgForget');
    var idle = 'Forget Wi-Fi & restart in setup mode';
    if (!forgetArmed) {
      forgetArmed = true;
      b.textContent = 'Tap again to confirm';
      setTimeout(function () { forgetArmed = false; if (!b.disabled) b.textContent = idle; }, 4000);
      return;
    }
    forgetArmed = false;
    b.disabled = true;
    try { await fetch('/forget', { method: 'POST' }); } catch (e) { /* device is restarting */ }
    var m = $('cfgForgetMsg');
    m.hidden = false;
    m.className = 'cfg-alert success';
    m.textContent = 'Wi-Fi forgotten. The device is restarting in setup mode. ' +
                    'Join "ESP8266_Setup" and open http://192.168.4.1';
  };

  /* ---------- init ---------- */
  window.addEventListener('hashchange', onRoute);
  if (location.hash === ROUTE) onRoute(); else refresh();
})();
