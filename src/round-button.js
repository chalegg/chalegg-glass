import { createRoundLens } from './round-lens.js';

function spring(value, target, velocity, seconds, damping, frequency) {
  const offset = value - target;
  const sine = Math.sin(seconds * frequency);
  const cosine = Math.cos(seconds * frequency);
  const decay = Math.exp(-damping * seconds);
  const phase = (velocity + damping * offset) / frequency;
  return {
    value: target + decay * (offset * cosine + phase * sine),
    velocity: decay * (velocity * cosine - (damping * phase + frequency * offset) * sine),
  };
}

export function mountRoundGlassButton(button, { backdrop, input = 'auto', radius = 0,
  draggable = radius === 0 && input !== 'mouse', railLighting = radius === 0 } = {}) {
  const face = button.querySelector('.cg-round-face');
  const lifetime = new AbortController();
  const listener = { signal: lifetime.signal };
  const finePointer = matchMedia('(any-hover: hover)');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const contrast = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.visibility = 'hidden';
  face.prepend(canvas);
  const lens = backdrop && createRoundLens(canvas, backdrop, { radius, railLighting });
  const size = new ResizeObserver(schedule);
  const theme = new MutationObserver(schedule);
  let frame = 0;
  let pointer = null;
  let hovered = false;
  let touch = input === 'touch' || (input === 'auto' && !finePointer.matches);
  let timer;
  let pressedAt;
  let origin;
  let dragTimer;
  let drag;
  let focusPoint;
  let trailPoint;
  let skipClick = false;
  let exposure = 0;
  let exposureTime = null;

  function render(time) {
    frame = 0;
    if (!button.getClientRects().length) return;
    if (drag && advanceDrag(performance.now())) schedule();
    const dark = button.closest('[data-theme]')?.dataset.theme === 'dark';
    if (lens) {
      const held = pointer !== null;
      const target = held ? .86 : hovered && !touch ? .28 : button.dataset.glassPhase === 'tap' ? .50 : 0;
      exposure += (target - exposure) * (1 - Math.exp(-(time - (exposureTime ?? time - 16)) / (target > exposure ? 45 : 165)));
      if (Math.abs(target - exposure) < .008) exposure = target;
      exposureTime = exposure === target ? null : time;
      const rendered = !contrast.matches && lens.draw(dark, radius, drag?.transform, {
        focus: focusPoint,
        trail: trailPoint,
        focusStrength: exposure,
        trailStrength: drag ? exposure * .3 : 0,
      });
      canvas.style.visibility = rendered ? 'visible' : 'hidden';
      face.toggleAttribute('data-glass-renderer', rendered);
      if (exposureTime !== null || face.getAnimations().some(animation => animation.playState === 'running') ||
          backdrop.getAnimations().some(animation => animation.playState === 'running')) schedule();
    }
  }

  function schedule() {
    if (!frame && (lens || drag) && !lifetime.signal.aborted) frame = requestAnimationFrame(render);
  }

  function clearDrag() {
    drag = null;
    delete button.dataset.glassDragging;
    face.style.removeProperty('--cg-round-drag-transform');
    if (origin?.id != null && button.hasPointerCapture(origin.id)) button.releasePointerCapture(origin.id);
  }

  function aimDrag() {
    if (!origin || motion.matches || performance.now() - pressedAt < 115) return;
    const dx = origin.x - origin.startX;
    const dy = origin.y - origin.startY;
    const distance = Math.hypot(dx, dy);
    if (!drag && distance < 4) return;
    if (!drag) {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(face).transform);
      drag = {
        x: { value: 0, velocity: 0 },
        y: { value: 0, velocity: 0 },
        scale: { value: Math.hypot(matrix.a, matrix.b), velocity: 0 },
        stretch: { value: 0, velocity: 0 },
        resistanceLength: Math.min(28, button.getBoundingClientRect().width * .28),
        time: performance.now(),
      };
      skipClick = true;
      button.setPointerCapture(origin.id);
      button.dataset.glassDragging = '';
      face.style.setProperty('--cg-round-drag-transform', `scale(${drag.scale.value})`);
    }
    // Long pulls keep moving the button, but each extra pixel moves it less.
    const travel = 2 * drag.resistanceLength * Math.log1p(distance * .0273 / drag.resistanceLength);
    drag.targetX = distance ? dx * travel / distance : 0;
    drag.targetY = distance ? dy * travel / distance : 0;
    schedule();
  }

  function advanceDrag(time) {
    const { returning, targetX, targetY, resistanceLength } = drag;
    const seconds = Math.min(.035, Math.max(0, (time - drag.time) / 1000));
    drag.time = time;
    drag.x = spring(drag.x.value, targetX, drag.x.velocity, seconds, returning ? 10 : 23, returning ? 17 : 19);
    drag.y = spring(drag.y.value, targetY, drag.y.velocity, seconds, returning ? 10 : 23, returning ? 17 : 19);
    const speed = Math.hypot(drag.x.velocity, drag.y.velocity);
    const lag = Math.hypot(targetX - drag.x.value, targetY - drag.y.value);
    const targetDistance = Math.hypot(targetX, targetY);
    const leftPull = Math.max(0, -targetX);
    const upPull = Math.max(0, -targetY);
    // Equal pulls stay round. A small neutral zone keeps finger jitter from switching axes.
    const bias = (leftPull - upPull) / Math.max(targetDistance, .001);
    const axis = Math.sign(bias) * Math.max(0, Math.abs(bias) - .05) / .95;
    const pull = targetDistance / resistanceLength;
    const tension = pull * pull;
    const heldStretch = axis * .119 * tension / (.34 + tension);
    const stretch = heldStretch + axis * Math.min(.028, speed * .000105 + lag * .00084);
    drag.stretch = spring(drag.stretch.value, stretch, drag.stretch.velocity, seconds, 14, 22);
    const scaleTarget = returning ? 1 : 1.30;
    drag.scale = spring(drag.scale.value, scaleTarget, drag.scale.velocity, seconds, 13, 19);
    const settled = lag < .14 && speed < 2 && Math.abs(drag.scale.value - scaleTarget) < .002 &&
      Math.abs(drag.stretch.value - heldStretch) < .002 && Math.abs(drag.scale.velocity) + Math.abs(drag.stretch.velocity) < .03;
    if (settled) {
      if (returning) {
        clearDrag();
        return false;
      }
      drag.x = { value: targetX, velocity: 0 };
      drag.y = { value: targetY, velocity: 0 };
      drag.scale = { value: scaleTarget, velocity: 0 };
      drag.stretch = { value: heldStretch, velocity: 0 };
    }
    const horizontal = Math.min(.24, Math.max(0, drag.stretch.value));
    const vertical = Math.min(.24, Math.max(0, -drag.stretch.value));
    const a = drag.scale.value * (1 + horizontal - vertical * .70);
    const d = drag.scale.value * (1 + vertical - horizontal * .70);
    drag.transform = { a, b: 0, c: 0, d };
    face.style.setProperty('--cg-round-drag-transform',
      `matrix(${a}, 0, 0, ${d}, ${drag.x.value}, ${drag.y.value})`);
    return !settled;
  }

  function endDrag() {
    clearTimeout(dragTimer);
    origin = null;
    if (!drag || drag.returning) return;
    drag.targetX = drag.targetY = 0;
    drag.returning = true;
    // The release carries the last motion into the rebound.
    const distance = Math.hypot(drag.x.value, drag.y.value) / drag.resistanceLength;
    const kick = Math.min(4.2, .65 + distance * 1.9 + Math.hypot(drag.x.velocity, drag.y.velocity) * .009);
    drag.stretch.velocity -= kick * Math.sign(drag.stretch.value);
    schedule();
  }

  function setPhase(phase) {
    button.dataset.glassPhase = phase;
    schedule();
  }

  function rest() {
    clearTimeout(timer);
    setPhase(hovered && !touch ? 'hover' : 'rest');
  }

  function updateInput(event) {
    touch = input === 'touch' || (input === 'auto' && event.pointerType === 'touch');
    button.dataset.glassInput = touch ? 'touch' : 'mouse';
  }

  function aim(event) {
    const box = button.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
    const y = Math.max(0, Math.min(1, (event.clientY - box.top) / box.height));
    focusPoint = { x, y };
    schedule();
    face.style.setProperty('--cg-round-x', `${x * 100}%`);
    face.style.setProperty('--cg-round-y', `${y * 100}%`);
    face.style.setProperty('--cg-round-angle', `${Math.atan2(y - .5, x - .5) * 180 / Math.PI + 90}deg`);
  }

  function pulse(duration) {
    clearTimeout(timer);
    setPhase('tap');
    timer = setTimeout(rest, duration);
  }

  button.dataset.glassInput = touch ? 'touch' : 'mouse';
  if (draggable) button.dataset.glassDraggable = '';
  setPhase('rest');

  button.addEventListener('pointerenter', event => {
    if (pointer !== null && pointer !== event.pointerId) return;
    updateInput(event);
    if (touch) return;
    hovered = true;
    aim(event);
    if (pointer === null) setPhase('hover');
  }, listener);
  button.addEventListener('pointermove', event => {
    if (pointer === event.pointerId || (pointer === null && hovered && !touch)) aim(event);
  }, listener);
  if (draggable) window.addEventListener('pointermove', event => {
    if (event.pointerId !== origin?.id) return;
    origin.x = event.clientX;
    origin.y = event.clientY;
    aim(event);
    aimDrag();
  }, listener);
  button.addEventListener('pointerleave', () => {
    hovered = false;
    if (pointer === null && !touch) rest();
  }, listener);
  button.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || pointer !== null) return;
    clearTimeout(timer);
    updateInput(event);
    skipClick = false;
    if (drag) clearDrag();
    pointer = event.pointerId;
    pressedAt = performance.now();
    if (draggable && touch && !motion.matches) {
      origin = { id: pointer, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY };
      dragTimer = setTimeout(aimDrag, 125);
    }
    aim(event);
    trailPoint = focusPoint;
    setPhase('held');
  }, listener);
  window.addEventListener('pointerup', event => {
    if (pointer !== event.pointerId) return;
    pointer = null;
    const dragged = Boolean(drag);
    endDrag();
    const box = button.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - .5;
    const y = (event.clientY - box.top) / box.height - .5;
    const inside = radius ? Math.abs(x) <= .5 && Math.abs(y) <= .5 : Math.hypot(x, y) <= .5;
    hovered = !touch && inside;
    if (dragged || !touch || !inside || performance.now() - pressedAt >= 190) rest();
    else pulse(175);
  }, listener);
  function cancelPress() {
    pointer = null;
    endDrag();
    hovered = false;
    rest();
  }
  window.addEventListener('pointercancel', event => {
    if (pointer === event.pointerId) cancelPress();
  }, listener);
  button.addEventListener('lostpointercapture', event => {
    if (pointer === event.pointerId) cancelPress();
  }, listener);
  button.addEventListener('contextmenu', event => event.preventDefault(), listener);
  button.addEventListener('click', event => {
    if (!skipClick || !event.detail) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { ...listener, capture: true });
  button.addEventListener('click', event => {
    if (event.detail !== 0) return;
    face.style.removeProperty('--cg-round-x');
    face.style.removeProperty('--cg-round-y');
    face.style.removeProperty('--cg-round-angle');
    pulse(175);
  }, listener);
  window.addEventListener('blur', cancelPress, listener);
  window.addEventListener('scroll', event => {
    const target = event.target;
    if (target === window || target === document ||
        target.contains?.(button) || target.contains?.(backdrop ?? null)) schedule();
  }, { capture: true, passive: true, signal: lifetime.signal });
  window.addEventListener('resize', schedule, listener);
  window.visualViewport?.addEventListener('resize', schedule, listener);
  window.visualViewport?.addEventListener('scroll', schedule, listener);
  contrast.addEventListener('change', schedule, listener);
  motion.addEventListener('change', () => {
    if (motion.matches) {
      clearTimeout(dragTimer);
      clearDrag();
      origin = null;
    }
    schedule();
  }, listener);
  backdrop?.addEventListener('load', schedule, listener);
  for (const event of ['animationstart', 'animationend', 'animationcancel', 'transitionrun', 'transitionend', 'transitioncancel']) {
    backdrop?.addEventListener(event, schedule, listener);
  }
  if (lens) {
    canvas.addEventListener('webglcontextlost', () => { canvas.style.visibility = 'hidden'; }, listener);
    size.observe(button);
    size.observe(backdrop);
    theme.observe(backdrop, { attributes: true, attributeFilter: ['class', 'style'] });
    theme.observe(button.closest('[data-theme]') || document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  }

  return () => {
    lifetime.abort();
    clearTimeout(dragTimer);
    clearDrag();
    rest();
    cancelAnimationFrame(frame);
    size.disconnect();
    theme.disconnect();
    lens?.destroy();
    canvas.remove();
    face.removeAttribute('data-glass-renderer');
    delete button.dataset.glassPhase;
    delete button.dataset.glassInput;
    delete button.dataset.glassDraggable;
  };
}
