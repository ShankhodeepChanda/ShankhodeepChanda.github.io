(() => {
  "use strict";

  const root = document.documentElement;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  // Theme colours come from CSS custom properties; re-read them when the theme changes.
  const C = {};
  function readColors() {
    const css = getComputedStyle(root);
    const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    C.paper = v("--paper", "#EAEAF2");
    C.grid = v("--grid", "#FFFFFF");
    C.ink = v("--ink", "#262626");
    C.ink2 = v("--ink-2", "#545A66");
    C.blue = v("--blue", "#1F77B4");
    C.orange = v("--orange", "#FF7F0E");
    C.dark = root.getAttribute("data-theme") === "dark";
  }
  readColors();

  const themeListeners = [];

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
   * Light / dark toggle
   * ------------------------------------------------------------------ */
  const toggle = document.querySelector(".theme-toggle");
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  function applyTheme(theme, store) {
    root.setAttribute("data-theme", theme);
    if (store) { try { localStorage.setItem("theme", theme); } catch (e) { /* private mode */ } }
    if (toggle) toggle.setAttribute("aria-label", theme === "dark" ? "Switch to light theme" : "Switch to dark theme");
    readColors();
    if (metaTheme) metaTheme.setAttribute("content", C.paper);
    themeListeners.forEach((fn) => fn());
  }
  if (toggle) {
    toggle.addEventListener("click", () => {
      applyTheme(root.getAttribute("data-theme") === "dark" ? "light" : "dark", true);
    });
  }
  applyTheme(root.getAttribute("data-theme") || "light", false);

  /* ------------------------------------------------------------------
   * Background: drifting isobars
   * A pressure field (Perlin noise plus a wandering low-pressure "storm"
   * whose surroundings are twisted into a spiral) contoured with marching
   * squares, like a weather chart. The pointer adds a small high-pressure
   * bump that the lines bend around.
   * ------------------------------------------------------------------ */
  const bg = document.querySelector(".bg-field");
  if (bg) {
    const bctx = bg.getContext("2d");

    // Improved Perlin noise (3D), seeded so the field is the same on every visit.
    const perm = new Uint8Array(512);
    {
      const r = rng(2026), p = Array.from({ length: 256 }, (_, i) => i);
      for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
      for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
    }
    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    const lerp = (a, b, t) => a + t * (b - a);
    function grad(h, x, y, z) {
      h &= 15;
      const u = h < 8 ? x : y;
      const v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
      return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
    }
    function noise(x, y, z) {
      const X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
      x -= Math.floor(x); y -= Math.floor(y); z -= Math.floor(z);
      const u = fade(x), v = fade(y), w = fade(z);
      const A = perm[X] + Y, AA = perm[A] + Z, AB = perm[A + 1] + Z;
      const B = perm[X + 1] + Y, BA = perm[B] + Z, BB = perm[B + 1] + Z;
      return lerp(
        lerp(lerp(grad(perm[AA], x, y, z), grad(perm[BA], x - 1, y, z), u),
             lerp(grad(perm[AB], x, y - 1, z), grad(perm[BB], x - 1, y - 1, z), u), v),
        lerp(lerp(grad(perm[AA + 1], x, y, z - 1), grad(perm[BA + 1], x - 1, y, z - 1), u),
             lerp(grad(perm[AB + 1], x, y - 1, z - 1), grad(perm[BB + 1], x - 1, y - 1, z - 1), u), v),
        w);
    }

    const LEVELS = [];
    for (let l = -0.9; l <= 0.91; l += 0.12) LEVELS.push(+l.toFixed(2));

    let BW = 0, BH = 0, bdpr = 1, cell = 24, cols = 0, rows = 0, field = new Float32Array(0);
    let bgRaf = 0, bgLast = 0, bgTime = 0;
    const pointer = { x: -9999, y: -9999, k: 0, target: 0 };

    function bgLayout() {
      bdpr = Math.min(window.devicePixelRatio || 1, 2);
      BW = window.innerWidth; BH = window.innerHeight;
      bg.width = Math.round(BW * bdpr);
      bg.height = Math.round(BH * bdpr);
      bctx.setTransform(bdpr, 0, 0, bdpr, 0, 0);
      cell = BW < 700 ? 20 : 16;   // finer grid = smoother isobars
      cols = Math.ceil(BW / cell) + 1;
      rows = Math.ceil(BH / cell) + 1;
      field = new Float32Array(cols * rows);
    }

    function sample(t) {
      const sc = 1 / 300;
      // The storm drifts on a slow Lissajous path across the viewport.
      const sx = BW * (0.5 + 0.34 * Math.sin(t * 0.021)), sy = BH * (0.5 + 0.3 * Math.sin(t * 0.017 + 1.3));
      const R = Math.max(BW, BH) * 0.16;
      const twist = 2.6 + 0.4 * Math.sin(t * 0.05);
      for (let j = 0; j < rows; j++) {
        const y = j * cell;
        for (let i = 0; i < cols; i++) {
          const x = i * cell;
          const dx = x - sx, dy = y - sy;
          const r2 = dx * dx + dy * dy, r = Math.sqrt(r2);
          // Twist the noise around the storm's eye to draw spiral bands.
          const a = twist * Math.exp(-r / (R * 1.6));
          const ca = Math.cos(a), sa = Math.sin(a);
          const rx = sx + dx * ca - dy * sa, ry = sy + dx * sa + dy * ca;
          let f = noise(rx * sc, ry * sc, t * 0.035) * 1.25;
          f -= 1.05 * Math.exp(-r2 / (2 * R * R));
          if (pointer.k > 0.001) {
            const px = x - pointer.x, py = y - pointer.y;
            f += 0.55 * pointer.k * Math.exp(-(px * px + py * py) / (2 * 120 * 120));
          }
          field[j * cols + i] = f;
        }
      }
    }

    // Marching squares: one path per level, linear interpolation along cell edges.
    function contour(level, path) {
      for (let j = 0; j < rows - 1; j++) {
        for (let i = 0; i < cols - 1; i++) {
          const a = field[j * cols + i], b = field[j * cols + i + 1];
          const c = field[(j + 1) * cols + i + 1], d = field[(j + 1) * cols + i];
          const idx = (a > level ? 8 : 0) | (b > level ? 4 : 0) | (c > level ? 2 : 0) | (d > level ? 1 : 0);
          if (idx === 0 || idx === 15) continue;
          const x = i * cell, y = j * cell;
          const top = () => [x + cell * (level - a) / (b - a), y];
          const right = () => [x + cell, y + cell * (level - b) / (c - b)];
          const bottom = () => [x + cell * (level - d) / (c - d), y + cell];
          const left = () => [x, y + cell * (level - a) / (d - a)];
          const seg = (p, q) => { path.moveTo(p[0], p[1]); path.lineTo(q[0], q[1]); };
          switch (idx) {
            case 1: case 14: seg(left(), bottom()); break;
            case 2: case 13: seg(bottom(), right()); break;
            case 3: case 12: seg(left(), right()); break;
            case 4: case 11: seg(top(), right()); break;
            case 6: case 9: seg(top(), bottom()); break;
            case 7: case 8: seg(left(), top()); break;
            case 5: seg(left(), top()); seg(bottom(), right()); break;
            case 10: seg(top(), right()); seg(left(), bottom()); break;
          }
        }
      }
    }

    function bgDraw() {
      bctx.clearRect(0, 0, BW, BH);
      sample(bgTime);
      // Quieter over the hero so the solar system stays the focus.
      const heroFade = 0.45 + 0.55 * clamp(window.scrollY / (BH * 0.8), 0, 1);
      const base = (C.dark ? 0.13 : 0.085) * heroFade;
      bctx.lineWidth = 1;
      LEVELS.forEach((lv) => {
        const path = new Path2D();
        contour(lv, path);
        const eye = lv <= -0.55;                 // innermost isobars of the storm
        bctx.strokeStyle = eye ? C.blue : C.ink;
        bctx.globalAlpha = eye ? base * 2.2 : base;
        bctx.stroke(path);
      });
      bctx.globalAlpha = 1;
    }

    const bgAnimating = () => !reduceMotion.matches && !document.hidden;
    function bgFrame(now) {
      bgRaf = 0;
      if (bgAnimating()) {
        const dt = bgLast ? Math.min(0.1, (now - bgLast) / 1000) : 0;
        if (bgLast && now - bgLast < 32) { bgRaf = requestAnimationFrame(bgFrame); return; } // ~30 fps is plenty
        bgLast = now;
        bgTime += dt;
        pointer.k += (pointer.target - pointer.k) * Math.min(1, dt * 3);
      } else {
        bgLast = 0;
      }
      bgDraw();
      if (bgAnimating()) bgRaf = requestAnimationFrame(bgFrame);
    }
    const bgRequest = () => { if (!bgRaf) bgRaf = requestAnimationFrame(bgFrame); };

    window.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      pointer.x = e.clientX; pointer.y = e.clientY; pointer.target = 1;
    }, { passive: true });
    document.addEventListener("pointerleave", () => { pointer.target = 0; });
    window.addEventListener("resize", () => { bgLayout(); bgDraw(); bgRequest(); });
    window.addEventListener("scroll", () => { if (!bgAnimating()) bgRequest(); }, { passive: true });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { bgLast = 0; bgRequest(); } });
    reduceMotion.addEventListener?.("change", bgRequest);
    themeListeners.push(bgRequest);

    bgTime = (Date.now() / 1000) % 10000;   // start somewhere different each visit
    bgLayout();
    bgRequest();
  }

  /* ------------------------------------------------------------------
   * Hero: solar-system simulation
   * Circular orbits, real periods, starting from today's mean longitudes.
   * ------------------------------------------------------------------ */
  const PLANETS = [
    { a: 0.387, P: 87.969,   R: 2440,  L0: 252.25, color: "#7F7F7F" }, // Mercury
    { a: 0.723, P: 224.701,  R: 6052,  L0: 181.98, color: "#E377C2" }, // Venus
    { a: 1.0,   P: 365.256,  R: 6371,  L0: 100.46, color: "#1F77B4" }, // Earth
    { a: 1.524, P: 686.98,   R: 3390,  L0: 355.45, color: "#D62728" }, // Mars
    { a: 5.203, P: 4332.59,  R: 69911, L0: 34.40,  color: "#8C564B" }, // Jupiter
    { a: 9.537, P: 10759.22, R: 58232, L0: 49.94,  color: "#BCBD22", ring: true }, // Saturn
    { a: 19.19, P: 30688.5,  R: 25362, L0: 313.23, color: "#17BECF" }, // Uranus
    { a: 30.07, P: 60195,    R: 24622, L0: 304.88, color: "#9467BD" }, // Neptune
  ];
  const DAYS_PER_SECOND = 30;
  const J2000 = Date.UTC(2000, 0, 1, 12);
  const DAY = 86400000;

  const canvas = document.getElementById("orrery");
  if (canvas) {
    const ctx = canvas.getContext("2d");
    const state = {
      days: (Date.now() - J2000) / DAY,
      yaw: 0,
      tilt: 0.42,          // vertical squash of the orbital plane: 1 = seen from straight above
    };

    let W = 0, H = 0, dpr = 1, visible = true;
    let raf = 0, lastT = 0, tiltChosen = false;

    const starRng = rng(7);
    const stars = Array.from({ length: 170 }, () => ({
      x: starRng(), y: starRng(), r: starRng() < 0.85 ? 0.7 : 1.3, a: 0.25 + starRng() * 0.75,
    }));

    const animating = () => !reduceMotion.matches && visible && !document.hidden;

    function layout() {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = rect.width; H = rect.height;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // Narrow screens are width-limited, so tilt the plane further toward the viewer to fill the box.
      if (!tiltChosen && W > 0) {
        state.tilt = W < 560 ? 0.62 : 0.42;
        tiltChosen = true;
      }
    }

    function geometry() {
      const pad = 18;
      const k = state.tilt;
      const maxR = Math.max(60, Math.min(W / 2 - pad, (H / 2 - pad) / k));
      const sunR = clamp(maxR * 0.045, 8, 22);
      const rMin = sunR + Math.max(10, maxR * 0.06);
      const sizeScale = clamp(maxR / 430, 0.62, 1.1);
      return { cx: W / 2, cy: H / 2, k, maxR, sunR, rMin, sizeScale };
    }

    const orbitR = (p, g) => g.rMin + (g.maxR - g.rMin) * Math.pow(p.a / 30.07, 0.42) * 0.97;
    const planetR = (p, g) => (2.1 + 2.4 * Math.sqrt(p.R / 2440)) * g.sizeScale;

    function draw() {
      ctx.clearRect(0, 0, W, H);
      const g = geometry();

      ctx.fillStyle = C.ink;
      const starAlpha = C.dark ? 0.75 : 0.22;
      for (const s of stars) {
        ctx.globalAlpha = s.a * starAlpha;
        ctx.beginPath();
        ctx.arc(s.x * W, s.y * H, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalAlpha = C.dark ? 0.22 : 0.2;
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = 1;
      for (const p of PLANETS) {
        const r = orbitR(p, g);
        ctx.beginPath();
        ctx.ellipse(g.cx, g.cy, r, r * g.k, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      const bodies = PLANETS.map((p) => {
        const theta = ((p.L0 + (360 * state.days) / p.P) * Math.PI) / 180 + state.yaw;
        const r = orbitR(p, g);
        const depth = Math.sin(theta);            // > 0: far side of the Sun
        const persp = 1 - 0.12 * depth * Math.sqrt(1 - g.k * g.k);
        return {
          p,
          x: g.cx + r * Math.cos(theta),
          y: g.cy - r * Math.sin(theta) * g.k,
          r: planetR(p, g) * persp,
          depth,
        };
      }).sort((a, b) => b.depth - a.depth);

      bodies.filter((b) => b.depth > 0).forEach(drawPlanet);
      drawSun(g);
      bodies.filter((b) => b.depth <= 0).forEach(drawPlanet);
    }

    function drawSun(g) {
      const halo = ctx.createRadialGradient(g.cx, g.cy, g.sunR * 0.6, g.cx, g.cy, g.sunR * 3.2);
      halo.addColorStop(0, "rgba(255, 127, 14, 0.35)");
      halo.addColorStop(1, "rgba(255, 127, 14, 0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(g.cx, g.cy, g.sunR * 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#FF7F0E";
      ctx.beginPath();
      ctx.arc(g.cx, g.cy, g.sunR, 0, Math.PI * 2);
      ctx.fill();
    }

    function drawPlanet({ x, y, r, p }) {
      if (p.ring) ringArc(x, y, r, Math.PI, Math.PI * 2);   // back half of the ring
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = C.paper;
      ctx.stroke();
      if (p.ring) ringArc(x, y, r, 0, Math.PI);             // front half
    }

    function ringArc(x, y, r, a0, a1) {
      ctx.beginPath();
      ctx.ellipse(x, y, r * 2.1, r * 2.1 * (0.22 + 0.55 * state.tilt), 0, a0, a1);
      ctx.lineWidth = Math.max(1.5, r * 0.32);
      ctx.strokeStyle = C.ink;
      ctx.globalAlpha = 0.45;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    function frame(now) {
      raf = 0;
      if (animating()) {
        if (lastT) state.days += DAYS_PER_SECOND * Math.min(0.05, (now - lastT) / 1000);
        lastT = now;
      } else {
        lastT = 0;
      }
      draw();
      if (animating()) requestDraw();
    }
    function requestDraw() { if (!raf) raf = requestAnimationFrame(frame); }

    // Drag to turn (x) and tilt (y).
    let drag = null;
    canvas.addEventListener("pointerdown", (e) => {
      drag = { x: e.clientX, y: e.clientY, yaw: state.yaw, tilt: state.tilt };
      canvas.setPointerCapture(e.pointerId);
      canvas.classList.add("is-dragging");
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!drag) return;
      state.yaw = drag.yaw + (e.clientX - drag.x) * 0.008;
      state.tilt = clamp(drag.tilt + (e.clientY - drag.y) * 0.004, 0.12, 1);
      requestDraw();
    });
    const endDrag = () => { drag = null; canvas.classList.remove("is-dragging"); };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);

    canvas.addEventListener("keydown", (e) => {
      const moves = {
        ArrowLeft: () => { state.yaw -= 0.15; },
        ArrowRight: () => { state.yaw += 0.15; },
        ArrowUp: () => { state.tilt = clamp(state.tilt - 0.06, 0.12, 1); },
        ArrowDown: () => { state.tilt = clamp(state.tilt + 0.06, 0.12, 1); },
      };
      if (moves[e.key]) { e.preventDefault(); moves[e.key](); requestDraw(); }
    });

    // Resizing a canvas clears it, so redraw in the same tick to avoid a blank frame.
    new ResizeObserver(() => { layout(); draw(); }).observe(canvas);
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) { lastT = 0; requestDraw(); }
    }).observe(canvas);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { lastT = 0; requestDraw(); } });
    reduceMotion.addEventListener?.("change", requestDraw);
    themeListeners.push(requestDraw);

    layout();
    requestDraw();
  }

  /* ------------------------------------------------------------------
   * Project figures (static SVG, redrawn when the theme changes)
   * Elements with .draw trace themselves in; .pop scales in. --d staggers.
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
  const FONT = `"Switzer", system-ui, sans-serif`;
  const delay = (ms) => `--d: ${Math.round(ms)}ms`;

  const figures = {
    // Four agents light up in pipeline order, arrows drawing between them.
    aria(svg) {
      gridlines(svg, 40);
      const names = ["Scout", "Profiler", "Engage", "Onboard"];
      const xs = [44, 121, 199, 276], y = 82, step = 260;
      for (let i = 0; i < 3; i++) {
        const x1 = xs[i] + 20, x2 = xs[i + 1] - 22;
        el("path", {
          d: `M${x1} ${y} L${x2} ${y} M${x2 - 6} ${y - 5} L${x2} ${y} L${x2 - 6} ${y + 5}`,
          fill: "none", stroke: C.ink, "stroke-width": 1.5,
          pathLength: 1, class: "draw", style: delay(i * step + 160),
        }, svg);
      }
      xs.forEach((x, i) => {
        el("circle", {
          cx: x, cy: y, r: 17,
          fill: i === 3 ? C.orange : C.blue,
          stroke: C.grid, "stroke-width": 3,
          class: "pop", style: delay(i * step),
        }, svg);
        const t = el("text", {
          x, y: y + 40, "text-anchor": "middle",
          "font-family": FONT, "font-size": 13, "font-weight": 600, fill: C.ink,
          class: "pop", style: delay(i * step + 80),
        }, svg);
        t.textContent = names[i];
      });
      const cap = el("text", {
        x: 160, y: 158, "text-anchor": "middle",
        "font-family": FONT, "font-size": 11.5, fill: C.ink2,
        class: "pop", style: delay(4 * step),
      }, svg);
      cap.textContent = "life event to open account";
    },

    // Observations arrive left to right, then the transit model traces through them.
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
        el("circle", {
          cx: x.toFixed(1), cy: (yAt(x) + gauss(r) * 6).toFixed(1), r: 1.8,
          class: "pop", style: delay((x / 320) * 700),
        }, dots);
      }
      let d = "";
      for (let x = 8; x <= 312; x += 2) d += (x === 8 ? "M" : "L") + x + " " + yAt(x).toFixed(1);
      el("path", {
        d, fill: "none", stroke: C.orange, "stroke-width": 2.25, "stroke-linejoin": "round",
        pathLength: 1, class: "draw", style: delay(650),
      }, svg);
    },

    // Orbits trace outward from the Sun; planets orbit while the project is hovered.
    solar(svg) {
      gridlines(svg, 40, 0.55);
      const cx = 160, cy = 90;
      const orbits = [
        { r: 22, a: 40, s: 3.2, dur: 6 },
        { r: 36, a: 200, s: 4, dur: 10 },
        { r: 52, a: 310, s: 4.6, dur: 15 },
        { r: 70, a: 130, s: 3.8, dur: 24 },
        { r: 112, a: 248, s: 7.5, dur: 48 },
        { r: 150, a: 18, s: 6.2, dur: 80 },
      ];
      orbits.forEach((o, i) => el("circle", {
        cx, cy, r: o.r, fill: "none", stroke: C.ink, "stroke-opacity": 0.22, "stroke-width": 1,
        pathLength: 1, class: "draw", style: delay(120 + i * 110),
      }, svg));
      el("circle", { cx, cy, r: 11, fill: C.orange, class: "pop", style: delay(0) }, svg);
      orbits.forEach((o, i) => {
        const rad = (o.a * Math.PI) / 180;
        const g = el("g", { class: "orbiter", style: `--dur: ${o.dur}s` }, svg);
        el("circle", {
          cx: (cx + o.r * Math.cos(rad)).toFixed(1),
          cy: (cy + o.r * Math.sin(rad)).toFixed(1),
          r: o.s, fill: C.blue, stroke: C.paper, "stroke-width": 1.5,
          class: "pop", style: delay(500 + i * 110),
        }, g);
      });
    },
  };

  function renderFigures() {
    document.querySelectorAll("svg[data-fig]").forEach((svg) => {
      const fn = figures[svg.dataset.fig];
      if (!fn) return;
      svg.replaceChildren();
      fn(svg);
    });
  }
  renderFigures();
  themeListeners.push(renderFigures);

  /* ------------------------------------------------------------------
   * Scroll animations
   * ------------------------------------------------------------------ */
  const canAnimate = !reduceMotion.matches && "IntersectionObserver" in window;
  // The hover magnifier needs a mouse; touch screens and reduced motion skip it.
  const canMagnify = !reduceMotion.matches && window.matchMedia("(hover: hover) and (pointer: fine)").matches;

  // Split a heading into letter spans (kept inside non-breaking word spans).
  function splitLetters(h) {
    const text = h.textContent.trim().replace(/\s+/g, " ");
    h.setAttribute("aria-label", text);
    const wrap = document.createElement("span");
    wrap.setAttribute("aria-hidden", "true");
    let i = 0;
    text.split(" ").forEach((word, w) => {
      if (w > 0) wrap.append(" ");
      const ws = document.createElement("span");
      ws.className = "split-word";
      for (const ch of word) {
        const s = document.createElement("span");
        s.className = "split-ch";
        s.style.setProperty("--i", i++);
        s.textContent = ch;
        ws.appendChild(s);
      }
      wrap.appendChild(ws);
    });
    h.replaceChildren(wrap);
    return i;
  }

  // Each stat value lives in its own span, so it can count up and be magnified.
  document.querySelectorAll(".stats dd").forEach((dd) => {
    const num = document.createElement("span");
    num.className = "num mag-u";
    num.textContent = dd.textContent;
    dd.replaceChildren(num);
  });

  // Count a stat up from zero, keeping its units and decimal places.
  function countUp(dd) {
    const out = dd.querySelector(".num") || dd;
    const final = dd.dataset.final;
    const parts = final.split(/(\d+(?:\.\d+)?)/);
    const t0 = performance.now(), dur = 1200;
    function step(now) {
      // rAF timestamps can precede t0 slightly; clamp so the count never dips below zero.
      const t = clamp((now - t0) / dur, 0, 1);
      const e = 1 - Math.pow(1 - t, 3);
      out.textContent = parts.map((p, i) => {
        if (i % 2 === 0) return p;
        const decimals = (p.split(".")[1] || "").length;
        return (parseFloat(p) * e).toFixed(decimals);
      }).join("");
      if (t < 1) requestAnimationFrame(step);
      else out.textContent = final;
    }
    requestAnimationFrame(step);
  }

  if (!canAnimate) {
    // Show the finished state of everything that would otherwise animate in.
    document.querySelectorAll(".fig, .stats").forEach((n) => n.classList.add("is-in"));
    if (canMagnify) {
      document.querySelectorAll("main h2").forEach((h) => { splitLetters(h); h.classList.add("settled"); });
    }
  } else {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const n = entry.target;
        n.classList.add("is-in");
        if (n.classList.contains("stats")) n.querySelectorAll("dd[data-final]").forEach(countUp);
        if (n.classList.contains("anim-ready")) {
          // Once the letters have landed, hand their transforms to the magnifier.
          const count = n.querySelectorAll(".split-ch").length;
          setTimeout(() => n.classList.add("settled"), count * 38 + 900);
        }
        io.unobserve(n);
      });
    }, { rootMargin: "0px 0px -10% 0px", threshold: 0.12 });

    // 1. Section headings: split into letters that rise out of a blur.
    document.querySelectorAll("main h2").forEach((h) => {
      splitLetters(h);
      h.classList.add("anim-ready");
      io.observe(h);
    });

    // 2. Content blocks rise in, staggered among siblings.
    const blocks = [
      "main section > p", ".section-intro", ".timeline > .entry", ".paper",
      ".project", ".more", ".skills > div", ".sub", ".plain > li",
      ".email", ".contact-links > li",
    ].join(",");
    const groups = new Map();
    document.querySelectorAll(blocks).forEach((n) => {
      const parent = n.parentElement;
      const idx = groups.get(parent) || 0;
      groups.set(parent, idx + 1);
      n.setAttribute("data-reveal", "");
      n.style.setProperty("--d", `${Math.min(idx, 6) * 90}ms`);
      io.observe(n);
    });

    // 3. Stats count up; their dividing rules draw down.
    document.querySelectorAll(".stats").forEach((dl) => {
      [...dl.children].forEach((div, i) => div.style.setProperty("--i", i));
      dl.querySelectorAll("dd").forEach((dd) => {
        const final = dd.textContent;
        if (!/\d/.test(final)) return;
        dd.dataset.final = final;
        dd.querySelector(".num").textContent =
          final.replace(/\d+(?:\.\d+)?/g, (m) => (0).toFixed((m.split(".")[1] || "").length));
      });
      io.observe(dl);
    });

    // 4. Project figures draw themselves.
    document.querySelectorAll(".fig").forEach((f) => io.observe(f));
  }

  /* ------------------------------------------------------------------
   * Hover magnifier
   * Text under the pointer swells like a dock: the nearest word (or letter,
   * in headings) grows most, its neighbours a little, and words on the same
   * line slide apart so nothing overlaps. CSS transitions smooth every step.
   * ------------------------------------------------------------------ */
  if (canMagnify) {
    // Wrap each word of a text block in a span, leaving links and spacing intact.
    function splitWords(root) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.nodeValue.trim() && !n.parentElement.closest(".mag-u, svg"))
          ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
      });
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      nodes.forEach((node) => {
        const frag = document.createDocumentFragment();
        node.nodeValue.split(/(\s+)/).forEach((tok) => {
          if (!tok) return;
          if (/^\s+$/.test(tok)) { frag.append(tok); return; }
          const span = document.createElement("span");
          span.className = "mag-u";
          span.textContent = tok;
          frag.append(span);
        });
        node.replaceWith(frag);
      });
    }

    // Your name, letter by letter.
    const name = document.querySelector(".hero h1");
    if (name) { splitLetters(name); name.classList.add("settled"); }

    const containers = [];
    // opts.sx / opts.sy override the reach in px; opts.noShift grows units in place
    // (used where each line holds one item); opts.onScale mirrors the scale elsewhere.
    const add = (el, unitSel, max, spread, opts = {}) => {
      el.dataset.mag = "";
      containers.push({ el, unitSel, max, spread, opts });
    };

    if (name) add(name, ".split-ch", 1.28, 0.75);

    // Sidebar links: a vertical dock. Each link grows from its left edge and its dash stretches with it.
    const navList = document.querySelector(".side ul");
    if (navList) {
      navList.querySelectorAll("a").forEach(splitWords);
      add(navList, ".mag-u", 1.38, 1, {
        sx: 2000,            // horizontal position within the menu doesn't matter
        sy: 30,              // reach about one link above and below
        noShift: true,
        onScale: (u, sc) => u.el.closest("a").style.setProperty("--m", sc.toFixed(4)),
      });
    }
    document.querySelectorAll("main h2").forEach((h) => add(h, ".split-ch", 1.3, 0.8));
    document.querySelectorAll(".stats").forEach((dl) => {
      dl.querySelectorAll("dt").forEach(splitWords);
      add(dl, ".mag-u", 1.25, 3.2);
    });
    document.querySelectorAll(
      ".lede, main p:not(.links), .paper li, .plain li, main h3, .skills dt, .skills dd"
    ).forEach((el) => {
      if (el.closest(".stats")) return;
      splitWords(el);
      add(el, ".mag-u", 1.25, 3.2);
    });

    const byEl = new Map(containers.map((c) => [c.el, c]));
    const layouts = new WeakMap();

    // Measure each unit's untransformed box (offset* ignores transforms) relative to its container.
    function measure(c) {
      const cr = c.el.getBoundingClientRect();
      const units = [...c.el.querySelectorAll(c.unitSel)].map((el) => {
        const p = el.offsetParent || document.body;
        const pr = p.getBoundingClientRect();
        const w = el.offsetWidth, h = el.offsetHeight;
        return {
          el, w, h,
          x: pr.left + p.clientLeft + el.offsetLeft - cr.left + w / 2,
          y: pr.top + p.clientTop + el.offsetTop - cr.top + h / 2,
          s: 1, t: 0,
        };
      });
      // Group into visual lines.
      const lines = [];
      units.slice().sort((a, b) => a.y - b.y || a.x - b.x).forEach((u) => {
        const line = lines[lines.length - 1];
        if (line && Math.abs(line.y - u.y) < u.h * 0.5) line.units.push(u);
        else lines.push({ y: u.y, units: [u], active: false });
      });
      lines.forEach((l) => l.units.sort((a, b) => a.x - b.x));
      const fs = parseFloat(getComputedStyle(c.el).fontSize) || 16;
      // Vertical reach follows the measured line height, so a hovered line
      // barely disturbs the lines above and below it.
      const lineH = units.length ? units.reduce((a, u) => a + u.h, 0) / units.length : fs;
      const layout = {
        lines,
        sx: c.opts.sx ?? fs * c.spread,
        sy: c.opts.sy ?? lineH * (c.unitSel === ".split-ch" ? 0.42 : 0.5),
      };
      layouts.set(c.el, layout);
      return layout;
    }
    const layoutOf = (c) => layouts.get(c.el) || measure(c);

    function clearUnit(c, u) {
      u.el.style.transform = "";
      u.s = 1; u.t = 0;
      if (c.opts.onScale) c.opts.onScale(u, 1);
    }

    function reset(c) {
      const layout = layouts.get(c.el);
      if (!layout) return;
      layout.lines.forEach((line) => {
        if (!line.active) return;
        line.units.forEach((u) => clearUnit(c, u));
        line.active = false;
      });
    }

    function magnify(c, clientX, clientY) {
      // Headings wait until their entrance animation has finished.
      if (c.el.classList.contains("anim-ready") && !c.el.classList.contains("settled")) return;
      const layout = layoutOf(c);
      const cr = c.el.getBoundingClientRect();
      const cx = clientX - cr.left, cy = clientY - cr.top;
      const { sx, sy } = layout;

      layout.lines.forEach((line) => {
        const dy = line.y - cy;
        if (Math.abs(dy) > sy * 3) {
          if (line.active) {
            line.units.forEach((u) => clearUnit(c, u));
            line.active = false;
          }
          return;
        }
        // Gaussian falloff in both directions.
        const gy = Math.exp(-(dy * dy) / (2 * sy * sy));
        line.units.forEach((u) => {
          const dx = u.x - cx;
          const g = gy * Math.exp(-(dx * dx) / (2 * sx * sx));
          u.s = 1 + (c.max - 1) * g;
          u.extra = u.w * (u.s - 1);
        });
        // Slide words apart by the room their neighbours gained, pinned at the
        // pointer: text under the cursor stays put, the rest spreads outward.
        let anchor = 0;
        line.units.forEach((u) => {
          anchor += u.extra * clamp((cx - (u.x - u.w / 2)) / u.w, 0, 1);
        });
        let before = 0;
        line.units.forEach((u) => {
          u.t = c.opts.noShift ? 0 : before + u.extra / 2 - anchor;
          before += u.extra;
          if (c.opts.onScale) c.opts.onScale(u, u.s);
          // Keep the shift even when the scale is ~1, or neighbours would collide.
          u.el.style.transform = (u.s > 1.0005 || Math.abs(u.t) > 0.1)
            ? `translate3d(${u.t.toFixed(2)}px, 0, 0) scale(${u.s.toFixed(4)})`
            : "";
        });
        line.active = true;
      });
    }

    let current = null, pending = null, frame = 0;
    document.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      pending = e;
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        const ev = pending;
        const host = ev.target instanceof Element ? ev.target.closest("[data-mag]") : null;
        const c = host ? byEl.get(host) : null;
        if (current && current !== c) reset(current);
        current = c;
        if (c) magnify(c, ev.clientX, ev.clientY);
      });
    }, { passive: true });
    document.addEventListener("pointerleave", () => { if (current) { reset(current); current = null; } });
    window.addEventListener("blur", () => { if (current) { reset(current); current = null; } });

    // Layout changes invalidate the measurements.
    const invalidate = () => {
      containers.forEach((c) => { reset(c); layouts.delete(c.el); });
    };
    let resizeTimer = 0;
    window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(invalidate, 150); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(invalidate);
    // Count-ups change stat widths; re-measure stats after they settle.
    document.querySelectorAll(".stats").forEach((dl) => {
      new MutationObserver(() => {
        const c = byEl.get(dl);
        if (c) reset(c);
        layouts.delete(dl);
      }).observe(dl, { subtree: true, characterData: true, childList: true });
    });
  }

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
