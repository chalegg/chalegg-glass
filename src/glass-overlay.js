import { mountGlassFloatingPanel, restoreAttribute } from './glass-components.js';
import { releaseGlassPull, setGlassPull } from './glass-interaction.js';
import { stepSpring } from './navigation-bar.js';

export function mountGlassPopover(anchor, panel, options = {}) {
  const { corner, longPress = 340, draggable = true, touchFeedback = true, dismissOnOutsideRelease = true } = options;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const controller = new AbortController();
  const { signal } = controller;
  const menu = panel.getAttribute('role') === 'menu';
  const previous = ['aria-expanded', 'aria-controls', 'aria-haspopup'].map(name => [name, anchor.getAttribute(name)]);
  const wasHidden = panel.hidden;
  const wasInert = panel.inert;
  let animation;
  let open = false;
  let press;
  let candidate;
  let panelRestBox;
  let ignoreClickUntil = 0;
  anchor.setAttribute('data-glass-trigger', '');
  if (corner) panel.dataset.glassCorner = corner;
  panel.hidden = panel.inert = true;
  anchor.setAttribute('aria-expanded', 'false');
  if (panel.id) anchor.setAttribute('aria-controls', panel.id);
  if (menu) anchor.setAttribute('aria-haspopup', 'menu');
  else if (panel.getAttribute('role') === 'dialog') anchor.setAttribute('aria-haspopup', 'dialog');
  const unmount = mountGlassFloatingPanel(panel, {
    ...options,
    draggable: false, touchFeedback,
    formation: () => animation ? Math.max(0, Math.min(1, animation.spring.value)) : 1,
  });

  if (draggable) panel.setAttribute('data-glass-pull', '');

  const focusables = () => [...panel.querySelectorAll(menu
    ? '[role^="menuitem"]:not([aria-disabled="true"]):not(:disabled)'
    : 'button:not(:disabled), [href], input:not(:disabled), [tabindex="0"]')];

  function showAnchor(show) {
    anchor.toggleAttribute('data-glass-morphing', !show);
  }

  function finishMotion() {
    cancelAnimationFrame(animation?.frame);
    animation = undefined;
    panel.style.removeProperty('transform');
    panel.style.removeProperty('border-radius');
    panel.hidden = !open;
    if (open && !press?.moved) panelRestBox = panel.getBoundingClientRect();
    showAnchor(!open);
    panel.dispatchEvent(new Event('cg-glass-change'));
  }

  function renderMotion(time) {
    const { spring, dx, dy, sx, sy, radius, round } = animation;
    const target = Number(open);
    const elapsed = Math.max(0, (time - animation.time) / 1000);
    animation.time = time;
    stepSpring(spring, target, elapsed, open ? 19 : 25, open ? 18 : 15);
    const remaining = 1 - spring.value;
    panel.style.transform = `translate(${dx * remaining}px, ${dy * remaining}px)
      scale(${1 + (sx - 1) * remaining}, ${1 + (sy - 1) * remaining})`;
    if (round) {
      const rounding = Math.max(0, Math.min(1, remaining));
      panel.style.borderRadius = `calc(${50 * rounding}% + ${radius * (1 - rounding)}px)`;
    }
    if (Math.abs(spring.value - target) < .00065 && Math.abs(spring.velocity) < .025) {
      finishMotion();
      return;
    }
    animation.frame = requestAnimationFrame(renderMotion);
    panel.dispatchEvent(new Event('cg-glass-motion'));
  }

  function setOpen(next, restoreFocus = false, focusPanel = true) {
    if (open === next) return;
    open = next;
    anchor.setAttribute('aria-expanded', String(next));
    if (restoreFocus) anchor.focus({ preventScroll: true });
    if (next) panel.hidden = false;
    else clearContact();
    panel.inert = !next;
    panel.toggleAttribute('data-glass-open', next);
    if (motion.matches) finishMotion();
    else if (!animation) {
      const face = next ? anchor.querySelector('.cg-round-face') ?? anchor : anchor;
      const from = face.getBoundingClientRect();
      const to = panel.getBoundingClientRect();
      if (next) panelRestBox = to;
      if (!from.width || !from.height || !to.width || !to.height) finishMotion();
      else {
        const anchorRadius = getComputedStyle(anchor).borderTopLeftRadius;
        const round = Math.abs(from.width - from.height) < 1 &&
          (anchorRadius === '50%' || parseFloat(anchorRadius) >= from.height / 2);
        panel.toggleAttribute('data-glass-round-origin', round);
        animation = {
          spring: { value: next ? 0 : 1, velocity: 0 },
          time: performance.now(),
          dx: from.left - to.left, dy: from.top - to.top,
          sx: from.width / to.width, sy: from.height / to.height,
          radius: parseFloat(getComputedStyle(panel).borderTopLeftRadius), round,
        };
        showAnchor(false);
        renderMotion(animation.time);
        panel.dispatchEvent(new Event('cg-glass-change'));
      }
    }
    if (next && focusPanel) focusables()[0]?.focus({ preventScroll: true });
  }

  function inside(box, x, y, margin = 0) {
    return x >= box.left - margin && x <= box.right + margin &&
      y >= box.top - margin && y <= box.bottom + margin;
  }

  function contact(point) {
    panel.dispatchEvent(new CustomEvent('cg-glass-contact', { detail: point }));
  }

  function clearContact() {
    candidate?.removeAttribute('data-glass-candidate');
    candidate = undefined;
    contact(null);
    releaseGlassPull(panel);
  }

  function follow(event) {
    const x = event.clientX;
    const y = event.clientY;
    const box = press.panelBox ?? panelRestBox ?? panel.getBoundingClientRect();
    const outside = !inside(box, x, y);
    if (draggable && !motion.matches) {
      const dx = x - press.x;
      const dy = y - press.y;
      setGlassPull(panel, dx, dy, touchFeedback ? 1.015 : 1);
    } else releaseGlassPull(panel);
    if (touchFeedback) contact({ x, y });

    const item = !outside && menu
      ? focusables().find(option => inside(option.getBoundingClientRect(), x, y)) : undefined;
    if (item === candidate) return;
    candidate?.removeAttribute('data-glass-candidate');
    candidate = item;
    candidate?.setAttribute('data-glass-candidate', '');
  }

  function startPress(event) {
    if (press || !event.isPrimary || event.button !== 0) return;
    const fromAnchor = anchor.contains(event.target);
    if (!fromAnchor && (!draggable || !open)) return;
    ignoreClickUntil = 0;
    const box = (fromAnchor ? anchor : panel).getBoundingClientRect();
    const target = fromAnchor ? anchor : event.target;
    target.setPointerCapture(event.pointerId);
    press = { id: event.pointerId, box, target, fromAnchor, panelBox: fromAnchor ? undefined : box, x: event.clientX, y: event.clientY };
    if (open && touchFeedback) contact({ x: press.x, y: press.y });
    if (fromAnchor && !open && longPress !== false) press.timer = setTimeout(() => {
      press.held = true;
      setOpen(true, false, false);
      if (touchFeedback) contact({ x: press.x, y: press.y });
    }, longPress);
  }

  anchor.addEventListener('pointerdown', startPress, { signal });
  panel.addEventListener('pointerdown', startPress, { signal });
  window.addEventListener('pointermove', event => {
    if (event.pointerId !== press?.id) return;
    const { clientX: x, clientY: y } = event;
    if (press.fromAnchor && !press.held && !inside(press.box, x, y, 3)) {
      clearTimeout(press.timer);
      press.cancelled = true;
    }
    if (!open || !(press.held || !press.fromAnchor)) return;
    if (!press.held && !press.moved && Math.hypot(x - press.x, y - press.y) < 7) return;
    press.moved ||= Math.hypot(x - press.x, y - press.y) >= (press.held ? 1 : 7);
    if (!press.moved) return;
    press.panelBox ??= animation ? panelRestBox : panel.getBoundingClientRect();
    follow(event);
  }, { signal });

  function endPress(event) {
    if (!press || (event.type !== 'blur' && event.pointerId !== press.id)) return;
    const ended = press;
    clearTimeout(ended.timer);
    if (event.type === 'pointerup' && ended.moved && open) follow(event);
    const selected = event.type === 'pointerup' && ended.moved && candidate;
    press = undefined;
    clearContact();
    if (ended.held || ended.cancelled || ended.moved || event.type !== 'pointerup') {
      ignoreClickUntil = performance.now() + 500;
    }
    if (dismissOnOutsideRelease && open && !selected &&
        (event.type !== 'pointerup' && (ended.held || ended.moved) ||
        event.type === 'pointerup' && ended.moved && !inside(ended.panelBox ?? panelRestBox ?? panel.getBoundingClientRect(), event.clientX, event.clientY))) {
      setOpen(false, true);
      return;
    }
    if (selected) selected.click();
    else if (ended.held && open && event.type === 'pointerup') focusables()[0]?.focus({ preventScroll: true });
  }
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    window.addEventListener(event, endPress, { capture: true, signal });
  }
  window.addEventListener('blur', endPress, { signal });
  function suppressClick(event) {
    if (event.detail && performance.now() < ignoreClickUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }
  for (const element of [anchor, panel]) element.addEventListener('click', suppressClick, { capture: true, signal });
  anchor.addEventListener('contextmenu', event => event.preventDefault(), { signal });
  anchor.addEventListener('click', () => setOpen(!open), { signal });
  anchor.addEventListener('cg-glass-dismiss', () => setOpen(false), { signal });
  anchor.addEventListener('keydown', event => {
    if (!menu || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    setOpen(true);
    focusables().at(event.key === 'ArrowDown' ? 0 : -1)?.focus({ preventScroll: true });
  }, { signal });
  document.addEventListener('pointerdown', event => {
    if (!anchor.contains(event.target) && !panel.contains(event.target)) setOpen(false);
  }, { signal });
  document.addEventListener('keydown', event => {
    if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    setOpen(false, true);
  }, { signal });
  panel.addEventListener('keydown', event => {
    if (!menu) return;
    if (event.key === 'Tab') {
      setOpen(false, true);
      return;
    }
    const items = focusables();
    const index = items.indexOf(document.activeElement);
    if (!items.length || index < 0) return;
    const next = { ArrowDown: (index + 1) % items.length, ArrowUp: (index + items.length - 1) % items.length,
      Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[next].focus();
  }, { signal });
  panel.addEventListener('click', event => {
    if ((menu && event.target.closest('[role^="menuitem"]:not([aria-disabled="true"])')) ||
        event.target.closest('[data-glass-dismiss]')) setOpen(false, true);
  }, { signal });
  motion.addEventListener('change', () => {
    if (!motion.matches) return;
    finishMotion();
  }, { signal });
  return () => {
    controller.abort();
    clearTimeout(press?.timer);
    if (press?.target.hasPointerCapture(press.id)) press.target.releasePointerCapture(press.id);
    clearContact();
    finishMotion();
    showAnchor(true);
    anchor.removeAttribute('data-glass-trigger');
    delete panel.dataset.glassCorner;
    delete panel.dataset.glassOpen;
    delete panel.dataset.glassRoundOrigin;
    unmount();
    panel.hidden = wasHidden;
    panel.inert = wasInert;
    for (const [name, value] of previous) restoreAttribute(anchor, name, value);
  };
}

export function mountGlassMenu(anchor, panel, options) {
  const role = panel.getAttribute('role');
  panel.setAttribute('role', 'menu');
  const dispose = mountGlassPopover(anchor, panel, options);
  return () => {
    dispose();
    restoreAttribute(panel, 'role', role);
  };
}
