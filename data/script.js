// ==================== SENSOR CONFIG (single source of truth) ====================
// Thresholds match the cards on the Sensors tab. The cards, dashboard tiles,
// sidebar values, readout strip and the chart all read from the same readings.
window.SENSOR_CONFIG = {
  co:  { name: "CO",  cap: "Co",  sb: "sbCO",  warn: 250, danger: 500, base: 385, spread: 6,   adcPerPpm: 412 / 385, decimals: 0 },
  h2:  { name: "H2",  cap: "H2",  sb: "sbH2",  warn: 100, danger: 400, base: 42,  spread: 3,   adcPerPpm: 128 / 42,  decimals: 0 },
  nh3: { name: "NH3", cap: "Nh3", sb: "sbNH3", warn: 25,  danger: 50,  base: 18,  spread: 1.5, adcPerPpm: 88 / 18,   decimals: 0 },
  h2s: { name: "H2S", cap: "H2s", sb: "sbH2S", warn: 10,  danger: 20,  base: 4.2, spread: 0.3, adcPerPpm: 34 / 4.2,  decimals: 1 }
};

let alertsAcknowledged = false;

document.addEventListener("DOMContentLoaded", () => {
  setupButtons();
  setupNavToggle();
  setupRouter();
  setupFanButton();
  setupAlertSearch();
  setInterval(renderFlameChecked, 1000);
  updateTelemetry();
});

// ==================== BUTTONS ====================

function setupButtons() {
  // Acknowledge alerts
  const ackButton = document.getElementById("btnAckAll");

  ackButton?.addEventListener("click", () => {
    const banner = document.getElementById("emergencyBanner");
    const status = document.getElementById("topStatus");

    if (banner) banner.style.opacity = "0.45";

    alertsAcknowledged = true;
    setButtonLabel(ackButton, "Acknowledged");

    if (status) {
      status.innerText = "WARNING ACKNOWLEDGED";
      status.style.color = "#f59e0b";
    }
  });

  // Siren toggle
  const sirenButton = document.getElementById("btnSirenToggle");
  let sirenActive = false;

  sirenButton?.addEventListener("click", () => {
    sirenActive = !sirenActive;
    sirenButton.classList.toggle("is-active", sirenActive);
    setButtonLabel(sirenButton, sirenActive ? "Siren Muted" : "Siren Toggle");
  });

  // Flame sensor self-test
  document.getElementById("btnTestFlame")
    ?.addEventListener("click", testFlame);

}

// ==================== FLAME SENSOR (binary) ====================
// The KY-026 digital output is the source of truth: HIGH = no fire, LOW = flame.
// No analog value, PPM or percentage is shown for this sensor.

let flameTimer = null;
let flameCheckedAt = Date.now();

function setFlameState(tripped) {
  const card = document.getElementById("fire-detection");
  if (!card) return;

  card.dataset.state = tripped ? "tripped" : "safe";

  const status = document.getElementById("flameStatus");
  if (status) {
    status.innerText = tripped ? "TRIPPED" : "NORMAL";
    status.className = tripped ? "status-chip danger" : "status-chip ok";
  }

  setText("flameLabel", tripped ? "FIRE DETECTED" : "NO FIRE");

  const pin = document.getElementById("flamePinBadge");
  if (pin) {
    pin.innerText = tripped ? "D1: LOW (ACTIVE)" : "D1: HIGH";
    pin.className = `badge mono flame-pin-badge ${tripped ? "danger-solid" : "ok"}`;
  }

  const digital = document.getElementById("flameDigital");
  if (digital) {
    digital.innerText = tripped ? "LOW (TRIPPED)" : "HIGH (SAFE)";
    digital.className = `badge mono ${tripped ? "danger-solid" : "ok"}`;
  }

  setTileFlame(tripped); // dashboard tile and chart readout stay in step
  markFlameChecked();
}

function testFlame() {
  setFlameState(true);
  clearTimeout(flameTimer);
  flameTimer = setTimeout(() => setFlameState(false), 4000);
}

function markFlameChecked() {
  flameCheckedAt = Date.now();
  renderFlameChecked();
}

function renderFlameChecked() {
  const element = document.getElementById("flameChecked");
  if (!element) return;

  const seconds = Math.floor((Date.now() - flameCheckedAt) / 1000);
  element.innerText =
    seconds < 5 ? "Just now" :
    seconds < 60 ? `${seconds}s ago` :
    `${Math.floor(seconds / 60)}m ago`;
  element.title = new Date(flameCheckedAt).toLocaleTimeString();
}

// ==================== TELEMETRY ====================
// readSensors() is the only place that produces data. Today it simulates a
// reading around each sensor's base value. On the ESP8266, replace the body
// with a fetch of your JSON endpoint, for example:
//
//   const r = await fetch("/api/v1/telemetry");
//   const j = await r.json();            // { co, h2, nh3, h2s } in PPM
//   return { co: j.co, h2: j.h2, nh3: j.nh3, h2s: j.h2s };

async function readSensors() {
  const reading = {};
  Object.entries(window.SENSOR_CONFIG).forEach(([key, sensor]) => {
    const value = sensor.base + (Math.random() - 0.5) * 2 * sensor.spread;
    reading[key] = Math.max(0, Number(value.toFixed(2)));
  });
  return reading;
}

async function tick() {
  try {
    const reading = await readSensors();
    applyReading(reading);
    // The chart listens for this event and appends the same numbers
    window.dispatchEvent(new CustomEvent("telemetry:update", { detail: reading }));
    markFlameChecked();
  } catch (error) {
    console.warn("Telemetry read failed:", error);
  }
}

function updateTelemetry() {
  tick();
  setInterval(tick, 3500);
}

function applyReading(reading) {
  let worst = "ok";

  Object.entries(window.SENSOR_CONFIG).forEach(([key, sensor]) => {
    const value = reading[key];
    if (typeof value !== "number") return;

    const shown = sensor.decimals ? value.toFixed(sensor.decimals) : String(Math.round(value));
    const adc = Math.min(1023, Math.round(value * sensor.adcPerPpm));
    const state = value >= sensor.danger ? "danger" : value >= sensor.warn ? "warn" : "ok";
    const label = { ok: "NORMAL", warn: "WARNING", danger: "DANGER" }[state];

    if (state === "danger" || (state === "warn" && worst === "ok")) worst = state;

    // Sensors tab
    // Percentage is only shown because it has a defined calculation:
    // reading / danger level. Raw ADC counts are never shown as a percentage.
    const percent = Math.round((value / sensor.danger) * 100);

    setText(`${key}Val`, shown);
    setText(`${key}Pct`, percent);
    setText(`${key}Adc`, `${adc} / 1023`);

    const chip = document.getElementById(`${key}Status`);
    if (chip) {
      chip.innerText = label;
      chip.className = `status-chip ${state}`;
    }

    const card = document.getElementById(`${key}Val`)?.closest(".sensor-card");
    if (card) {
      card.classList.toggle("highlighted", state !== "ok");
      const bar = card.querySelector(".th-progress");
      if (bar) {
        bar.style.width = `${Math.min(100, (value / sensor.danger) * 100).toFixed(0)}%`;
        bar.className = `th-progress ${state}`;
      }
    }

    // Dashboard tile
    setText(`tile${sensor.cap}Val`, shown);
    setText(`tile${sensor.cap}Pct`, percent);
    const tile = document.getElementById(`tile${sensor.cap}Val`)?.closest(".summary-tile");
    if (tile) {
      tile.className = `summary-tile ${state}`;
      const tileChip = tile.querySelector(".status-chip");
      if (tileChip) {
        tileChip.innerText = label;
        tileChip.className = `status-chip ${state}`;
      }
    }

    // Sidebar list and chart readout strip
    setText(sensor.sb, `${shown} PPM`);
    setText(`ro${sensor.cap}`, `${sensor.name}: ${shown} PPM`);
  });

  updateGlobalStatus(worst);
  setText("hwHeap", `${(28.2 + Math.random() * 0.4).toFixed(1)} KB`);
}

function updateGlobalStatus(worst) {
  if (worst === "ok") alertsAcknowledged = false;

  // Sidebar "Dashboard" badge
  const badge = document.querySelector('.sidebar-nav .nav-item[href="#dashboard"] .badge');
  if (badge) {
    badge.innerText = { ok: "SYS OK", warn: "WARN", danger: "ALERT" }[worst];
    badge.className = `badge ${worst === "danger" ? "danger-solid" : worst}`;
  }

  // Keep "WARNING ACKNOWLEDGED" after Ack All until readings are normal again
  if (alertsAcknowledged && worst === "warn") return;

  const wrap = document.querySelector(".status-summary");
  const text = document.getElementById("topStatus");
  if (!wrap || !text) return;

  wrap.className = `status-summary ${worst}`;
  text.style.color = "";
  text.innerText = {
    ok: "TELEMETRY NORMAL",
    warn: "TELEMETRY WARNING",
    danger: "TELEMETRY DANGER"
  }[worst];

  const dot = wrap.querySelector(".dot");
  if (dot) dot.className = `dot ${worst}`;
}

function setTileFlame(tripped) {
  const chip = document.getElementById("tileFlameStatus");
  setText("tileFlameVal", tripped ? "184" : "912");

  const flameReadout = document.getElementById("roFlame");
  if (flameReadout) {
    flameReadout.innerText = tripped ? "Flame: DETECTED" : "Flame: No Event";
    flameReadout.className = tripped ? "text-bad" : "text-muted";
  }
  if (!chip) return;
  chip.innerText = tripped ? "TRIPPED" : "NORMAL";
  chip.className = tripped ? "status-chip danger" : "status-chip ok";
}

function setButtonLabel(button, text) {
  const label = button.querySelector(".btn-label");
  if (label) label.innerText = text;
  else button.innerText = text;
}

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.innerText = value;
}

function random(min, max) {
  return Math.floor(min + Math.random() * (max - min + 1));
}
    

// ==================== COLLAPSIBLE NAV ====================

function setupNavToggle() {
  const layout = document.querySelector(".app-layout");
  const toggle = document.getElementById("navToggle");
  if (!layout || !toggle) return;

  const mobileQuery = window.matchMedia("(max-width: 860px)");
  const STORAGE_KEY = "navCollapsed"; // remembered on desktop only

  const closeButton = document.getElementById("navClose");
  const backdrop = document.getElementById("navBackdrop");

  function setCollapsed(collapsed) {
    layout.classList.toggle("collapsed", collapsed);
    toggle.setAttribute("aria-expanded", String(!collapsed));
    // Lock page scroll while the mobile drawer is open
    document.body.classList.toggle("nav-open", mobileQuery.matches && !collapsed);
  }

  function closeDrawer() {
    setCollapsed(true);
    toggle.focus();
  }

  function applyDefault() {
    if (mobileQuery.matches) {
      setCollapsed(true); // menu closed by default on phones
      return;
    }
    let saved = null;
    try { saved = localStorage.getItem(STORAGE_KEY); } catch (e) {}
    setCollapsed(saved === "1");
  }

  toggle.addEventListener("click", () => {
    const collapsed = !layout.classList.contains("collapsed");
    setCollapsed(collapsed);
    if (!mobileQuery.matches) {
      try { localStorage.setItem(STORAGE_KEY, collapsed ? "1" : "0"); } catch (e) {}
    }
  });

  // Mobile drawer: close button, backdrop tap and Escape key
  closeButton?.addEventListener("click", closeDrawer);
  backdrop?.addEventListener("click", () => setCollapsed(true));
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && mobileQuery.matches &&
        !layout.classList.contains("collapsed")) {
      closeDrawer();
    }
  });

  // Close the menu after choosing a link on mobile
  document.querySelectorAll(".sidebar-nav .nav-item").forEach(link => {
    link.addEventListener("click", () => {
      if (mobileQuery.matches) setCollapsed(true);
    });
  });

  // Re-apply defaults when crossing the mobile/desktop breakpoint
  mobileQuery.addEventListener("change", applyDefault);

  applyDefault();
}


// ==================== EXHAUST FAN CONTROL ====================
// Modes cycle: AUTO (interlock decides) -> ON (forced) -> OFF (forced) -> AUTO

function setupFanButton() {
  const button = document.getElementById("btnFanToggle");
  if (!button) return;

  const order = ["auto", "on", "off"];

  button.addEventListener("click", () => {
    const current = button.dataset.mode || "auto";
    const next = order[(order.indexOf(current) + 1) % order.length];

    // Safety: confirm before forcing the fan off while gas is elevated
    if (next === "off" && isGasElevated()) {
      const ok = window.confirm(
        "Gas level is elevated. Turn the exhaust fan OFF anyway?"
      );
      if (!ok) return;
    }

    applyFanMode(next);
    sendFanCommand(next);
  });

  applyFanMode("auto");
}

function applyFanMode(mode) {
  const button = document.getElementById("btnFanToggle");
  const label = document.getElementById("fanLabel");
  const pill = document.getElementById("fanPill");
  if (!button) return;

  button.dataset.mode = mode;
  button.classList.remove("is-auto", "is-on", "is-off");
  button.classList.add(`is-${mode}`);
  button.setAttribute("aria-label", `Exhaust fan mode: ${mode.toUpperCase()}`);

  const text = { auto: "Auto", on: "On", off: "Off" }[mode];
  if (label) label.innerText = `Exhaust: ${text}`;

  if (pill) {
    const texts = {
      auto: "EXHAUST FAN: ACTIVE (AUTO)",
      on: "EXHAUST FAN: ACTIVE (MANUAL)",
      off: "EXHAUST FAN: OFF (MANUAL)"
    };
    pill.innerText = texts[mode];
    pill.classList.remove("ok", "off");
    pill.classList.add(mode === "off" ? "off" : "ok");
  }
}

function isGasElevated() {
  const ids = ["coStatus", "h2Status", "nh3Status", "h2sStatus"];
  return ids.some(id => {
    const el = document.getElementById(id);
    return el && /WARNING|DANGER/i.test(el.innerText);
  });
}

function sendFanCommand(mode) {
  // Hook for the ESP8266. Add a matching route on the device, for example
  // server.on("/api/fan", ...) reading ?mode=auto|on|off, then enable:
  //
  // fetch(`/api/fan?mode=${mode}`, { method: "POST" })
  //   .then(r => { if (!r.ok) throw new Error(r.status); })
  //   .catch(err => console.warn("Fan command failed:", err));
  console.log("Fan mode:", mode);
}


// ==================== TABBED VIEWS (hash router) ====================
// #dashboard, #sensors, #live-monitoring, #alert-history

function setupRouter() {
  const routes = {
    "dashboard": "view-dashboard",
    "sensors": "view-sensors",
    "live-monitoring": "view-live",
    "alert-history": "view-alerts",
    "config": "view-config"
  };

  const views = document.querySelectorAll(".view");
  const links = document.querySelectorAll('.sidebar-nav .nav-item[href^="#"]');

  function show() {
    const key = location.hash.replace("#", "") || "dashboard";
    if (!routes[key]) return; // links without a page yet (e.g. Alert History)

    views.forEach(view => view.classList.toggle("active", view.id === routes[key]));

    links.forEach(link => {
      const on = link.getAttribute("href") === `#${key}`;
      link.classList.toggle("active", on);
      if (on) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });

    window.scrollTo(0, 0);

  }

  window.addEventListener("hashchange", show);
  show();
}


// ==================== ALERT HISTORY SEARCH ====================
// Matches sensor, status, date and time (and gas names). Several words must
// all match, e.g. "co active" or "2026-12-07 resolved".

function setupAlertSearch() {
  const input = document.getElementById("alertSearch");
  const clearButton = document.getElementById("alertSearchClear");
  const table = document.getElementById("alertTable");
  const count = document.getElementById("alertCount");
  const empty = document.getElementById("alertEmpty");
  const emptyTerm = document.getElementById("alertEmptyTerm");
  const emptyClear = document.getElementById("alertEmptyClear");
  if (!input || !table) return;

  const rows = Array.from(table.querySelectorAll("tbody tr[data-status]"));

  // Build a lowercase search index once per row
  rows.forEach(row => {
    row.dataset.search = `${row.textContent} ${row.dataset.keywords || ""}`
      .replace(/\s+/g, " ")
      .toLowerCase();
  });

  // Keep the "ACT" badge and subtitle in step with the records
  const active = rows.filter(row => row.dataset.status === "active").length;
  setText("sbAlertCount", `${active} ACT`);
  const subtitle = document.querySelector("#view-alerts .chart-subtitle");
  if (subtitle) subtitle.innerText = `Demo entries, ${active} active`;

  function applySearch() {
    const query = input.value.trim().toLowerCase();
    const terms = query.split(/\s+/).filter(Boolean);
    let visible = 0;

    rows.forEach(row => {
      const match = terms.every(term => row.dataset.search.includes(term));
      row.hidden = !match;
      if (match) visible++;
    });

    clearButton.hidden = input.value === "";
    count.innerText = `${visible} of ${rows.length} records`;
    if (emptyTerm) emptyTerm.innerText = input.value.trim();
    if (empty) empty.hidden = visible !== 0;
  }

  function resetSearch() {
    input.value = "";
    applySearch();
    input.focus();
  }

  input.addEventListener("input", applySearch);
  input.addEventListener("keydown", event => {
    if (event.key === "Escape" && input.value) {
      event.preventDefault();
      resetSearch();
    }
  });
  clearButton?.addEventListener("click", resetSearch);
  emptyClear?.addEventListener("click", resetSearch);

  applySearch();
}
