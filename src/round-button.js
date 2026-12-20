import { createGlassPulse } from './glass-pulse.js';
import {createGestureFlex} from './glass-velocity.js';
import { createRoundLens } from './round-lens.js';
import { glassRadius, observeGlassSettings, resolveGlassBackdrop } from './glass-settings.js';
import { glassLightAt } from './glass-interaction.js';
import { clearGlassShadow } from './glass-shadow.js';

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

export function mountRoundGlassButton(button, { backdrop = resolveGlassBackdrop(button), backdropBounds, input = 'auto', radius = 0,
  draggable = radius === 0 && input !== 'mouse', lightGroup, renderCanvas, onFrame, touchFeedback = true, tapRipple = true, velocityFeedback = true, maxDpr = 2 } = {}) {
  const face = button.querySelector('.cg-round-face');
  const lifetime = new AbortController();
  const listener = { signal: lifetime.signal };
  const finePointer = matchMedia('(any-hover: hover)');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const contrast = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
  const canvas = renderCanvas ?? document.createElement('canvas');
  canvas.className = '';
  canvas.hidden = false;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.visibility = 'hidden';
  face.prepend(canvas);
  const lens = backdrop && createRoundLens(canvas, backdrop, { backdropBounds, owner: button, maxDpr });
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
  const kinetics = velocityFeedback ? createGestureFlex() : null;
  const clickLight = lens && touchFeedback && tapRipple ? createGlassPulse(motion) : null;
  let focusPoint;
  let focusClient;
  let trailPoint;
  let skipClick = false;
  let exposure = 0;
  let exposureTime = null;
  let groupLight;
  let sharedExposure = 0;
  const leaveGroup = lightGroup?.subscribe(button, light => {
    groupLight = light;
    schedule();
  });

  function render() {
    frame = 0;
    if (!button.getClientRects().length) {
      if (sharedExposure) lightGroup.publish(button, null, sharedExposure = 0);
      return;
    }
    const time = performance.now();
    if (drag && advanceDrag(time)) schedule();
    const dark = button.closest('[data-theme]')?.dataset.theme === 'dark';
    if (lens) {
      const held = pointer !== null;
      const target = touchFeedback ? (held ? .86 : hovered && !touch ? .28 : button.dataset.glassPhase === 'tap' ? .50 : 0) : 0;
      exposure += (target - exposure) * (1 - Math.exp(-(time - (exposureTime ?? time - 16)) / (target > exposure ? 45 : 165)));
      if (Math.abs(target - exposure) < .008) exposure = target;
      exposureTime = exposure === target ? null : time;
      const outwardExposure = !contrast.matches && (held || touch || sharedExposure)
        ? Math.max(0, exposure - (hovered && !touch && !held ? .28 : 0)) : 0;
      if (lightGroup && focusPoint && (outwardExposure || sharedExposure)) {
        lightGroup.publish(button, focusClient, outwardExposure);
        sharedExposure = outwardExposure;
      }
      const neighbor = pointer === null ? glassLightAt(face, groupLight) : null;
      const neighboring = touchFeedback && neighbor?.strength > exposure;
      const lensRadius = glassRadius(button, radius || Math.min(face.clientWidth, face.clientHeight) / 2);
      const optical = clickLight?.sample(button.getBoundingClientRect(), time);
      if (optical && !contrast.matches) schedule();
      const rendered = !contrast.matches && lens.draw(dark, lensRadius, drag?.transform, {
        glow: outwardExposure, optical,
        focus: neighboring ? neighbor.point : focusPoint,
        trail: trailPoint,
        focusStrength: neighboring ? neighbor.strength : exposure,
        trailStrength: drag ? exposure * .3 : 0,
      });
      canvas.style.visibility = rendered ? 'visible' : 'hidden';
      face.toggleAttribute('data-glass-renderer', rendered);
      if (rendered) onFrame?.(canvas);
      if (exposureTime !== null || face.getAnimations().some(animation => animation.playState === 'running') ||
          backdrop.getAnimations().some(animation => animation.playState === 'running')) schedule();
    }
  }

  function schedule() {
    if (!frame && (lens || drag) && !lifetime.signal.aborted) frame = requestAnimationFrame(render);
  }

  function renderBackdropFrame() {
    // The canvas producer has already drawn this frame. Present the lens with it.
    cancelAnimationFrame(frame);
    render();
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
    const travel = drag.resistanceLength * Math.log1p(distance * .62 / drag.resistanceLength);
    drag.targetX = distance ? .6 * dx * travel / distance : 0;
    drag.targetY = distance ? .6 * dy * travel / distance : 0;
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
    const leftPull = Math.abs(targetX);
    const upPull = Math.abs(targetY);
    // Equal pulls stay round. A small neutral zone keeps finger jitter from switching axes.
    const bias = (leftPull - upPull) / Math.max(targetDistance, .001);
    const axis = Math.sign(bias) * Math.max(0, Math.abs(bias) - .05) / .95;
    const pull = targetDistance / resistanceLength;
    const tension = pull * pull;
    const heldStretch = axis * .119 * tension / (.34 + tension);
    const stretch = heldStretch + axis * Math.min(.028, speed * .000105 + lag * .00084);
    drag.stretch = spring(drag.stretch.value, stretch, drag.stretch.velocity, seconds, 14, 22);
    const scaleTarget = returning || !touchFeedback ? 1 : 1.12;
    drag.scale = spring(drag.scale.value, scaleTarget, drag.scale.velocity, seconds, 13, 19);
    const kineticShape = kinetics?.step(time, !returning);
    const settled = !kineticShape?.moving && lag < .14 && speed < 2 && Math.abs(drag.scale.value - scaleTarget) < .002 &&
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
    const a = drag.scale.value * (1 + horizontal - vertical * .70) * (kineticShape?.x ?? 1);
    const d = drag.scale.value * (1 + vertical - horizontal * .70) * (kineticShape?.y ?? 1);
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
    button.dataset.glassPhase = touchFeedback ? phase : 'rest';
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
    focusClient = { x: event.clientX, y: event.clientY };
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
    kinetics?.move(event.clientX, event.clientY);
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
    if (draggable && !motion.matches && !button.hasAttribute('data-glass-trigger')) {
      origin = { id: pointer, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY };
      kinetics?.start(event.clientX, event.clientY, Math.min(button.offsetWidth, button.offsetHeight));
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
    const shape = button.dataset.glassShape;
    const inside = (shape ? shape !== 'circle' : radius)
      ? Math.abs(x) <= .5 && Math.abs(y) <= .5 : Math.hypot(x, y) <= .5;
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
    const box = button.getBoundingClientRect();
    clickLight?.start(event.detail ? event.clientX : box.left + box.width / 2,
                     event.detail ? event.clientY : box.top + box.height / 2);
    schedule();
    if (event.detail !== 0) return;
    focusPoint = { x: .5, y: .5 };
    focusClient = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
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
  button.addEventListener('cg-glass-change', schedule, listener);
  motion.addEventListener('change', () => {
    if (motion.matches) {
      clearTimeout(dragTimer);
      clearDrag();
      origin = null;
    }
    schedule();
  }, listener);
  if (lens) backdrop.addEventListener('load', backdrop instanceof HTMLCanvasElement ? renderBackdropFrame : schedule, listener);
  for (const event of ['animationstart', 'animationend', 'animationcancel', 'transitionrun', 'transitionend', 'transitioncancel']) {
    backdrop?.addEventListener(event, schedule, listener);
  }
  if (lens) {
    canvas.addEventListener('webglcontextlost', schedule, listener);
    size.observe(button);
    size.observe(backdrop);
    theme.observe(backdrop, { attributes: true, attributeFilter: ['class', 'style'] });
    observeGlassSettings(theme, button.closest('[data-theme]') || document.documentElement);
  }

  return () => {
    lifetime.abort();
    leaveGroup?.();
    clearGlassShadow(button);
    clearTimeout(dragTimer);
    clearDrag();
    rest();
    cancelAnimationFrame(frame);
    size.disconnect();
    theme.disconnect();
    lens?.destroy({ loseContext: !renderCanvas });
    canvas.remove();
    face.removeAttribute('data-glass-renderer');
    for (const name of ['--cg-round-x', '--cg-round-y', '--cg-round-angle']) face.style.removeProperty(name);
    delete button.dataset.glassPhase;
    delete button.dataset.glassInput;
    delete button.dataset.glassDraggable;
  };
}
