import { mountDisplayCard } from './display-card.js';
import { configureGlass } from './glass-settings.js';
import { mountNavigationBar } from './navigation-bar.js';
import { mountRoundGlassButton } from './round-button.js';

export function mountGlassButton(button, options = {}) {
  const { shape = 'capsule' } = options;
  const addedClasses = ['cg-round', 'cg-glass-button'].filter(name => !button.classList.contains(name));
  const existingFace = button.querySelector('.cg-round-face');
  const face = existingFace ?? document.createElement('span');
  if (!existingFace) {
    face.className = 'cg-round-face';
    const content = document.createElement('span');
    content.className = 'cg-glass-button-content';
    content.append(...button.childNodes);
    face.append(content);
    button.append(face);
  }
  button.classList.add(...addedClasses);
  configureGlass(button, { ...options, shape });
  const dispose = mountRoundGlassButton(button, { ...options, draggable: options.draggable ?? shape === 'circle' });
  return () => {
    dispose();
    button.classList.remove(...addedClasses);
    if (!existingFace) button.replaceChildren(...face.querySelector('.cg-glass-button-content').childNodes);
  };
}

export function mountGlassIconButton(button, options = {}) {
  return mountGlassButton(button, { shape: 'circle', ...options });
}

export function mountGlassNavigation(bar, options = {}) {
  configureGlass(bar, options);
  return mountNavigationBar(bar, options);
}
export const mountGlassTabBar = mountGlassNavigation;

export function mountGlassFloatingPanel(panel, options = {}) {
  const alreadyStyled = panel.classList.contains('cg-glass-panel');
  const dispose = mountGlassCard(panel, options);
  panel.classList.add('cg-glass-panel');
  return () => {
    dispose();
    if (!alreadyStyled) panel.classList.remove('cg-glass-panel');
  };
}

export function mountGlassCard(panel, options = {}) {
  const alreadyStyled = panel.classList.contains('cg-display-card');
  panel.classList.add('cg-display-card');
  configureGlass(panel, options);
  const dispose = mountDisplayCard(panel, { interactive: true, draggable: true, ...options });
  return () => {
    dispose();
    if (!alreadyStyled) panel.classList.remove('cg-display-card');
  };
}

export function mountGlassToolbar(toolbar, options = {}) {
  const dispose = mountGlassFloatingPanel(toolbar, { shape: 'capsule', draggable: false, touchFeedback: true, opticalTarget: 'button:not(:disabled), [href]', ...options });
  const controller = new AbortController();
  const { signal } = controller;
  const priorRole = toolbar.getAttribute('role');
  const priorTabIndices = new Map();
  function items() {
    return [...toolbar.querySelectorAll('button:not(:disabled), [href]')];
  }
  function select(current, focus = false) {
    for (const item of items()) {
      if (!priorTabIndices.has(item)) priorTabIndices.set(item, item.getAttribute('tabindex'));
      item.tabIndex = item === current ? 0 : -1;
    }
    if (focus) current?.focus();
  }
  toolbar.setAttribute('role', 'toolbar');
  select(items()[0]);
  toolbar.addEventListener('focusin', ({ target }) => {
    if (items().includes(target)) select(target);
  }, { signal });
  toolbar.addEventListener('keydown', event => {
    const options = items();
    const index = options.indexOf(event.target);
    if (index < 0) return;
    const rtl = getComputedStyle(toolbar).direction === 'rtl' ? -1 : 1;
    const next = {
      ArrowRight: options[(index + rtl + options.length) % options.length],
      ArrowLeft: options[(index - rtl + options.length) % options.length],
      Home: options.at(0),
      End: options.at(-1),
    }[event.key];
    if (!next) return;
    event.preventDefault();
    select(next, true);
  }, { signal });
  return () => {
    controller.abort();
    for (const [item, value] of priorTabIndices) restoreAttribute(item, 'tabindex', value);
    restoreAttribute(toolbar, 'role', priorRole);
    dispose();
  };
}

export function restoreAttribute(element, name, value) {
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
}
