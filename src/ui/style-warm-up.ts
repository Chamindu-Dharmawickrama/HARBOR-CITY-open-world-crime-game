import { speedometerMarkup } from './hud/speedometer';

/**
 * Paint warm-up for the HUD. Chrome compiles a GPU raster pipeline the first time it draws a new
 * kind of page content (a gradient under a mask, a blurred text or box shadow, a drop-shadow
 * filter): measured on the Radeon 780M, 50–160 ms in the GPU process, so the game's frame misses
 * its slot (the first kill marker in a fight stalled 89 ms). Content behind an opaque layer is
 * still rasterised, so one sample of every such HUD style is shown behind the loading screen for
 * a few frames, and those pipelines compile while the game loads. Chrome also keeps them in its
 * disk cache for later sessions.
 */
const SAMPLES: readonly string[] = [
  // Hit markers: gradients under a radial mask; the headshot one adds a drop-shadow filter.
  '<div class="hc-hitmarker"></div>',
  '<div class="hc-hitmarker hc-hitmarker-kill"></div>',
  '<div class="hc-hitmarker hc-hitmarker-head"></div>',
  '<div class="hc-hitmarker hc-hitmarker-kill hc-hitmarker-head"></div>',
  // Sniper scope (linear and radial gradients), lock-on reticle, crosshair with shadows.
  '<div class="hc-scope"></div>',
  '<div class="hc-lock"></div>',
  '<div class="hc-crosshair"><div class="hc-crosshair-tick"></div><div class="hc-crosshair-dot"></div></div>',
  // Heat badges, the weapon panel and toasts (text shadows).
  '<div class="hc-heat"><div class="hc-heat-badges">★★★</div></div>',
  '<div class="hc-weapon">RIFLE 30 / 90</div>',
  '<div class="hc-toast">+$100</div>',
  // Analog speedometer: radial-gradient face with a blurred shadow, SVG dial, lit lamps.
  `<div class="hc-speedo">${speedometerMarkup(240, 6500).replace(/class="hc-lamp /g, 'class="hc-lamp hc-lamp-on ')}</div>`,
  // Mission waypoint and banners.
  '<div class="hc-waypoint"><div class="hc-waypoint-diamond"></div><div class="hc-waypoint-label">120 m</div></div>',
  '<div class="hc-banner"><h2>MISSION</h2><p>Objective</p></div>',
  '<div class="hc-banner" data-tone="passed"><h2>PASSED</h2></div>',
  '<div class="hc-banner" data-tone="failed"><h2>FAILED</h2></div>',
  // FLATLINED / CUFFED cards (radial gradients, large glowing text).
  '<div class="hc-status"><h2>FLATLINED</h2></div>',
  '<div class="hc-status" data-tone="arrest"><h2>CUFFED</h2></div>',
  // Dazed by a crash.
  '<div class="hc-dazed hc-dazed-on"></div>',
  // Cutscenes: the view out of a car trunk (elliptic gradient) and the choice cards.
  '<div class="hc-cut-mask" data-mask="trunk"></div>',
  '<div class="hc-choice"><div class="hc-choice-question">Question?</div><div class="hc-choice-cards"><div class="hc-choice-card"><kbd>1</kbd><div class="hc-choice-text"><strong>One</strong><span>Detail</span></div></div></div></div>',
];

/**
 * Adds the samples to `root` (they must sit under the loading screen) and returns their removal.
 * Keep them for a few rendered frames so the compositor rasterises them.
 */
export function addStyleSamples(root: HTMLElement): () => void {
  const box = document.createElement('div');
  box.className = 'hc-style-samples';
  box.setAttribute('aria-hidden', 'true');
  box.innerHTML = SAMPLES.join('');
  for (const el of box.querySelectorAll<HTMLElement>(':scope > *')) el.style.opacity = '1';
  root.append(box);
  return () => box.remove();
}
