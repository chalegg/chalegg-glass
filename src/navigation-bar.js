import { createNavigationLens } from './navigation-lens.js';
import { glassLightAt, glassPull } from './glass-interaction.js';
import { clearGlassShadow } from './glass-shadow.js';
import { resolveGlassBackdrop } from './glass-settings.js';

export { resolveGlassBackdrop as resolveNavigationBackdrop };

const springTimeScale = .82;
// Keep the capsule travel time fixed for adjacent and distant items. The
// arrival deformation still comes from the resulting travel velocity.
const indicatorTravelSeconds = .15;
const glassFadeDelaySeconds = .10;
const glassFadeSeconds = .18;

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function travelCurve(progress) {
  const phase = progress * Math.PI * 2;
  return {
    position: progress + .15 * Math.sin(phase) / (Math.PI * 2),
    velocity: 1 + .15 * Math.cos(phase),
  };
}

function heldTravelCurve(progress, arrivalSlope) {
  const remaining = 1 - progress;
  // Keep the end velocity continuous with the spring that catches the lens.
  return {
    position: progress * progress * (3 - 2 * progress) + arrivalSlope * progress * progress * (progress - 1),
    velocity: 6 * progress * remaining + arrivalSlope * progress * (3 * progress - 2),
  };
}

function getTravelImpact(distance, width) {
  return clamp(Math.abs(distance) / (Math.max(width, 1) * indicatorTravelSeconds * 12), 0, 1);
}

function getArrivalVelocity(distance, width) {
  const impact = getTravelImpact(distance, width);
  return {
    impact,
    velocity: Math.sign(distance) * Math.abs(distance) / indicatorTravelSeconds * (.12 + .12 * impact),
  };
}

export function stepSpring(spring, target, seconds, decay, frequency) {
  const offset = spring.value - target;
  const phase = (spring.velocity + decay * offset) / frequency;
  const sin = Math.sin(frequency * seconds);
  const cos = Math.cos(frequency * seconds);
  const envelope = Math.exp(-decay * seconds);
  const wave = offset * cos + phase * sin;
  spring.value = target + envelope * wave;
  spring.velocity = envelope * (frequency * (phase * cos - offset * sin) - decay * wave);
}

export function mountNavigationBar(bar, {
  backdrop = resolveGlassBackdrop(bar),
  backdropBounds, scrollSource, selectOnHover = false, onActivate, lightGroup, renderCanvas, onFrame, draggable = true, touchFeedback = true, feedbackStrength = 1,
} = {}) {
  const canvas = renderCanvas ?? document.createElement('canvas');
  canvas.className = 'cg-nav-lens';
  canvas.hidden = false;
  canvas.removeAttribute('style');
  canvas.setAttribute('aria-hidden', 'true');
  bar.prepend(canvas);
  if (draggable) bar.setAttribute('data-nav-drag', '');

  const lifetime = new AbortController();
  const signal = lifetime.signal;
  const lens = backdrop && createNavigationLens(canvas, backdrop, schedule, backdropBounds);
  const contrast = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const resize = new ResizeObserver(schedule);
  const theme = new MutationObserver(schedule);
  const radioGroup = bar.getAttribute('role') === 'radiogroup';
  const itemSelector = radioGroup ? '[role="radio"]' : '[role="tab"]';
  const activeAttribute = radioGroup ? 'aria-checked' : 'aria-selected';
  const liveGrip = touchFeedback;
  const standardGeometry = bar.dataset.navGeometry === 'standard';
  const items = [...bar.querySelectorAll(itemSelector)];
  let tabs = items.filter(item => !item.hidden);
  const sizing = getComputedStyle(bar);
  const itemWidth = parseFloat(sizing.getPropertyValue('--cg-nav-item-width'));
  const uniformHeldScale = parseFloat(sizing.getPropertyValue('--cg-nav-held-scale'));
  const heldHeightRatio = parseFloat(sizing.getPropertyValue('--cg-nav-held-height-ratio'));
  const outerSpacing = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth']
    .reduce((total, property) => total + parseFloat(sizing[property]), 0);
  const panels = items.map(tab => document.getElementById(tab.getAttribute('aria-controls')));
  const indicator = bar.querySelector('[data-nav-indicator]');
  let frame = 0;
  let press = null;
  let skipClick = false;
  let lastPointerType;
  let previewTab = null;
  let movement;
  const barSpring = { value: 0, velocity: 0 };
  const barShift = { value: 0, velocity: 0 };
  const verticalShift = { value: 0, velocity: 0 };
  let barTime = null;
  let barScaleX = 1;
  let holdExposure = 0, holdExposureTime = null;
  let glow = 0;
  let glowUntil = 0;
  let pulseGlow = 0;
  let glowTime = null;
  let lightPointer = null;
  let scrollFrame = 0;
  let previousScrollTop;
  let scrollSampleUntil = 0;
  let touchScrolling = false;
  let settledOptics = false;
  let groupLight;
  let sharedExposure = 0;
  const leaveGroup = lightGroup?.subscribe(bar, light => {
    groupLight = light;
    schedule();
  });

  function updateScrollGlass(time) {
    scrollFrame = 0;
    const offset = scrollSource.scrollTop;
    if (offset !== previousScrollTop) {
      previousScrollTop = offset;
      scrollSampleUntil = time + 180;
      if (settledOptics && !frame && lens?.scroll()) onFrame?.(canvas);
      else schedule();
    }
    if (touchScrolling || time < scrollSampleUntil) {
      scrollFrame = requestAnimationFrame(updateScrollGlass);
    }
  }

  function trackScroll() {
    if (!scrollFrame && !signal.aborted) scrollFrame = requestAnimationFrame(updateScrollGlass);
  }

  function pulseBar(velocity, clicked = false) {
    if (!touchFeedback) return;
    pulseGlow = clicked ? 1 : .4;
    glowUntil = performance.now() + (clicked ? 135 : 80);
    schedule();
    if (reducedMotion.matches) return;
    barSpring.velocity = Math.max(barSpring.velocity, velocity);
    wakeBar();
  }

  function wakeBar() {
    if (barTime === null) barTime = performance.now();
    schedule();
  }

  function barLocalX(clientX) {
    return (clientX - bar.getBoundingClientRect().left) / barScaleX - bar.clientLeft;
  }

  function activeTab() {
    return tabs.find(tab => tab.getAttribute(activeAttribute) === 'true') || tabs[0];
  }

  function setActive(tab, { focus = false, from = null, tapped = false, source, pointerType } = {}) {
    const changed = tab !== activeTab();
    const released = from !== null;
    if (!from && (changed || tapped) && indicator.hasAttribute('data-ready')) {
      from = readIndicator();
      from.velocity = movement?.position.velocity ?? 0;
      from.flex = movement?.flex ?? 0;
      from.lensScale = movement ? movement.lensScale + .82 * movement.lift.value : 1;
      from.lensMotion = movement?.lensMotion ?? 0;
    }
    previewTab = null;
    bar.removeAttribute('data-nav-hovering');
    for (const candidate of items) {
      const selected = candidate === tab;
      candidate.removeAttribute('data-hovered');
      candidate.setAttribute(activeAttribute, String(selected));
      candidate.tabIndex = selected ? 0 : -1;
    }
    const panel = document.getElementById(tab.getAttribute('aria-controls'));
    for (const candidate of panels) {
      if (candidate) candidate.hidden = candidate !== panel;
    }
    if (from) animateIndicator(tab, from, { released, tapped });
    else positionIndicator(tab);
    if (focus) tab.focus();
    if (source) onActivate?.(tab, source, pointerType);
    schedule();
  }

  function positionIndicator(tab, left = tab.offsetLeft) {
    indicator.style.setProperty('--nav-indicator-x', `${left}px`);
    indicator.style.setProperty('--nav-indicator-width', `${tab.offsetWidth}px`);
  }

  function readIndicator() {
    const style = getComputedStyle(indicator);
    const matrix = new DOMMatrixReadOnly(style.transform === 'none' ? undefined : style.transform);
    return { left: parseFloat(style.getPropertyValue('--nav-indicator-x')), width: matrix.a, height: matrix.d };
  }

  function animateIndicator(tab, from, { released, tapped }) {
    if (reducedMotion.matches) {
      movement = null;
      indicator.style.removeProperty('--nav-scale');
      positionIndicator(tab);
      return;
    }
    const distance = tab.offsetLeft - from.left;
    const fixedTravel = tapped && !released && Math.abs(distance) > .5;
    const impact = getTravelImpact(distance, tab.offsetWidth);
    movement = {
      phase: fixedTravel ? 'travel' : 'settle',
      startLeft: from.left,
      distance,
      travelStartedAt: performance.now(),
      travelSeconds: indicatorTravelSeconds,
      impact,
      landedAt: fixedTravel || Math.abs(distance) > .5 ? null : performance.now(),
      position: { value: from.left, velocity: from.velocity ?? 0 },
      width: { value: from.width, velocity: 0 },
      height: { value: from.height, velocity: 0 },
      lift: { value: 0, velocity: released ? 0 : 8.8 },
      stretch: { value: 0, velocity: 0 },
      stretchOnTravel: tapped && !released,
      brake: { value: 0, velocity: 0 },
      direction: Math.abs(distance) > tab.offsetWidth * (released ? .24 : .13) ? Math.sign(distance) : 0,
      flex: from.flex ?? 0,
      released,
      lensScale: from.lensScale ?? from.height,
      lensMotion: fixedTravel ? 1 : from.lensMotion ?? 0,
      time: performance.now(),
    };
  }

  function positionWithOvershoot(tab, left) {
    const first = tabs[0].offsetLeft;
    const last = tabs[tabs.length - 1].offsetLeft;
    const edge = Math.min(Math.max(first, last), Math.max(Math.min(first, last), left));
    const limit = Math.max(tab.offsetWidth * .16, 1);
    positionIndicator(tab, edge + limit * Math.tanh((left - edge) / limit));
  }

  function renderMovement(time, tab) {
    const { position, width, height, lift, stretch, brake } = movement;
    const seconds = Math.min(.05, Math.max(0, (time - movement.time) / 1000)) * springTimeScale;
    const target = tab.offsetLeft;
    movement.time = Math.max(time, movement.time);
    const previousVelocity = position.velocity;
    const traveling = movement.phase === 'travel';
    if (traveling) {
      movement.distance = target - movement.startLeft;
      const progress = clamp((time - movement.travelStartedAt) / (1000 * movement.travelSeconds), 0, 1);
      const curve = travelCurve(progress);
      position.value = movement.startLeft + movement.distance * curve.position;
      position.velocity = movement.distance * curve.velocity / movement.travelSeconds;
      if (progress === 1) {
        const arrival = getArrivalVelocity(movement.distance, tab.offsetWidth);
        movement.phase = 'settle';
        movement.direction = 0;
        movement.landedAt = time;
        position.value = target;
        position.velocity = arrival.velocity;
        movement.impact = arrival.impact;
        brake.velocity = 8 + 24 * arrival.impact;
      }
    } else {
      stepSpring(position, target, seconds, 13, 18);
    }
    const shapeDecay = traveling ? 10 : movement.released ? 10 : 12;
    const shapeFrequency = traveling ? 18 : movement.released ? 14 : 17;
    stepSpring(width, 1, seconds, shapeDecay, shapeFrequency);
    stepSpring(height, 1, seconds, shapeDecay, shapeFrequency);
    stepSpring(lift, 0, seconds, 13, 16);
    const speed = Math.abs(position.velocity) / Math.max(tab.offsetWidth, 1);
    const travelStretch = traveling ? clamp(speed / 12, 0, 1) : 0;
    stepSpring(stretch, movement.stretchOnTravel ? travelStretch : 0, seconds, 11, 18);
    movement.lensScale += (1 - movement.lensScale) * -Math.expm1(-shapeDecay * seconds);
    stepSpring(brake, 0, seconds, 11, 21);
    if (movement.direction && (target - position.value) * movement.direction <= 0) {
      const impact = clamp(Math.max(Math.abs(previousVelocity), Math.abs(position.velocity)) /
        (Math.max(tab.offsetWidth, 1) * 12), 0, 1);
      brake.velocity = 8 + 24 * impact;
      movement.direction = 0;
      movement.landedAt ??= time;
    }
    if (movement.landedAt === null && !traveling && !movement.direction) movement.landedAt = time;
    if (movement.landedAt === null) {
      movement.lensMotion = 1;
    } else {
      const fade = clamp(((time - movement.landedAt) / 1000 - glassFadeDelaySeconds) / glassFadeSeconds, 0, 1);
      const easedFade = fade * fade * (3 - 2 * fade);
      movement.lensMotion = 1 - easedFade;
    }
    const refraction = Math.min(1, speed / 6 + Math.abs(brake.value) * .65);
    movement.flex += (refraction - movement.flex) * (1 - Math.exp(-35 * seconds));

    if (movement.lensMotion < .008 && Math.abs(position.value - target) < .18 && Math.abs(position.velocity) < 2 &&
        [width, height, lift, stretch, brake].every((spring, index) =>
          Math.abs(spring.value - (index < 2 ? 1 : 0)) < .003 && Math.abs(spring.velocity) < .09)) {
      movement = null;
      positionIndicator(tab);
      indicator.style.removeProperty('--nav-scale');
      return false;
    }
    positionWithOvershoot(tab, position.value);
    const squeeze = brake.value;
    const elongation = Math.max(0, stretch.value) * Math.exp(-5 * Math.max(0, squeeze));
    indicator.style.setProperty('--nav-scale',
      `scale(${width.value + lift.value + .36 * elongation - .19 * squeeze},
        ${height.value + .82 * lift.value - .075 * elongation + .27 * squeeze})`);
    return true;
  }

  function nearestTab(left) {
    return tabs.reduce((nearest, candidate) =>
      Math.abs(candidate.offsetLeft - left) < Math.abs(nearest.offsetLeft - left) ? candidate : nearest
    );
  }

  function render(time) {
    frame = 0;
    if (!bar.getClientRects().length) {
      glow = glowUntil = 0;
      holdExposure = 0; holdExposureTime = null;
      glowTime = null;
      if (sharedExposure) lightGroup.publish(bar, null, sharedExposure = 0);
      return;
    }
    const heldTarget = liveGrip && touchFeedback && press?.held ? 1 : 0;
    const exposureDt = holdExposureTime === null ? 16 : Math.min(46, Math.max(0, time - holdExposureTime));
    holdExposure += (heldTarget - holdExposure) * -Math.expm1(-exposureDt / (heldTarget > holdExposure ? 68 : 170));
    if (Math.abs(heldTarget - holdExposure) < .005) holdExposure = heldTarget;
    holdExposureTime = holdExposure === heldTarget ? null : time;
    const pressGlow = touchFeedback && press ? (press.held ? .86 : .58) : 0;
    const glowTarget = feedbackStrength * Math.max(pressGlow, time < glowUntil ? pulseGlow : 0);
    const elapsed = glowTime === null ? 16 : Math.max(0, time - glowTime);
    // Light settles independently of the spring driving the glass shape.
    glow += (glowTarget - glow) * (1 - Math.exp(-elapsed / (glowTarget > glow ? 45 : 165)));
    if (Math.abs(glowTarget - glow) < .008) glow = glowTarget;
    glowTime = glow || glowTarget ? time : null;
    if (barTime !== null) {
      const seconds = Math.min(.05, Math.max(0, (time - barTime) / 1000)) * springTimeScale;
      barTime = Math.max(time, barTime);
      if (press?.held) {
        const shift = 3 * Math.tanh((press.clientX - press.startX) / 90);
        const ease = 1 - Math.exp(-26 * seconds);
        const vertical = glassPull(press.clientY - press.startY, 10, .2);
        const lift = touchFeedback ? .56 : 0;
        barSpring.value += (lift - barSpring.value) * ease;
        verticalShift.value += (vertical - verticalShift.value) * ease;
        barShift.value += (shift - barShift.value) * ease;
        if (Math.abs(barSpring.value - lift) < .002 && Math.abs(barShift.value - shift) < .04 &&
            Math.abs(verticalShift.value - vertical) < .04) {
          barSpring.value = lift;
          verticalShift.value = vertical;
          barShift.value = shift;
          barTime = null;
        }
      } else {
        stepSpring(barSpring, 0, seconds, 13, 19);
        stepSpring(barShift, 0, seconds, 13, 19);
        stepSpring(verticalShift, 0, seconds, 13, 19);
        if (Math.abs(barSpring.value) < .002 && Math.abs(barSpring.velocity) < .065 &&
            Math.abs(barShift.value) < .04 && Math.abs(barShift.velocity) < .3 &&
            Math.abs(verticalShift.value) < .04 && Math.abs(verticalShift.velocity) < .3) {
          barSpring.value = 0;
          barSpring.velocity = 0;
          barShift.value = 0;
          barShift.velocity = 0;
          verticalShift.value = verticalShift.velocity = 0;
          barTime = null;
        }
      }
    }
    const pulse = Math.max(-.16, Math.min(1, barSpring.value));
    barScaleX = 1 + .045 * pulse;
    const barScaleY = 1 + .04 * pulse;
    if (pulse || barShift.value || verticalShift.value) {
      bar.style.setProperty('--nav-bar-scale', `translate(${barShift.value}px, ${verticalShift.value}px) scale(${barScaleX}, ${barScaleY})`);
    } else {
      bar.style.removeProperty('--nav-bar-scale');
    }

    let holdingMotion = false;
    let moving = false;
    if (press?.held) {
      trackGrip();
      holdingMotion = renderGrip(time, barScaleY);
    } else if (movement) {
      moving = renderMovement(time, activeTab());
    } else {
      positionIndicator(activeTab());
    }
    indicator.dataset.ready = '';
    const activeRect = indicator.getBoundingClientRect();
    const lensScale = press?.height?.value ?? ((movement?.lensScale ?? 1) + .82 * (movement?.lift.value ?? 0));
    const materialMotion = press?.held ? Number(touchFeedback) : movement?.lensMotion ?? Math.min(1, Math.max(0, (lensScale - 1) / .18));
    const motion = reducedMotion.matches ? 0 : materialMotion;
    const flex = reducedMotion.matches ? 0 : Math.min(1, Math.max(0, press?.flex?.value ?? movement?.flex ?? 0));
    indicator.toggleAttribute('data-nav-moving', motion > .025);
    if (press) {
      const focus = { x: press.clientX ?? press.startX, y: press.clientY ?? press.startY };
      const trail = { x: press.startX, y: press.startY };
      const distance = Math.abs(focus.x - trail.x);
      lightPointer = { focus, trail, travel: distance / Math.max(1, distance + bar.clientWidth * .20) };
    } else if (!glow) {
      lightPointer = null;
    }
    if (lens) {
      if (lightGroup) {
        const strength = lightPointer && !contrast.matches ? glow : 0;
        if (strength || sharedExposure) lightGroup.publish(bar, lightPointer?.focus, strength);
        sharedExposure = strength;
      }
      const neighbor = touchFeedback && !lightPointer && glassLightAt(bar, groupLight);
      const neighborFocus = neighbor && groupLight.point;
      const visible = !contrast.matches && lens.draw({
        activeRect,
        dark: document.documentElement.dataset.theme === 'dark',
        motion,
        flex,
        pulse: Math.max(0, pulse),
        glow,
        holdExposure,
        scaleX: barScaleX,
        scaleY: barScaleY,
        focus: lightPointer?.focus ?? neighborFocus,
        trail: lightPointer?.trail,
        focusStrength: lightPointer ? glow : neighbor?.strength ?? 0,
        trailStrength: lightPointer ? glow * lightPointer.travel : 0,
      });
      canvas.style.visibility = visible ? 'visible' : 'hidden';
      bar.toggleAttribute('data-glass-renderer', visible);
      bar.toggleAttribute('data-glass-content', visible && lens.contentRendered);
      if (visible) onFrame?.(canvas);
    }
    if (glow && !bar.hasAttribute('data-glass-renderer')) bar.style.setProperty('--nav-interaction-glow', glow.toFixed(3));
    else bar.style.removeProperty('--nav-interaction-glow');
    const contentAnimating = bar.hasAttribute('data-glass-content') && tabs.some(tab =>
      tab.getAnimations({ subtree: true }).some(animation => animation.playState === 'running'));
    const glowAnimating = glowTime !== null && (time < glowUntil || glow !== glowTarget);
    const animating = holdExposureTime !== null || moving || holdingMotion || barTime !== null || glowAnimating || contentAnimating ||
      backdrop?.getAnimations().some(animation => animation.playState === 'running');
    settledOptics = !animating && !press && !motion && !glow && !contrast.matches;
    if (animating) schedule();
  }

  function schedule() {
    if (!frame && !signal.aborted) frame = requestAnimationFrame(render);
  }

  const modeButtons = bar.closest('[data-nav-demo]')?.querySelectorAll('[data-navigation-mode]') || [];
  modeButtons.forEach(button => {
    button.addEventListener('click', () => {
      finishPress(false);
      const mode = button.dataset.navigationMode;
      bar.dataset.navInput = mode;
      previewTab = null;
      bar.removeAttribute('data-nav-hovering');
      tabs.forEach(tab => tab.removeAttribute('data-hovered'));
      positionIndicator(activeTab());
      for (const option of modeButtons) {
        option.setAttribute('aria-pressed', String(option === button));
      }
      schedule();
    }, { signal });
  });

  bar.addEventListener('pointerenter', event => {
    if (!press && bar.dataset.navInput !== 'touch' && event.pointerType === 'mouse') pulseBar(22);
  }, { signal });
  bar.addEventListener('pointerover', event => {
    const tab = event.target.closest(itemSelector);
    if (!touchFeedback || press || bar.dataset.navInput === 'touch' || event.pointerType !== 'mouse' ||
        !tabs.includes(tab) || tab === previewTab || tab.contains(event.relatedTarget)) return;
    if (selectOnHover) {
      pulseBar(22);
      setActive(tab, { tapped: tab !== activeTab(), source: 'hover' });
      return;
    }
    if (tab === activeTab()) return;
    previewTab = tab;
    pulseBar(22);
    bar.dataset.navHovering = '';
    tabs.forEach(candidate => candidate.toggleAttribute('data-hovered', candidate === tab));
  }, { signal });
  bar.addEventListener('pointerout', event => {
    const tab = event.target.closest(itemSelector);
    if (tab !== previewTab || !tab ||
        tab.contains(event.relatedTarget)) return;
    previewTab = null;
    bar.removeAttribute('data-nav-hovering');
    tabs.forEach(candidate => candidate.removeAttribute('data-hovered'));
  }, { signal });
  bar.addEventListener('pointermove', event => {
    if (!previewTab) return;
    const box = previewTab.getBoundingClientRect();
    previewTab.style.setProperty('--nav-glow-x', `${100 * (event.clientX - box.left) / box.width}%`);
  }, { signal });

  bar.addEventListener('click', event => {
    const tab = event.target.closest(itemSelector);
    if (event.detail && skipClick) {
      skipClick = false;
      return;
    }
    if (tabs.includes(tab)) {
      pulseBar(34, true);
      const pointerType = event.detail ? event.pointerType || lastPointerType : undefined;
      setActive(tab, { tapped: true, source: 'click', pointerType });
    }
  }, { signal });
  bar.addEventListener('keydown', event => {
    const index = tabs.indexOf(document.activeElement);
    if (index < 0) return;
    const directions = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      pulseBar(24);
      setActive(tabs[event.key === 'Home' ? 0 : tabs.length - 1], { focus: true, source: 'keyboard' });
    } else if (directions[event.key]) {
      event.preventDefault();
      pulseBar(24);
      const next = (index + directions[event.key] + tabs.length) % tabs.length;
      setActive(tabs[next], { focus: true, source: 'keyboard' });
    }
  }, { signal });

  function grip() {
    clearTimeout(press.timer);
    const { left, width, height } = readIndicator();
    const velocity = movement?.position.velocity ?? 0;
    const flex = movement?.flex ?? 0;
    movement = null;
    previewTab = null;
    bar.removeAttribute('data-nav-hovering');
    tabs.forEach(tab => tab.removeAttribute('data-hovered'));
    press.held = true;
    press.clientX = press.startX;
    press.clientY = press.startY;
    press.entry = press.tab === activeTab() ? null : { left, startedAt: performance.now() };
    press.lensMotion = Number(touchFeedback);
    press.position = { value: left, velocity };
    press.width = { value: width, velocity: 0 };
    press.height = { value: height, velocity: 0 };
    press.flex = { value: flex, velocity: 0 };
    press.brake = { value: 0, velocity: 0 };
    press.lastX = press.startX;
    press.speed = 0;
    press.momentum = 0;
    indicator.dataset.navHeld = '';
    if (!reducedMotion.matches) {
      barSpring.velocity = 0;
      barShift.velocity = 0;
      wakeBar();
    }
    schedule();
  }

  function trackGrip() {
    if (!press.dragging && (standardGeometry || press.tab !== activeTab())) {
      press.target = press.tab.offsetLeft;
      return;
    }
    const left = barLocalX(press.clientX) - press.grabX;
    const first = tabs[0].offsetLeft;
    const last = tabs[tabs.length - 1].offsetLeft;
    press.target = Math.max(Math.min(first, last), Math.min(Math.max(first, last), left));
  }

  function renderGrip(time, barScaleY) {
    const { tab, target, position, width, height, flex, brake, entry } = press;
    if (reducedMotion.matches) {
      position.value = target;
      position.velocity = 0;
      positionIndicator(tab, target);
      return false;
    }
    const seconds = Math.min(.05, Math.max(0, (time - (press.time ?? time - 1000 / 60)) / 1000));
    const springSeconds = seconds * springTimeScale;
    const tabWidth = Math.max(tab.offsetWidth, 1);
    if (entry) {
      const t = clamp((time - entry.startedAt) / (1000 * indicatorTravelSeconds), 0, 1);
      const distance = target - entry.left;
      const impact = Math.tanh(Math.abs(distance) / (tabWidth * indicatorTravelSeconds * 18));
      const curve = heldTravelCurve(t, .12 + .12 * impact);
      position.value = entry.left + distance * curve.position;
      position.velocity = distance * curve.velocity / indicatorTravelSeconds;
      if (t === 1) {
        brake.velocity = 30 * impact;
        press.entry = null;
      }
    } else if (press.dragging || tab === activeTab()) {
      stepSpring(position, target, seconds * .90, liveGrip ? 41 : 36, liveGrip ? 47 : 38);
    } else {
      stepSpring(position, target, seconds * .90, 18, 24);
    }
    const speed = Math.tanh(Math.abs(position.velocity) / (tabWidth * 1.65));
    const stretchTarget = press.entry ? Math.tanh(Math.abs(position.velocity) / (tabWidth * 20)) :
      press.dragging || tab === activeTab() ? speed : 0;
    if (seconds > 0) {
      const pointerSpeed = (press.clientX - press.lastX) / (tabWidth * seconds);
      press.lastX = press.clientX;
      press.speed += (pointerSpeed - press.speed) * -Math.expm1(-40 * seconds);
      press.momentum += (press.speed - press.momentum) * -Math.expm1(-14 * seconds);
    }
    // Compare current finger speed against its recent momentum to measure braking.
    const braking = Math.max(0, Math.abs(press.momentum) - press.speed * Math.sign(press.momentum));
    const compression = Math.tanh(braking * .30);
    const lensWidth = tabWidth * (radioGroup ? 1.25 : 1.31);
    const base = getComputedStyle(indicator);
    const visualWidth = lensWidth * barScaleX;
    const baseHeight = Math.max(parseFloat(base.height), 1);
    const heldHeight = !touchFeedback ? 1 : heldHeightRatio > 0
      ? bar.offsetHeight * heldHeightRatio / baseHeight
      : uniformHeldScale || visualWidth / (1.78 * baseHeight * barScaleY);
    const heldWidth = !touchFeedback ? 1 : standardGeometry ? heldHeight : uniformHeldScale || lensWidth / Math.max(parseFloat(base.width), 1);
    const compressing = compression > brake.value && brake.velocity >= 0;
    stepSpring(brake, compression, springSeconds, compressing ? 16 : 7.5, compressing ? 28 : 10.5);
    stepSpring(width, heldWidth, springSeconds, 17, 22);
    stepSpring(height, heldHeight, springSeconds, 17, 22);
    // Let the shape catch up quickly and relax more slowly when the finger slows down.
    const extending = stretchTarget > flex.value;
    stepSpring(flex, stretchTarget, springSeconds, extending ? 20 : 9, extending ? 27 : 13);
    const squeeze = Math.max(-.3, Math.min(1, brake.value));
    const stretch = Math.max(0, flex.value) * (1 - .68 * Math.max(0, squeeze));

    const moving = Boolean(press.entry) || Math.abs(press.speed) > .015 || Math.abs(press.momentum) > .015 ||
      Math.abs(position.value - target) > .15 || Math.abs(position.velocity) > 2 ||
      Math.abs(width.value - heldWidth) > .001 || Math.abs(height.value - heldHeight) > .001 ||
      Math.abs(width.velocity) > .025 || Math.abs(height.velocity) > .025 ||
      Math.abs(flex.value) > .001 || Math.abs(flex.velocity) > .025 ||
      Math.abs(brake.value) > .003 || Math.abs(brake.velocity) > .07;
    press.time = moving ? Math.max(time, press.time ?? time) : null;
    positionWithOvershoot(tab, moving ? position.value : target);
    indicator.style.setProperty('--nav-scale', moving
      ? `scale(${width.value * (1 + .16 * stretch - .19 * squeeze)}, ${height.value * (1 - .075 * stretch + .21 * squeeze)})`
      : `scale(${heldWidth}, ${heldHeight})`);
    return moving;
  }

  function finishPress(commit) {
    if (!press) return;
    const { tab, id, held, target: left, timer } = press;
    const from = held ? readIndicator() : null;
    if (from) {
      from.flex = press.flex.value;
      from.lensScale = press.height.value;
      from.lensMotion = press.lensMotion;
      from.velocity = commit ? press.position.velocity : 0;
    }
    clearTimeout(timer);
    press = null;
    if (!commit && tab.hasPointerCapture(id)) tab.releasePointerCapture(id);
    delete indicator.dataset.navHeld;
    if (!held) {
      schedule();
      return;
    }
    skipClick = true;
    if (!reducedMotion.matches) wakeBar();
    const target = commit ? nearestTab(left) : activeTab();
    setActive(target, { from, source: commit ? 'drag' : undefined });
  }

  bar.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    skipClick = false;
    const tab = event.target.closest(itemSelector);
    if (press || !tabs.includes(tab)) return;
    lastPointerType = event.pointerType;
    if (!draggable && !touchFeedback) return;
    tab.setPointerCapture(event.pointerId);
    press = {
      id: event.pointerId,
      tab,
      grabX: tab === activeTab() ? barLocalX(event.clientX) - tab.offsetLeft : tab.offsetWidth / 2,
      startX: event.clientX,
      startY: event.clientY,
      clientY: event.clientY,
      dragging: false,
      timer: draggable ? setTimeout(grip, liveGrip ? 85 : 105) : undefined,
    };
    if (!draggable) pulseBar(18, true);
    schedule();
  }, { signal });
  bar.addEventListener('pointermove', event => {
    if (event.pointerId !== press?.id) return;
    if (!draggable) return;
    if (!press.held && Math.hypot(event.clientX - press.startX, event.clientY - press.startY) < 3) return;
    if (!press.held) grip();
    press.clientX = event.clientX;
    press.clientY = event.clientY;
    if (Math.abs(press.clientX - press.startX) >= 3) {
      press.dragging = true;
      press.entry = null;
    }
    if (reducedMotion.matches) schedule();
    else wakeBar();
  }, { signal });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    bar.addEventListener(type, event => {
      if (event.pointerId !== press?.id) return;
      if (type === 'pointerup' && press.held) {
        press.clientX = event.clientX;
        press.clientY = event.clientY;
        trackGrip();
      }
      finishPress(type === 'pointerup');
    }, { signal });
  }
  bar.addEventListener('contextmenu', event => {
    if (press) event.preventDefault();
  }, { signal });
  window.addEventListener('blur', () => finishPress(false), { signal });
  for (const event of ['animationstart', 'animationend', 'animationcancel']) {
    indicator.addEventListener(event, schedule, { signal });
    backdrop?.addEventListener(event, schedule, { signal });
  }
  for (const event of ['transitionrun', 'transitionend', 'transitioncancel']) {
    bar.addEventListener(event, schedule, { signal });
    backdrop?.addEventListener(event, schedule, { signal });
  }
  backdrop?.addEventListener('load', schedule, { signal });
  window.addEventListener('resize', schedule, { passive: true, signal });
  window.addEventListener('scroll', event => {
    const target = event.target;
    if (target === window || target === document ||
        target.contains?.(bar) || target.contains?.(backdrop ?? null)) schedule();
  }, { capture: true, passive: true, signal });
  if (scrollSource) {
    const options = { passive: true, signal };
    scrollSource.addEventListener('scroll', trackScroll, options);
    scrollSource.addEventListener('touchmove', () => {
      touchScrolling = true;
      trackScroll();
    }, options);
    for (const event of ['touchend', 'touchcancel']) {
      scrollSource.addEventListener(event, () => {
        touchScrolling = false;
        scrollSampleUntil = performance.now() + 180;
        trackScroll();
      }, options);
    }
  }
  window.visualViewport?.addEventListener('resize', schedule, { passive: true, signal });
  window.visualViewport?.addEventListener('scroll', schedule, { passive: true, signal });
  contrast.addEventListener('change', schedule, { signal });
  bar.addEventListener('cg-glass-change', schedule, { signal });
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) {
      movement = null;
      glow = glowUntil = 0;
      glowTime = null;
      indicator.style.removeProperty('--nav-scale');
      barSpring.value = 0;
      barSpring.velocity = 0;
      barShift.value = 0;
      barShift.velocity = 0;
      verticalShift.value = verticalShift.velocity = 0;
      barTime = null;
    } else if (press?.held) {
      wakeBar();
    }
    schedule();
  }, { signal });
  resize.observe(bar);
  if (lens) {
    resize.observe(backdrop);
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-cg-glass-level'],
    });
    theme.observe(backdrop, { attributes: true, attributeFilter: ['class', 'style'] });
    canvas.addEventListener('webglcontextlost', schedule, { signal });
    document.fonts?.addEventListener('loadingdone', () => {
      lens.invalidateInk();
      schedule();
    }, { signal });
  }
  function updateItems() {
    const visible = items.filter(item => !item.hidden);
    if (!visible.length) return;
    finishPress(false);
    tabs = visible;
    movement = null;
    indicator.style.removeProperty('--nav-scale');
    bar.style.setProperty('--nav-natural-width', `${tabs.length * itemWidth + outerSpacing}px`);
    setActive(activeTab());
  }
  const visibility = new MutationObserver(updateItems);
  for (const item of items) visibility.observe(item, { attributeFilter: ['hidden'] });
  updateItems();

  return () => {
    lifetime.abort();
    leaveGroup?.();
    clearGlassShadow(bar);
    visibility.disconnect();
    cancelAnimationFrame(scrollFrame);
    if (press) {
      clearTimeout(press.timer);
      if (press.tab.hasPointerCapture(press.id)) press.tab.releasePointerCapture(press.id);
    }
    cancelAnimationFrame(frame);
    resize.disconnect();
    theme.disconnect();
    lens?.destroy({ loseContext: !renderCanvas });
    bar.removeAttribute('data-nav-drag');
    bar.removeAttribute('data-glass-renderer');
    bar.removeAttribute('data-glass-content');
    bar.style.removeProperty('--nav-bar-scale');
    bar.style.removeProperty('--nav-interaction-glow');
    delete indicator.dataset.navHeld;
    indicator.style.removeProperty('--nav-scale');
    delete indicator.dataset.navMoving;
    canvas.remove();
  };
}
