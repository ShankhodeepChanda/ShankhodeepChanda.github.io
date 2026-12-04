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
   * Hero: interactive solar-system model
   * Circular orbits, real periods, starting from today's mean longitudes.
   * ------------------------------------------------------------------ */
  const PLANETS = [
    { name: "Mercury", a: 0.387, P: 87.969, R: 2440, L0: 252.25, color: "#7F7F7F",
      fact: "A year here lasts just 88 Earth days." },
    { name: "Venus", a: 0.723, P: 224.701, R: 6052, L0: 181.98, color: "#E377C2",
      fact: "The hottest planet, about 465 °C at the surface, under a thick carbon-dioxide atmosphere." },
    { name: "Earth", a: 1.0, P: 365.256, R: 6371, L0: 100.46, color: "#1F77B4",
      fact: "The yardstick for the rest: one astronomical unit, one year." },
    { name: "Mars", a: 1.524, P: 686.98, R: 3390, L0: 355.45, color: "#D62728",
      fact: "Home to Olympus Mons, the tallest volcano in the solar system." },
    { name: "Jupiter", a: 5.203, P: 4332.59, R: 69911, L0: 34.40, color: "#8C564B",
      fact: "More than twice as massive as all the other planets combined." },
    { name: "Saturn", a: 9.537, P: 10759.22, R: 58232, L0: 49.94, color: "#BCBD22", ring: true,
      fact: "Its rings are made mostly of chunks of water ice." },
    { name: "Uranus", a: 19.19, P: 30688.5, R: 25362, L0: 313.23, color: "#17BECF",
      fact: "It spins on its side, tilted about 98° to its orbit." },
    { name: "Neptune", a: 30.07, P: 60195, R: 24622, L0: 304.88, color: "#9467BD",
      fact: "Its winds reach about 2,000 km/h, the fastest measured on any planet." },
  ];
  const SPEEDS = [1, 3, 7, 15, 30, 60, 120, 240, 480]; // simulated days per real second
  const J2000 = Date.UTC(2000, 0, 1, 12);
  const DAY = 86400000;
  const daysSinceJ2000 = () => (Date.now() - J2000) / DAY;

  const canvas = document.getElementById("orrery");
  if (canvas) {
    const ctx = canvas.getContext("2d");
    const fig = canvas.closest(".orrery");
    const card = fig.querySelector(".orr-card");
    const legend = fig.querySelector(".orr-legend");
    const playBtn = fig.querySelector(".orr-play");
    const todayBtn = fig.querySelector(".orr-today");
    const speedInput = fig.querySelector(".orr-speed input");
    const rateOut = fig.querySelector(".orr-rate");
    const dateOut = fig.querySelector(".orr-date");

    const state = {
      days: daysSinceJ2000(),
      speed: 4,
      playing: !reduceMotion.matches,
      yaw: 0,
      tilt: 0.42,          // vertical squash of the orbital plane: 1 = seen from straight above
      selected: 2,
      hover: -1,
    };

    let W = 0, H = 0, dpr = 1, visible = true;
    let raf = 0, lastT = 0;
    let drawn = [];        // screen positions from the last frame, for hit-testing
    let stars = [];

    const starRng = rng(7);
    stars = Array.from({ length: 170 }, () => ({
      x: starRng(), y: starRng(), r: starRng() < 0.85 ? 0.7 : 1.3, a: 0.25 + starRng() * 0.75,
    }));

    // Legend buttons
    const keys = PLANETS.map((p, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "orr-key";
      b.setAttribute("aria-pressed", "false");
      const sw = document.createElement("span");
      sw.className = "sw";
      sw.style.background = p.color;
      b.append(sw, p.name);
      b.addEventListener("click", () => select(i));
      legend.appendChild(b);
      return b;
    });

    const fmt = new Intl.NumberFormat("en-US");
    const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

    function select(i) {
      state.selected = i;
      const p = PLANETS[i];
      keys.forEach((k, j) => k.setAttribute("aria-pressed", String(j === i)));
      card.querySelector(".orr-name").textContent = p.name;
      card.style.setProperty("--swatch", p.color);
      card.querySelector('[data-k="dist"]').textContent = `${p.a.toFixed(2)} AU`;
      card.querySelector('[data-k="period"]').textContent =
        p.P < 1000 ? `${Math.round(p.P)} days` : `${(p.P / 365.256).toFixed(1)} years`;
      card.querySelector('[data-k="radius"]').textContent = `${fmt.format(p.R)} km`;
      card.querySelector(".orr-fact").textContent = p.fact;
      requestDraw();
    }

    function setSpeed(idx) {
      state.speed = idx;
      const n = SPEEDS[idx];
      rateOut.textContent = `${n} ${n === 1 ? "day" : "days"} per second`;
    }

    function setPlaying(on) {
      state.playing = on;
      playBtn.textContent = on ? "Pause" : "Play";
      lastT = 0;
      requestDraw();
    }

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
    let tiltChosen = false;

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

      // Stars
      ctx.fillStyle = C.ink;
      const starAlpha = C.dark ? 0.75 : 0.22;
      for (const s of stars) {
        ctx.globalAlpha = s.a * starAlpha;
        ctx.beginPath();
        ctx.arc(s.x * W, s.y * H, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Orbits
      PLANETS.forEach((p, i) => {
        const r = orbitR(p, g);
        const sel = i === state.selected;
        ctx.beginPath();
        ctx.ellipse(g.cx, g.cy, r, r * g.k, 0, 0, Math.PI * 2);
        ctx.strokeStyle = sel ? p.color : C.ink;
        ctx.globalAlpha = sel ? 0.95 : (C.dark ? 0.22 : 0.2);
        ctx.lineWidth = sel ? 1.75 : 1;
        ctx.stroke();
      });
      ctx.globalAlpha = 1;

      // Planet positions
      drawn = PLANETS.map((p, i) => {
        const theta = ((p.L0 + (360 * state.days) / p.P) * Math.PI) / 180 + state.yaw;
        const r = orbitR(p, g);
        const depth = Math.sin(theta);            // > 0: far side of the Sun
        const persp = 1 - 0.12 * depth * Math.sqrt(1 - g.k * g.k);
        return {
          i, p,
          x: g.cx + r * Math.cos(theta),
          y: g.cy - r * Math.sin(theta) * g.k,
          r: planetR(p, g) * persp,
          depth,
        };
      });

      const far = drawn.filter((d) => d.depth > 0).sort((a, b) => b.depth - a.depth);
      const near = drawn.filter((d) => d.depth <= 0).sort((a, b) => b.depth - a.depth);

      far.forEach(drawPlanet);
      drawSun(g);
      near.forEach(drawPlanet);

      // Labels for the selected and hovered planets
      const labelled = new Set([state.selected, state.hover]);
      ctx.font = `600 13px "Bricolage Grotesque", system-ui, sans-serif`;
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      drawn.forEach((d) => {
        if (!labelled.has(d.i)) return;
        const tx = d.x + d.r + 7, ty = d.y - d.r - 3;
        ctx.lineWidth = 4;
        ctx.strokeStyle = C.paper;
        ctx.strokeText(d.p.name, tx, ty);
        ctx.fillStyle = C.ink;
        ctx.fillText(d.p.name, tx, ty);
      });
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

    function drawPlanet(d) {
      const { x, y, r, p } = d;
      const g = state.tilt;

      if (p.ring) {
        // Back half of the ring
        ringArc(x, y, r, g, Math.PI, Math.PI * 2);
      }
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = C.paper;
      ctx.stroke();
      if (p.ring) ringArc(x, y, r, g, 0, Math.PI);

      if (d.i === state.selected || d.i === state.hover) {
        ctx.beginPath();
        ctx.arc(x, y, r + 5, 0, Math.PI * 2);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = d.i === state.selected ? p.color : C.ink2;
        ctx.stroke();
      }
    }

    function ringArc(x, y, r, k, a0, a1) {
      ctx.beginPath();
      ctx.ellipse(x, y, r * 2.1, r * 2.1 * (0.22 + 0.55 * k), 0, a0, a1);
      ctx.lineWidth = Math.max(1.5, r * 0.32);
      ctx.strokeStyle = C.ink;
      ctx.globalAlpha = 0.45;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    function updateDate() {
      dateOut.textContent = dateFmt.format(new Date(J2000 + state.days * DAY));
    }

    function frame(now) {
      raf = 0;
      if (state.playing && visible && !document.hidden) {
        if (lastT) state.days += SPEEDS[state.speed] * Math.min(0.05, (now - lastT) / 1000);
        lastT = now;
      } else {
        lastT = 0;
      }
      draw();
      updateDate();
      if (state.playing && visible && !document.hidden) requestDraw();
    }
    function requestDraw() { if (!raf) raf = requestAnimationFrame(frame); }

    function hit(x, y) {
      let best = -1, bestD = Infinity;
      for (const d of drawn) {
        const dist = Math.hypot(d.x - x, d.y - y);
        if (dist < Math.max(d.r + 7, 13) && dist < bestD) { best = d.i; bestD = dist; }
      }
      return best;
    }

    // Pointer: drag to turn (x) and tilt (y); click a planet to select it.
    let drag = null;
    const local = (e) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    canvas.addEventListener("pointerdown", (e) => {
      const pt = local(e);
      drag = { x: pt.x, y: pt.y, yaw: state.yaw, tilt: state.tilt, moved: false, id: e.pointerId };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      const pt = local(e);
      if (drag) {
        const dx = pt.x - drag.x, dy = pt.y - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) > 4) {
          drag.moved = true;
          canvas.classList.add("is-dragging");
        }
        if (drag.moved) {
          state.yaw = drag.yaw + dx * 0.008;
          state.tilt = clamp(drag.tilt + dy * 0.004, 0.12, 1);
          requestDraw();
        }
        return;
      }
      const h = hit(pt.x, pt.y);
      if (h !== state.hover) {
        state.hover = h;
        canvas.classList.toggle("is-over-planet", h >= 0);
        requestDraw();
      }
    });
    const endDrag = (e, cancelled) => {
      if (!drag) return;
      if (!drag.moved && !cancelled) {
        const pt = local(e);
        const h = hit(pt.x, pt.y);
        if (h >= 0) select(h);
      }
      drag = null;
      canvas.classList.remove("is-dragging");
    };
    canvas.addEventListener("pointerup", (e) => endDrag(e, false));
    canvas.addEventListener("pointercancel", (e) => endDrag(e, true));
    canvas.addEventListener("pointerleave", () => {
      if (state.hover !== -1 && !drag) {
        state.hover = -1;
        canvas.classList.remove("is-over-planet");
        requestDraw();
      }
    });

    // Keyboard on the focused canvas
    canvas.addEventListener("keydown", (e) => {
      let handled = true;
      switch (e.key) {
        case "ArrowLeft": state.yaw -= 0.15; break;
        case "ArrowRight": state.yaw += 0.15; break;
        case "ArrowUp": state.tilt = clamp(state.tilt - 0.06, 0.12, 1); break;
        case "ArrowDown": state.tilt = clamp(state.tilt + 0.06, 0.12, 1); break;
        case " ": setPlaying(!state.playing); break;
        default: handled = false;
      }
      if (handled) { e.preventDefault(); requestDraw(); }
    });

    playBtn.addEventListener("click", () => setPlaying(!state.playing));
    todayBtn.addEventListener("click", () => { state.days = daysSinceJ2000(); requestDraw(); });
    speedInput.addEventListener("input", () => setSpeed(Number(speedInput.value)));

    new ResizeObserver(() => { layout(); requestDraw(); }).observe(canvas);
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) { lastT = 0; requestDraw(); }
    }).observe(canvas);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { lastT = 0; requestDraw(); } });
    reduceMotion.addEventListener?.("change", () => setPlaying(!reduceMotion.matches));
    themeListeners.push(requestDraw);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(requestDraw);

    setSpeed(state.speed);
    setPlaying(state.playing);
    select(state.selected);
    layout();
    requestDraw();
  }

  /* ------------------------------------------------------------------
   * Project figures (static SVG, redrawn when the theme changes)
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
