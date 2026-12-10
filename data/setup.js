const wifiForm = document.getElementById("wifiForm");
const ssidInput = document.getElementById("ssid");
const passwordInput = document.getElementById("password");
const togglePw = document.getElementById("togglePw");
const scanBtn = document.getElementById("scanBtn");
const networkList = document.getElementById("networkList");
const message = document.getElementById("message");

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value == null || value === "" ? "-" : value;
}

function showMessage(text, type = "") {
  message.textContent = text;
  message.className = `alert ${type}`;
}

async function refreshStatus() {
  try {
    const response = await fetch("/api/status", { cache: "no-store" });
    const data = await response.json();

    setText("connState", data.connected ? "Connected" : (data.connecting ? "Connecting" : "Not connected"));
    setText("ssidNow", data.ssid);
    setText("staIP", data.staIP);
    setText("rssi", data.connected && data.rssi ? `${data.rssi} dBm` : "-");
    setText("apIP", data.apIP);

    const dot = document.getElementById("pillDot");
    dot.className = `dot ${data.connected ? "ok" : (data.connecting ? "warn" : "danger")}`;
    setText("pillText", data.connected ? "Connected" : (data.connecting ? "Connecting" : "Setup mode"));
  } catch (error) {
    document.getElementById("pillDot").className = "dot danger";
    setText("pillText", "Unavailable");
  }
}

async function scanNetworks() {
    
  scanBtn.disabled = true;
  scanBtn.textContent = "Scanning...";

  try {
    const response = await fetch("/api/scan", { cache: "no-store" });
    const data = await response.json();

    if (data.scanning) {
      setTimeout(scanNetworks, 1500);
      return;
    }

    networkList.replaceChildren();
    if (!data.networks || data.networks.length === 0) {
      networkList.innerHTML = '<p class="muted small">No networks found.</p>';
      return;
    }

    data.networks.forEach((network) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "network";
      button.innerHTML = `<span>${escapeHtml(network.ssid)}</span><span class="mono muted">${network.rssi} dBm</span>`;
      button.addEventListener("click", () => {
        ssidInput.value = network.ssid;
        ssidInput.focus();
      });
      networkList.appendChild(button);
    });
  } catch (error) {
    showMessage("Could not scan for networks.", "error");
  } finally {
    scanBtn.disabled = false;
    scanBtn.textContent = "Scan";
  }
}

function escapeHtml(value) {
  const span = document.createElement("span");
  span.textContent = value;
  return span.innerHTML;
}

togglePw.addEventListener("click", () => {
  const showing = passwordInput.type === "text";
  passwordInput.type = showing ? "password" : "text";
  togglePw.textContent = showing ? "Show" : "Hide";
});

scanBtn.addEventListener("click", scanNetworks);

document.getElementById("clearBtn").addEventListener("click", () => {
  wifiForm.reset();
  ssidInput.focus();
  message.className = "alert hidden";
});

wifiForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const submitBtn = document.getElementById("submitBtn");
  submitBtn.disabled = true;
  submitBtn.textContent = "Connecting...";
  showMessage("Connecting to Wi-Fi...");

  try {
    const body = new URLSearchParams({
      ssid: ssidInput.value,
      password: passwordInput.value
    });

    const response = await fetch("/connect", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    });
    const data = await response.json();

    if (data.ok) {
      showMessage("Wi-Fi settings saved. The device is reconnecting...", "success");
      setTimeout(refreshStatus, 3000);
    } else {
      showMessage(data.error || "Could not connect.", "error");
    }
  } catch (error) {
    showMessage("Could not send Wi-Fi settings.", "error");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Connect";
  }
});

refreshStatus();
setInterval(refreshStatus, 5000);
