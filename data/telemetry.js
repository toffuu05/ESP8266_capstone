document.addEventListener("DOMContentLoaded", () => {
  const canvas = document.getElementById("telemetryCanvas");
  const wrapper = canvas?.closest(".canvas-wrapper");
  const filterButtons = document.querySelectorAll(".filter-btn");
  const config = window.SENSOR_CONFIG; // shared with the sensor cards (script.js)
  if (!canvas || !wrapper || !config) return;

  const ctx = canvas.getContext("2d");
  const ranges = { "15m": 32, "1h": 48, "6h": 64, "24h": 80, "7d": 96 };
  const colors = { co: "#f59e0b", h2: "#38bdf8", nh3: "#818cf8", h2s: "#10b981" };
  let activeRange = "1h";
  let animationFrame = null;

  const series = Object.entries(config).map(([key, sensor]) => ({
    key,
    color: colors[key] || "#94a3b8",
    ...sensor
  }));

  // history[range][sensor] = array of readings in real units (PPM).
  // The newest value always equals what the sensor cards show.
  const history = {};

  function seedHistory(sensor, count) {
    const values = new Array(count);
    let value = sensor.base;

    for (let i = count - 1; i >= 0; i--) {
      values[i] = value;
      value += (Math.random() - 0.5) * sensor.spread * 2.5;
      value = Math.max(0, value);
      value += (sensor.base - value) * 0.15; // keep it near the sensor's normal level
    }
    return values;
  }

  Object.entries(ranges).forEach(([range, count]) => {
    history[range] = {};
    series.forEach(sensor => {
      history[range][sensor.key] = seedHistory(sensor, count);
    });
  });

  // Every new sensor reading is appended to every range (oldest point drops off)
  window.addEventListener("telemetry:update", event => {
    const reading = event.detail || {};

    Object.keys(history).forEach(range => {
      series.forEach(sensor => {
        const value = reading[sensor.key];
        if (typeof value !== "number") return;
        const values = history[range][sensor.key];
        values.push(value);
        values.shift();
      });
    });

    scheduleDraw();
  });

  function drawChart() {
    const rect = wrapper.getBoundingClientRect();
    if (!rect.width || !rect.height) return; // tab is hidden, drawn again when shown
    const width = Math.max(320, Math.floor(rect.width));
    const height = Math.max(160, Math.floor(rect.height));
    const dpr = window.devicePixelRatio || 1;

    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const padding = { left: 38, right: 14, top: 20, bottom: 28 };
    const chartWidth = width - padding.left - padding.right;
    const chartHeight = height - padding.top - padding.bottom;

    // Every line is scaled as a percentage of that sensor's DANGER level, so
    // the heights are comparable and match the bars on the sensor cards.
    const yFor = fraction =>
      padding.top + chartHeight - Math.min(1, Math.max(0, fraction)) * chartHeight;

    ctx.font = "10px ui-monospace, monospace";
    ctx.fillStyle = "#64748b";
    ctx.textAlign = "right";

    for (let i = 0; i <= 4; i++) {
      const y = padding.top + (chartHeight / 4) * i;
      ctx.strokeStyle = "#171b26";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padding.left, y);
      ctx.lineTo(width - padding.right, y);
      ctx.stroke();
      ctx.fillText(`${100 - i * 25}%`, padding.left - 8, y + 3);
    }

    ctx.textAlign = "left";
    ctx.fillText("% of danger level", padding.left, 11);

    // Danger line (100%)
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = "rgba(244, 63, 94, 0.55)";
    ctx.beginPath();
    ctx.moveTo(padding.left, yFor(1));
    ctx.lineTo(width - padding.right, yFor(1));
    ctx.stroke();

    // Each sensor's own warning limit, dashed in its colour
    series.forEach(sensor => {
      const y = yFor(sensor.warn / sensor.danger);
      ctx.strokeStyle = hexToRgba(sensor.color, 0.4);
      ctx.beginPath();
      ctx.moveTo(padding.left, y);
      ctx.lineTo(width - padding.right, y);
      ctx.stroke();
    });
    ctx.setLineDash([]);

    // Lines
    series.forEach((sensor, index) => {
      const values = history[activeRange][sensor.key];
      const points = values.map((value, i) => ({
        x: padding.left + (i / (values.length - 1)) * chartWidth,
        y: yFor(value / sensor.danger)
      }));

      ctx.beginPath();
      ctx.strokeStyle = sensor.color;
      ctx.lineWidth = index === 0 ? 2.2 : 1.8;
      ctx.moveTo(points[0].x, points[0].y);

      for (let i = 1; i < points.length; i++) {
        const prev = points[i - 1];
        const curr = points[i];
        ctx.quadraticCurveTo(prev.x, prev.y, (prev.x + curr.x) / 2, (prev.y + curr.y) / 2);
      }
      ctx.lineTo(points[points.length - 1].x, points[points.length - 1].y);
      ctx.stroke();

      // Dot on the newest reading (matches the card value)
      const last = points[points.length - 1];
      ctx.fillStyle = sensor.color;
      ctx.beginPath();
      ctx.arc(last.x, last.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.fillStyle = "#64748b";
    ctx.textAlign = "left";
    ctx.fillText(`\u2212${activeRange}`, padding.left, height - 8);
    ctx.textAlign = "right";
    ctx.fillText("NOW", width - padding.right, height - 8);
  }

  function hexToRgba(hex, alpha) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }

  function scheduleDraw() {
    if (animationFrame) cancelAnimationFrame(animationFrame);
    animationFrame = requestAnimationFrame(drawChart);
  }

  filterButtons.forEach(button => {
    button.addEventListener("click", () => {
      filterButtons.forEach(item => item.classList.remove("active"));
      button.classList.add("active");
      activeRange = button.textContent.trim();
      scheduleDraw();
    });
  });

  if (window.ResizeObserver) {
    new ResizeObserver(scheduleDraw).observe(wrapper);
  } else {
    window.addEventListener("resize", scheduleDraw);
  }

  scheduleDraw();
});
