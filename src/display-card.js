import { createRoundLens } from './round-lens.js';

export function mountDisplayCard(card, { backdrop } = {}) {
  if (!backdrop) return () => {};
  const canvas = document.createElement('canvas');
  canvas.className = 'cg-display-card-lens';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.hidden = true;
  const lens = createRoundLens(canvas, backdrop, { navigationSurface: true });
  if (!lens) return () => {};
  card.prepend(canvas);

  const lifetime = new AbortController();
  const listener = { signal: lifetime.signal };
  const contrast = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
  const resize = new ResizeObserver(schedule);
  const theme = new MutationObserver(schedule);
  const themeRoot = card.closest('[data-theme]') || document.documentElement;
  let frame = 0;

  function render() {
    frame = 0;
    if (!card.getClientRects().length || contrast.matches) {
      canvas.hidden = true;
      card.removeAttribute('data-glass-renderer');
      return;
    }
    canvas.hidden = false;
    const style = getComputedStyle(card);
    const radius = Math.max(0, parseFloat(style.borderTopLeftRadius) - parseFloat(style.borderTopWidth));
    const rendered = lens.draw(themeRoot.dataset.theme === 'dark', radius);
    canvas.hidden = !rendered;
    card.toggleAttribute('data-glass-renderer', rendered);
    if (!canvas.hidden && backdrop.getAnimations().some(animation => animation.playState === 'running')) schedule();
  }

  function schedule() {
    if (!frame && !lifetime.signal.aborted) frame = requestAnimationFrame(render);
  }

  resize.observe(card);
  resize.observe(backdrop);
  theme.observe(themeRoot, { attributes: true, attributeFilter: ['data-theme'] });
  theme.observe(backdrop, { attributes: true, attributeFilter: ['class', 'style'] });
  for (const event of ['load', 'animationstart', 'animationend', 'animationcancel', 'transitionrun', 'transitionend', 'transitioncancel']) {
    backdrop.addEventListener(event, schedule, listener);
  }
  canvas.addEventListener('webglcontextlost', schedule, listener);
  window.addEventListener('scroll', schedule, { ...listener, capture: true, passive: true });
  window.addEventListener('resize', schedule, listener);
  window.visualViewport?.addEventListener('resize', schedule, listener);
  contrast.addEventListener('change', schedule, listener);
  schedule();

  return () => {
    lifetime.abort();
    cancelAnimationFrame(frame);
    resize.disconnect();
    theme.disconnect();
    lens.destroy();
    card.removeAttribute('data-glass-renderer');
    canvas.remove();
  };
}
