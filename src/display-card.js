import { createGlassPulse } from './glass-pulse.js';
import { createRoundLens } from './round-lens.js';
import { glassRadius, observeGlassSettings, resolveGlassBackdrop } from './glass-settings.js';
import { glassLightAt, releaseGlassPull, setGlassPull } from './glass-interaction.js';
import { clearGlassShadow } from './glass-shadow.js';

export function mountGlassSurface(card, { backdrop = resolveGlassBackdrop(card), backdropBounds, scrollSource, formation, lightGroup, interactive = false, touchFeedback, draggable = false, renderCanvas, onFrame, tapRipple = true, maxDpr = 2, opticalTarget } = {}) {
  const localFeedback = touchFeedback ?? interactive;
  const canvas = renderCanvas ?? document.createElement('canvas');
  canvas.removeAttribute('style');
  canvas.className = 'cg-display-card-lens';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.hidden = true;
  const lens = backdrop && createRoundLens(canvas, backdrop, { backdropBounds, owner: card, projectedSurface: Boolean(formation || draggable || localFeedback), maxDpr });
  if (lens) card.prepend(canvas);

  const lifetime = new AbortController();
  const listener = { signal: lifetime.signal };
  const contrast = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const pulse = localFeedback && tapRipple && lens ? createGlassPulse(motion) : null;
  const acceptsContact = target => !opticalTarget || Boolean(target.closest?.(opticalTarget));
  const resize = new ResizeObserver(schedule);
  const theme = new MutationObserver(schedule);
  const themeRoot = card.closest('[data-theme]') || document.documentElement;
  let frame = 0;
  let pointer;
  let focus;
  let start;
  let dragged = false;
  let skipClick = false;
  let externalContact = false;
  let hovering = false;
  const direct = localFeedback && !formation;
  let exposure = 0;
  let exposureTime = 0;
  let groupLight;
  const leaveGroup = lightGroup?.subscribe(card, light => {
    groupLight = light;
    schedule();
  });

  function render(time) {
    frame = 0;
    if (!card.getClientRects().length || contrast.matches) {
      canvas.hidden = true;
      card.removeAttribute('data-glass-renderer');
      clearGlassShadow(card);
      if (exposure) lightGroup?.publish(card, null, 0);
      exposure = 0;
      return;
    }
    if (!lens) return;
    canvas.hidden = false;
    const style = getComputedStyle(card);
    const corner = glassRadius(card, parseFloat(style.borderTopLeftRadius));
    const progress = formation?.();
    let rounded = corner;
    if (progress !== undefined && progress < .58 && card.hasAttribute('data-glass-round-origin')) {
      const box = card.getBoundingClientRect();
      const roundness = 1 - progress / .58;
      rounded += (Math.min(box.width, box.height) / 2 - rounded) * roundness;
    }
    const radius = Math.max(0, rounded - parseFloat(style.borderTopWidth));
    const target = localFeedback && (pointer !== undefined || externalContact) ? (hovering && pointer === undefined ? .28 : .66) : 0;
    let localLight;
    if (exposure || target) {
      exposure += (target - exposure) * -Math.expm1(-Math.min(40, time - exposureTime) / (target > exposure ? 45 : 165));
      if (Math.abs(exposure - target) < .008) exposure = target;
      exposureTime = time;
      lightGroup?.publish(card, focus, exposure);
      const box = card.getBoundingClientRect();
      localLight = { point: { x: (focus.x - box.left) / box.width, y: (focus.y - box.top) / box.height }, strength: exposure };
      if (exposure !== target) schedule();
    }
    const light = localLight ?? (touchFeedback === false ? undefined : glassLightAt(card, groupLight));
    const optical = pulse?.sample(card.getBoundingClientRect(), time);
    if (optical) schedule();
    const rendered = lens.draw(themeRoot.dataset.theme === 'dark', radius, undefined, {
      glow: exposure, formation: progress, optical, focus: light?.point, focusStrength: light?.strength,
      trail: light?.trail, trailStrength: light?.trailStrength,
    });
    canvas.hidden = !rendered;
    card.toggleAttribute('data-glass-renderer', rendered);
    if (rendered) onFrame?.(canvas);
    if (!canvas.hidden && (backdrop.getAnimations().some(animation => animation.playState === 'running') ||
        ((formation || draggable || localFeedback) && card.getAnimations().some(animation => animation.playState === 'running')))) schedule();
  }

  function schedule() {
    if (!frame && !lifetime.signal.aborted) frame = requestAnimationFrame(render);
  }

  if (draggable) card.setAttribute('data-glass-pull', '');
  if (localFeedback && !formation) card.setAttribute('data-glass-contact', '');
  if (draggable || localFeedback) {
    function aim(event) {
      focus = { x: event.clientX, y: event.clientY };
      const dx = focus.x - start.x;
      const dy = focus.y - start.y;
      if (draggable && Math.hypot(dx, dy) > 6) dragged = true;
      if (!motion.matches && (dragged || (draggable && direct))) {
        setGlassPull(card, dragged ? dx : 0, dragged ? dy : 0, localFeedback ? 1.045 : 1);
      }
      schedule();
    }
    card.addEventListener('pointerdown', event => {
      if (pointer !== undefined || !event.isPrimary || event.button !== 0 || !acceptsContact(event.target)) return;
      pointer = event.pointerId;
      hovering = externalContact = false;
      dragged = skipClick = false;
      start = { x: event.clientX, y: event.clientY };
      exposureTime = performance.now();
      aim(event);
    }, listener);
    window.addEventListener('pointermove', event => {
      if (pointer === event.pointerId) aim(event);
    }, listener);
    const rest = event => {
      if (event.type !== 'blur' && pointer !== event.pointerId) return;
      pointer = undefined;
      skipClick = dragged && event.type === 'pointerup';
      start = undefined;
      releaseGlassPull(card);
      schedule();
    };
    for (const event of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(event, rest, listener);
    card.addEventListener('click', event => {
      if (!skipClick || !event.detail) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      skipClick = false;
    }, { ...listener, capture: true });
  }
  if (localFeedback) {
    card.addEventListener('pointermove', event => {
      if (pointer !== undefined || event.pointerType !== 'mouse' || !direct) return;
      const point = acceptsContact(event.target) ? { x: event.clientX, y: event.clientY, hover: true } : null;
      card.dispatchEvent(new CustomEvent('cg-glass-contact', { detail: point }));
    }, { ...listener, passive: true });
    card.addEventListener('pointerleave', () => {
      if (pointer === undefined && direct) card.dispatchEvent(new CustomEvent('cg-glass-contact', { detail: null }));
    }, listener);
    if (pulse) card.addEventListener('click', event => {
      if (!acceptsContact(event.target) || event.target.matches?.('input[type="range"]')) return;
      const box = event.target.getBoundingClientRect?.() ?? card.getBoundingClientRect();
      pulse.start(event.detail ? event.clientX : box.left + box.width / 2,
                  event.detail ? event.clientY : box.top + box.height / 2);
      schedule();
    }, { ...listener, capture: true });
  }
  if (localFeedback) card.addEventListener('cg-glass-contact', event => {
    const point = event.detail;
    if (point) {
      if (!externalContact) exposureTime = performance.now();
      focus = point;
    }
    externalContact = Boolean(point);
    hovering = Boolean(point?.hover);
    schedule();
  }, listener);

  resize.observe(card);
  if (backdrop) resize.observe(backdrop);
  observeGlassSettings(theme, themeRoot);
  if (backdrop) theme.observe(backdrop, { attributes: true, attributeFilter: ['class', 'style'] });
  theme.observe(card, { attributes: true, attributeFilter: ['hidden'] });
  card.addEventListener('cg-glass-change', schedule, listener);
  card.addEventListener('cg-glass-motion', schedule, listener);
  for (const event of ['load', 'animationstart', 'animationend', 'animationcancel', 'transitionrun', 'transitionend', 'transitioncancel']) {
    backdrop?.addEventListener(event, schedule, listener);
  }
  canvas.addEventListener('webglcontextlost', schedule, listener);
  window.addEventListener('scroll', schedule, { ...listener, capture: true, passive: true });
  scrollSource?.addEventListener('scroll', schedule, { ...listener, passive: true });
  window.addEventListener('resize', schedule, listener);
  window.visualViewport?.addEventListener('resize', schedule, listener);
  contrast.addEventListener('change', schedule, listener);
  schedule();

  return () => {
    lifetime.abort();
    leaveGroup?.();
    cancelAnimationFrame(frame);
    resize.disconnect();
    theme.disconnect();
    lens?.destroy({ loseContext: !renderCanvas });
    releaseGlassPull(card);
    card.removeAttribute('data-glass-pull');
    card.removeAttribute('data-glass-contact');
    card.removeAttribute('data-glass-renderer');
    clearGlassShadow(card);
    canvas.remove();
  };
}

export const mountDisplayCard = mountGlassSurface;
