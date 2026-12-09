import { mountNavigationBar, resolveNavigationBackdrop } from './navigation-bar.js';
import { createRoundLens } from './round-lens.js';
import { glassRadius, observeGlassSettings } from './glass-settings.js';

export function mountExpandableNavigation(nav, options = {}) {
  const rail = nav.querySelector('[data-navigation-bar]');
  const { backdrop = resolveNavigationBackdrop(rail), backdropBounds } = options;
  const sheet = nav.querySelector('.cg-flyout-sheet');
  const scrim = nav.querySelector('.cg-flyout-scrim');
  const tabs = [...rail.querySelectorAll('[role="tab"]')];
  const canvas = document.createElement('canvas');
  canvas.className = 'cg-flyout-sheet-glass';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.visibility = 'hidden';
  sheet.prepend(canvas);
  const lens = backdrop && createRoundLens(canvas, backdrop, { backdropBounds });

  const lifetime = new AbortController();
  const { signal } = lifetime;
  const contrast = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const resize = new ResizeObserver(layout);
  const theme = new MutationObserver(schedule);
  let openTab = null;
  let panelAnimation;
  let timer;
  let frame = 0;

  const unmountRail = mountNavigationBar(rail, {
    backdrop,
    backdropBounds,
    selectOnHover: true,
    onActivate(tab, source, pointerType) {
      const toggle = source === 'click' && (pointerType === 'touch' || rail.dataset.navInput === 'touch') && tab === openTab;
      setOpen(toggle ? null : tab);
    },
  });

  function render() {
    frame = 0;
    const transitioning = sheet.getAnimations().some(animation => animation.playState === 'running');
    const visible = (openTab || transitioning) && !contrast.matches;
    const dark = nav.closest('[data-theme]')?.dataset.theme === 'dark';
    let rendered = false;
    if (visible && lens) {
      const style = getComputedStyle(sheet);
      const radius = Math.max(0, glassRadius(sheet, parseFloat(style.borderTopLeftRadius)) - parseFloat(style.borderTopWidth));
      rendered = lens.draw(dark, radius);
    }
    canvas.style.visibility = rendered ? 'visible' : 'hidden';
    sheet.toggleAttribute('data-glass-renderer', rendered);
    if (visible && (transitioning || backdrop?.getAnimations().some(animation => animation.playState === 'running'))) schedule();
  }

  function schedule() {
    if (!frame && !signal.aborted) frame = requestAnimationFrame(render);
  }

  function layout() {
    if (!nav.getClientRects().length) return;
    const viewport = window.visualViewport;
    const bottom = (viewport?.height ?? window.innerHeight) + (viewport?.offsetTop ?? 0);
    const available = bottom - nav.getBoundingClientRect().bottom - 20;
    nav.style.setProperty('--cg-flyout-available-height', `${Math.max(0, available)}px`);
    schedule();
  }

  function setOpen(tab) {
    clearTimeout(timer);
    const panel = tab && document.getElementById(tab.getAttribute('aria-controls'));
    const next = sheet.contains(panel) ? tab : null;
    if (next === openTab) return;
    openTab = next;
    sheet.inert = !openTab;
    if (openTab) {
      sheet.removeAttribute('aria-hidden');
      panelAnimation?.cancel();
      if (!reducedMotion.matches) {
        panelAnimation = panel.animate([{ opacity: .35, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }],
          { duration: 220, easing: 'cubic-bezier(.22,.72,.25,1)' });
      }
      sheet.querySelector('.cg-flyout-scroll').scrollTop = 0;
    } else {
      sheet.setAttribute('aria-hidden', 'true');
    }
    sheet.toggleAttribute('data-open', Boolean(openTab));
    scrim.toggleAttribute('data-open', Boolean(openTab));
    layout();
  }

  function delayClose(event) {
    if (rail.dataset.navInput === 'touch' || event.pointerType !== 'mouse' ||
        rail.querySelector('[data-nav-held]')) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!sheet.contains(document.activeElement)) setOpen(null);
    }, 145);
  }

  for (const element of [rail, sheet]) {
    element.addEventListener('pointerenter', () => clearTimeout(timer), { signal });
    element.addEventListener('pointerleave', delayClose, { signal });
  }
  nav.addEventListener('focusout', event => {
    if (event.relatedTarget && !nav.contains(event.relatedTarget) && !rail.matches(':hover') && !sheet.matches(':hover')) setOpen(null);
  }, { signal });
  document.addEventListener('pointerdown', event => {
    if (!rail.contains(event.target) && !sheet.contains(event.target)) setOpen(null);
  }, { signal });
  nav.addEventListener('keydown', event => {
    if (event.key === 'Escape' && openTab) {
      event.preventDefault();
      openTab.focus({ preventScroll: true });
      setOpen(null);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const fromTab = tabs.includes(event.target);
    const fromPanel = sheet.contains(event.target);
    if (!fromTab && !fromPanel) return;
    if (fromTab && openTab !== event.target) event.target.click();
    if (!openTab) return;
    const panel = document.getElementById(openTab.getAttribute('aria-controls'));
    const links = [...panel.querySelectorAll('a[href], button:not([disabled])')];
    if (!links.length && fromPanel) return;
    event.preventDefault();
    event.stopPropagation();
    if (!links.length) {
      if (panel.tabIndex >= 0) panel.focus();
      return;
    }
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const index = fromTab ? (step === 1 ? 0 : links.length - 1)
      : (links.indexOf(event.target) + step + links.length) % links.length;
    links[index]?.focus();
  }, { signal, capture: true });
  sheet.addEventListener('click', event => {
    if (event.target.closest('a[href]')) setOpen(null);
  }, { signal });

  for (const event of ['transitionrun', 'transitionend', 'transitioncancel']) sheet.addEventListener(event, schedule, { signal });
  for (const event of ['load', 'animationstart', 'animationend', 'animationcancel', 'transitionrun', 'transitionend', 'transitioncancel']) {
    backdrop?.addEventListener(event, schedule, { signal });
  }
  canvas.addEventListener('webglcontextlost', schedule, { signal });
  window.addEventListener('scroll', layout, { capture: true, passive: true, signal });
  window.addEventListener('resize', layout, { passive: true, signal });
  window.visualViewport?.addEventListener('resize', layout, { signal });
  contrast.addEventListener('change', schedule, { signal });
  sheet.addEventListener('cg-glass-change', schedule, { signal });
  reducedMotion.addEventListener('change', () => panelAnimation?.cancel(), { signal });
  observeGlassSettings(theme, nav.closest('[data-theme]') || document.documentElement);
  resize.observe(rail);
  resize.observe(sheet);
  if (backdrop) {
    resize.observe(backdrop);
    theme.observe(backdrop, { attributes: true, attributeFilter: ['class', 'style'] });
  }
  layout();

  return () => {
    setOpen(null);
    lifetime.abort();
    unmountRail();
    panelAnimation?.cancel();
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    resize.disconnect();
    theme.disconnect();
    lens?.destroy();
    nav.style.removeProperty('--cg-flyout-available-height');
    sheet.removeAttribute('data-glass-renderer');
    canvas.remove();
  };
}
