(() => {
  "use strict";

  const css = getComputedStyle(document.documentElement);
  const C = {
    paper: css.getPropertyValue("--paper").trim() || "#EAEAF2",
    grid: css.getPropertyValue("--grid").trim() || "#FFFFFF",
    ink: css.getPropertyValue("--ink").trim() || "#262626",
    ink2: css.getPropertyValue("--ink-2").trim() || "#545A66",
    blue: css.getPropertyValue("--blue").trim() || "#1F77B4",
    orange: css.getPropertyValue("--orange").trim() || "#FF7F0E",
  };
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  // Small seeded RNG so figures look the same on every load.
  function rng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(r) {
    let u = 0, v = 0;
    while (u === 0) u = r();
    while (v === 0) v = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  const smooth = (t) => t * t * (3 - 2 * t);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ------------------------------------------------------------------
   * Hero: interactive transit light curve
   * ------------------------------------------------------------------ */
  const canvas = document.getElementById("lc");
  if (canvas) {
    const ctx = canvas.getContext("2d");
    const frame = canvas.parentElement;

    const FLUX_MIN = 0.9855, FLUX_MAX = 1.0045;
    const DEPTH = 0.0105;
    const NOISE = 0.00115;

    let W = 0, H = 0, dpr = 1;
    let plot = { x: 0, y: 0, w: 0, h: 0 };
    let noise = [];
    let cx = 0, target = 0;
    let mode = "auto";          // "auto" sweeps on its own, "pointer" follows the cursor
    let running = false, visible = true, last = 0;

    function layout() {
      const rect = frame.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = rect.width; H = rect.height;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const narrow = W < 560;
      const left = narrow ? 58 : 66, bottom = 40, top = 8, right = 4;
      plot = { x: left, y: top, w: W - left - right, h: H - top - bottom };

      const step = narrow ? 3.2 : 3.6;
      const n = Math.max(40, Math.floor(plot.w / step));
      const r = rng(1729);
      noise = Array.from({ length: n }, () => gauss(r) * NOISE);

      if (!cx) cx = plot.w * 0.62;
      cx = clamp(cx, -plot.w * 0.1, plot.w * 1.1);
      target = cx;
    }

    function halfWidth() { return Math.max(26, plot.w * 0.036); }

    function model(x) {
      const hw = halfWidth(), ingress = hw * 0.4;
      const d = Math.abs(x - cx);
      if (d >= hw) return 1;
      const t = clamp((hw - d) / ingress, 0, 1);
      // Slight limb-darkening curvature at the bottom of the transit.
      const limb = 0.88 + 0.12 * (1 - (d / hw) ** 2);
      return 1 - DEPTH * smooth(t) * limb;
    }

    const yOf = (f) => plot.y + (FLUX_MAX - f) / (FLUX_MAX - FLUX_MIN) * plot.h;

    function draw() {
      ctx.clearRect(0, 0, W, H);
      const { x: px, y: py, w: pw, h: ph } = plot;

      // Axes face + white gridlines, seaborn darkgrid style.
      ctx.fillStyle = "#E3E3EC";
      ctx.fillRect(px, py, pw, ph);
      ctx.strokeStyle = C.grid;
      ctx.lineWidth = 1;

      ctx.font = `500 12px "Bricolage Grotesque", system-ui, sans-serif`;
      ctx.fillStyle = C.ink2;

      // y ticks
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      for (let f = 0.990; f <= 1.0001; f += 0.005) {
        const y = Math.round(yOf(f)) + 0.5;
        ctx.beginPath(); ctx.moveTo(px, y); ctx.lineTo(px + pw, y); ctx.stroke();
        ctx.fillText(f.toFixed(3), px - 8, y);
      }
      // x ticks: days
      const days = 12;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      const tickEvery = pw < 500 ? 4 : 2;
      for (let d = 0; d <= days; d += tickEvery) {
        const x = Math.round(px + (d / days) * pw) + 0.5;
        ctx.beginPath(); ctx.moveTo(x, py); ctx.lineTo(x, py + ph); ctx.stroke();
        ctx.fillText(String(d), x, py + ph + 7);
      }
      ctx.fillText("Time (days)", px + pw / 2, py + ph + 22);

      ctx.save();
      ctx.translate(10, py + ph / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textBaseline = "middle";
      ctx.fillText("Relative flux", 0, 0);
      ctx.restore();

      // Clip data to the axes.
      ctx.save();
      ctx.beginPath(); ctx.rect(px, py, pw, ph); ctx.clip();

      // Observations
      const n = noise.length;
      ctx.fillStyle = C.blue;
      ctx.globalAlpha = 0.62;
      for (let i = 0; i < n; i++) {
        const x = (i + 0.5) / n * pw;
        const f = model(x) + noise[i];
        ctx.beginPath();
        ctx.arc(px + x, yOf(f), 1.7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Transit model
      ctx.strokeStyle = C.orange;
      ctx.lineWidth = 2.25;
      ctx.lineJoin = "round";
      ctx.beginPath();
      for (let x = 0; x <= pw; x += 2) {
        const y = yOf(model(x));
        x === 0 ? ctx.moveTo(px + x, y) : ctx.lineTo(px + x, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    function tick(now) {
      if (!running) return;
      const dt = Math.min(0.05, (now - (last || now)) / 1000);
      last = now;

      if (mode === "auto") {
        // Sweep left to right once every ~10 s, re-entering from the left.
        target += (plot.w * 1.2 / 10) * dt;
        if (target > plot.w + halfWidth() * 1.5) {
          target = -halfWidth() * 1.5;
          cx = target;
        }
        cx = target;
      } else {
        cx += (target - cx) * (1 - Math.pow(0.0015, dt));
      }
      draw();
      requestAnimationFrame(tick);
    }

    function start() {
      if (running || reduceMotion.matches || !visible) return;
      running = true; last = 0;
      requestAnimationFrame(tick);
    }
    function stop() { running = false; }

    frame.addEventListener("pointermove", (e) => {
      const rect = frame.getBoundingClientRect();
      target = clamp(e.clientX - rect.left - plot.x, 0, plot.w);
      mode = "pointer";
      if (reduceMotion.matches) { cx = target; draw(); }
    });
    frame.addEventListener("pointerleave", () => {
      mode = "auto";
      target = cx;
    });

    new ResizeObserver(() => { layout(); draw(); }).observe(frame);
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      visible ? start() : stop();
    }).observe(frame);
    reduceMotion.addEventListener?.("change", () => {
      if (reduceMotion.matches) { stop(); cx = plot.w * 0.62; draw(); } else start();
    });
    document.addEventListener("visibilitychange", () => {
      document.hidden ? stop() : start();
    });

    layout(); draw(); start();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);
  }

  /* ------------------------------------------------------------------
   * Project figures (static SVG, drawn once)
   * ------------------------------------------------------------------ */
  const NS = "http://www.w3.org/2000/svg";
  function el(name, attrs, parent) {
    const node = document.createElementNS(NS, name);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(node);
    return node;
  }
  function gridlines(svg, step, opacity = 1) {
    const g = el("g", { stroke: C.grid, "stroke-width": 1, opacity }, svg);
    for (let x = step; x < 320; x += step) el("line", { x1: x, y1: 0, x2: x, y2: 180 }, g);
    for (let y = step; y < 180; y += step) el("line", { x1: 0, y1: y, x2: 320, y2: y }, g);
  }
  const FONT = `"Bricolage Grotesque", system-ui, sans-serif`;

  const figures = {
    aria(svg) {
      gridlines(svg, 40);
      const names = ["Scout", "Profiler", "Engage", "Onboard"];
      const xs = [44, 121, 199, 276], y = 82;
      const arrows = el("g", { stroke: C.ink, "stroke-width": 1.5, fill: "none" }, svg);
      for (let i = 0; i < 3; i++) {
        const x1 = xs[i] + 20, x2 = xs[i + 1] - 22;
        el("line", { x1, y1: y, x2, y2: y }, arrows);
        el("path", { d: `M${x2 - 6} ${y - 5} L${x2} ${y} L${x2 - 6} ${y + 5}` }, arrows);
      }
      xs.forEach((x, i) => {
        el("circle", {
          cx: x, cy: y, r: 17,
          fill: i === 3 ? C.orange : C.blue,
          stroke: C.grid, "stroke-width": 3,
        }, svg);
        const t = el("text", {
          x, y: y + 40, "text-anchor": "middle",
          "font-family": FONT, "font-size": 13, "font-weight": 600, fill: C.ink,
        }, svg);
        t.textContent = names[i];
      });
      const cap = el("text", {
        x: 160, y: 158, "text-anchor": "middle",
        "font-family": FONT, "font-size": 11.5, fill: C.ink2,
      }, svg);
      cap.textContent = "life event to open account";
    },

    exo(svg) {
      gridlines(svg, 40);
      const r = rng(42);
      const base = 62, depth = 66, mid = 160, hw = 34, ing = 12;
      const yAt = (x) => {
        const d = Math.abs(x - mid);
        if (d >= hw) return base;
        return base + depth * smooth(clamp((hw - d) / ing, 0, 1));
      };
      const dots = el("g", { fill: C.blue, "fill-opacity": 0.6 }, svg);
      for (let i = 0; i < 150; i++) {
        const x = 12 + r() * 296;
        el("circle", { cx: x.toFixed(1), cy: (yAt(x) + gauss(r) * 6).toFixed(1), r: 1.8 }, dots);
      }
      let d = "";
      for (let x = 8; x <= 312; x += 2) d += (x === 8 ? "M" : "L") + x + " " + yAt(x).toFixed(1);
      el("path", { d, fill: "none", stroke: C.orange, "stroke-width": 2.25, "stroke-linejoin": "round" }, svg);
    },

    solar(svg) {
      gridlines(svg, 40, 0.55);
      const cx = 160, cy = 90;
      const orbits = [
        { r: 22, a: 40, s: 3.2 },
        { r: 36, a: 200, s: 4 },
        { r: 52, a: 310, s: 4.6 },
        { r: 70, a: 130, s: 3.8 },
        { r: 112, a: 248, s: 7.5 },
        { r: 150, a: 18, s: 6.2 },
      ];
      const ring = el("g", { fill: "none", stroke: C.ink, "stroke-opacity": 0.22, "stroke-width": 1 }, svg);
      orbits.forEach((o) => el("circle", { cx, cy, r: o.r }, ring));
      el("circle", { cx, cy, r: 11, fill: C.orange }, svg);
      orbits.forEach((o) => {
        const rad = (o.a * Math.PI) / 180;
        el("circle", {
          cx: (cx + o.r * Math.cos(rad)).toFixed(1),
          cy: (cy + o.r * Math.sin(rad)).toFixed(1),
          r: o.s, fill: C.blue, stroke: C.paper, "stroke-width": 1.5,
        }, svg);
      });
    },
  };

  document.querySelectorAll("svg[data-fig]").forEach((svg) => {
    const fn = figures[svg.dataset.fig];
    if (fn) fn(svg);
  });

  /* ------------------------------------------------------------------
   * Sidebar: mark the section currently in view
   * ------------------------------------------------------------------ */
  const links = new Map();
  document.querySelectorAll(".side a[href^='#']").forEach((a) => links.set(a.getAttribute("href").slice(1), a));
  if (links.size && "IntersectionObserver" in window) {
    const setCurrent = (id) => {
      links.forEach((a, key) => {
        if (key === id) a.setAttribute("aria-current", "true");
        else a.removeAttribute("aria-current");
      });
    };
    const spy = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) setCurrent(e.target.id); });
    }, { rootMargin: "-35% 0px -60% 0px" });
    links.forEach((_, id) => {
      const section = document.getElementById(id);
      if (section) spy.observe(section);
    });
  }
})();
