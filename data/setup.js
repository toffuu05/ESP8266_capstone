/* ==========================================================================
   Wi-Fi Setup page - setup.js
   Talks to the routes in main.cpp:
     GET  /api/status   -> { connected, connecting, ssid, staIP, apIP, rssi, error }
     GET  /api/scan     -> { scanning, networks: [{ ssid, rssi, secure }] }
     POST /connect      -> form fields: ssid, password -> { success, message }
   ========================================================================== */
(() => {
  "use strict";

  const API = { status: "/api/status", scan: "/api/scan", connect: "/connect" };

  const $ = id => document.getElementById(id);
  const el = {
    pillDot: $("pillDot"),
    pillText: $("pillText"),
    scanBtn: $("scanBtn"),
    list: $("networkList"),
    message: $("message"),
    form: $("wifiForm"),
    ssid: $("ssid"),
    password: $("password"),
    togglePw: $("togglePw"),
    submit: $("submitBtn"),
    clear: $("clearBtn"),
    connState: $("connState"),
    ssidNow: $("ssidNow"),
    staIP: $("staIP"),
    rssi: $("rssi"),
    apIP: $("apIP")
  };

  let busy = false; // true while scanning or connecting, so polling stays quiet

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  /* ---------- networking ---------- */

  async function request(url, options = {}, timeoutMs = 8000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { cache: "no-store", ...options, signal: controller.signal });
      let data = null;
      try { data = await response.json(); } catch (e) { /* not JSON */ }
      return { ok: response.ok, status: response.status, data };
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------- UI helpers ---------- */

  function showMessage(text, kind) {
    el.message.textContent = text;
    el.message.className = `alert ${kind || ""}`.trim();
  }

  function hideMessage() {
    el.message.textContent = "";
    el.message.className = "alert hidden";
  }

  function setPill(text, state) {
    el.pillText.textContent = text;
    el.pillDot.className = `dot ${state}`;
  }

  function signalText(rssi) {
    const quality =
      rssi >= -55 ? "Excellent" :
      rssi >= -67 ? "Good" :
      rssi >= -75 ? "Fair" : "Weak";
    return `${rssi} dBm (${quality})`;
  }

  function setPlaceholder(text) {
    el.list.textContent = "";
    const p = document.createElement("p");
    p.className = "muted small";
    p.textContent = text;
    el.list.appendChild(p);
  }

  /* ---------- status ---------- */

  function renderStatus(s) {
    el.connState.textContent = s.connecting ? "Connecting..." : s.connected ? "Connected" : "Not connected";
    el.ssidNow.textContent = s.connected && s.ssid ? s.ssid : "-";
    el.staIP.textContent = s.connected && s.staIP ? s.staIP : "-";
    el.rssi.textContent = s.connected ? signalText(s.rssi) : "-";
    el.apIP.textContent = s.apIP || "-";

    if (s.connecting) setPill("Connecting...", "warn");
    else if (s.connected) setPill("Online", "ok");
    else setPill("Not connected", "bad");
  }

  async function refreshStatus() {
    try {
      const { ok, data } = await request(API.status, {}, 5000);
      if (!ok || !data) throw new Error("bad status");
      renderStatus(data);
      return data;
    } catch (error) {
      setPill("Unavailable", "bad");
      el.connState.textContent = "-";
      return null;
    }
  }

  /* ---------- scan ---------- */

  function renderNetworks(networks) {
    // One row per name, strongest signal first, hidden (empty) names skipped
    const best = new Map();
    networks.forEach(n => {
      if (!n.ssid) return;
      if (!best.has(n.ssid) || n.rssi > best.get(n.ssid).rssi) best.set(n.ssid, n);
    });
    const rows = Array.from(best.values()).sort((a, b) => b.rssi - a.rssi);

    if (rows.length === 0) {
      setPlaceholder("No networks found. Try scanning again.");
      return;
    }

    el.list.textContent = "";
    rows.forEach(network => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "net";

      const name = document.createElement("span");
      name.className = "net-name";
      name.textContent = network.ssid; // textContent: network names can contain markup

      const meta = document.createElement("span");
      meta.className = "net-meta";
      meta.textContent = `${network.secure ? "Secured" : "Open"} · ${network.rssi} dBm`;

      row.append(name, meta);
      row.addEventListener("click", () => {
        el.ssid.value = network.ssid;
        if (!network.secure) el.password.value = "";
        (network.secure ? el.password : el.submit).focus();
      });

      el.list.appendChild(row);
    });
  }

  async function scan() {
    if (busy) return;
    busy = true;
    el.scanBtn.disabled = true;
    el.scanBtn.textContent = "Scanning...";
    hideMessage();
    setPlaceholder("Scanning for networks...");

    try {
      // The first call starts the scan; keep asking until it reports finished
      for (let attempt = 0; attempt < 15; attempt++) {
        const { ok, data } = await request(API.scan);
        if (!ok || !data) throw new Error("scan failed");
        if (!data.scanning) {
          renderNetworks(data.networks || []);
          return;
        }
        await sleep(1000);
      }
      throw new Error("scan timeout");
    } catch (error) {
      setPlaceholder("Press Scan to find networks.");
      showMessage("Could not scan for networks.", "error");
    } finally {
      busy = false;
      el.scanBtn.disabled = false;
      el.scanBtn.textContent = "Scan";
    }
  }

  /* ---------- connect ---------- */

  async function connect(event) {
    event.preventDefault();
    if (busy) return;

    const ssid = el.ssid.value.trim();
    const password = el.password.value;

    if (!ssid) return showMessage("Network name is required.", "error");
    if (password.length > 0 && password.length < 8) {
      return showMessage("Password must be at least 8 characters.", "error");
    }

    busy = true;
    el.submit.disabled = true;
    el.submit.textContent = "Connecting...";
    showMessage("Connecting to Wi-Fi...", "");

    try {
      const { ok, data } = await request(API.connect, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ ssid, password })
      });

      if (!ok || !data || !data.success) {
        showMessage((data && data.message) || "Could not start the connection.", "error");
        return;
      }

      // The device gives up after 20 s. While it switches channels it may stop
      // answering for a moment, so failed polls are simply retried.
      let finalStatus = null;
      for (let i = 0; i < 30; i++) {
        await sleep(1000);
        const status = await refreshStatus();
        if (status && !status.connecting) { finalStatus = status; break; }
      }

      if (finalStatus && finalStatus.connected) {
        showMessage(
          `Connected to ${finalStatus.ssid}. Device IP: ${finalStatus.staIP}. ` +
          `Reconnect your phone or PC to that network, then open http://${finalStatus.staIP}/`,
          "success"
        );
      } else if (finalStatus && finalStatus.error) {
        showMessage(finalStatus.error, "error");
      } else {
        showMessage(
          "No answer from the device. If it connected, it is now on your Wi-Fi: " +
          "reconnect to that network and check the IP shown in the Serial Monitor.",
          ""
        );
      }
    } catch (error) {
      showMessage("Lost contact with the device. Check your connection and try again.", "error");
    } finally {
      busy = false;
      el.submit.disabled = false;
      el.submit.textContent = "Connect";
    }
  }

  /* ---------- wiring ---------- */

  el.scanBtn.addEventListener("click", scan);
  el.form.addEventListener("submit", connect);

  el.togglePw.addEventListener("click", () => {
    const show = el.password.type === "password";
    el.password.type = show ? "text" : "password";
    el.togglePw.textContent = show ? "Hide" : "Show";
  });

  el.clear.addEventListener("click", () => {
    el.form.reset();
    el.password.type = "password";
    el.togglePw.textContent = "Show";
    hideMessage();
    el.ssid.focus();
  });

  refreshStatus();
  setInterval(() => { if (!busy) refreshStatus(); }, 5000);
})();
