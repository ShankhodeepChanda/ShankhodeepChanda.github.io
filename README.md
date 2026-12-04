# Shankhodeep Chanda, portfolio

A static, single-page portfolio. There's no build step and no dependencies: plain HTML, CSS and JavaScript.

```
index.html      page content (edit text here)
styles.css      design tokens and layout
main.js         solar-system simulation, light/dark toggle, project figures, scroll animations, sidebar highlighting
assets/         favicon and résumé PDF
```

## Preview locally

Open `index.html` in a browser, or serve the folder:

```
python -m http.server 8000
```

Then visit http://localhost:8000.

## Deploy

Any static host works. Pick one:

- **GitHub Pages:** push this folder to a repo named `ShankhodeepChanda.github.io`, then turn on Pages under Settings → Pages (branch `main`, root folder). The site goes live at https://shankhodeepchanda.github.io.
- **Netlify:** drag the folder onto https://app.netlify.com/drop.
- **Vercel:** `npx vercel` from this folder and accept the defaults.

## Updating content

- **Projects** show the repos pinned on the GitHub profile. To change them, edit the `<article class="project">` blocks in `index.html`. Each one's figure is drawn in `main.js` under `figures` (`aria`, `exo`, `solar`). Add a new key there and set `data-fig` on the SVG.
- **Résumé:** replace `assets/Shankhodeep_Chanda_Resume.pdf` and keep the same file name.
- **Colours** are the CSS variables at the top of `styles.css`: seaborn's `darkgrid` background with matplotlib's tab:blue and tab:orange. The dark theme overrides them under `:root[data-theme="dark"]`.
- **Theme:** the first visit follows the visitor's system setting. Choosing light or dark with the toggle in the top-right corner is remembered in `localStorage`.
- **Fonts** come from Fontshare (free for personal and commercial use): Zodiak for the name, section headings, stat numbers and the email link; Switzer for everything else.
- **Animations** live at the end of `styles.css` and in the "Scroll animations" block of `main.js`. They're switched off for visitors who set their system to reduce motion, and content stays visible without JavaScript.
- **Background:** a star field: a printed star atlas on warm paper in light mode (sepia stars, sparkles on the brightest, dashed constellation lines, faint paper grain from `--grain` in `styles.css`), a night sky in dark mode. Stars sit at three depths with scroll parallax, twinkle, join into constellations near the mouse, and a shooting star crosses every 7–15 s. It's the "Background: star field" block in `main.js`: star density is the `5200` divisor in `bgLayout`, and brightness is `alphaMax` in `bgDraw`.
- **Hover magnifier:** with a mouse, words swell as the pointer passes over them (headings and the name letter by letter), and words on the same line slide apart so nothing overlaps. It's the "Hover magnifier" block in `main.js`: `max` sets the peak scale and `spread` sets how far the swell reaches. It's off on touch screens and for reduced motion.
- **Solar-system simulation:** the planet data and colours are in the `PLANETS` array in `main.js`. Orbits are circular, with real periods, starting from each planet's mean position today. Distances are compressed (a^0.42) so all eight planets fit.
