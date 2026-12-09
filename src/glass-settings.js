import { clearGlassShadow } from './glass-shadow.js';

export function resolveGlassBackdrop(element) {
  const id = element.closest('[data-cg-backdrop]')?.getAttribute('data-cg-backdrop');
  return id ? element.ownerDocument.getElementById(id) : null;
}

export function readGlassSettings() {
  const value = Number(document.documentElement.dataset.cgGlassLevel);
  const level = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  return {
    blur: Math.min(1, level * 2),
    tint: Math.max(0, (level - 0.5) * 2),
  };
}

export function observeGlassSettings(observer, themeRoot) {
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-cg-glass-level', 'data-theme'],
  });
  if (themeRoot !== document.documentElement) {
    observer.observe(themeRoot, { attributes: true, attributeFilter: ['data-theme'] });
  }
}

const presets = {
  regular: [1, 1, 1, 1],
  clear: [.45, .20, 1, 1],
  tinted: [1, 1, 1, 1],
};
const profiles = new WeakMap();
const defaultProfile = { optics: presets.regular, tint: [0, 0, 0, 0], shadow: false };
const clamp = (value, fallback, max) => Number.isFinite(value) ? Math.max(0, Math.min(max, value)) : fallback;

export function configureGlass(element, {
  variant = 'regular', shape, radius = 20, tint, tintStrength,
  blur, transmission, refraction, highlight, shadow = 'none',
} = {}) {
  if (!Object.hasOwn(presets, variant)) throw new TypeError('Unknown glass variant');
  if (shape !== undefined && !['circle', 'capsule', 'rounded-rectangle'].includes(shape)) {
    throw new TypeError('Unknown glass shape');
  }
  const color = tint ?? (variant === 'tinted' ? '#478eff' : undefined);
  if (color !== undefined && (typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color))) {
    throw new TypeError('Glass tint uses #RRGGBB');
  }
  const preset = presets[variant];
  const optics = [
    clamp(blur, preset[0], 2), Number.isFinite(transmission) ? 1 - clamp(transmission, 0, 1) : preset[1],
    clamp(refraction, preset[2], 1.5), clamp(highlight, preset[3], 1.5),
  ];
  const colorStrength = clamp(tintStrength, .32, .8);
  profiles.set(element, {
    optics,
    tint: color ? [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255).concat(colorStrength) : defaultProfile.tint,
    shadow: shadow === 'adaptive',
  });
  if (shape) {
    const corner = shape === 'rounded-rectangle' ? `${clamp(radius, 20, 120)}px` : '999px';
    element.style.setProperty('--cg-glass-radius', corner);
  } else {
    element.style.removeProperty('--cg-glass-radius');
  }
  element.dataset.glassVariant = variant;
  if (shape) element.dataset.glassShape = shape;
  else delete element.dataset.glassShape;
  element.style.setProperty('--cg-glass-blur', `${8 * optics[0]}px`);
  if (color) element.style.setProperty('--cg-glass-tint', `color-mix(in srgb, ${color} ${colorStrength * 65}%, transparent)`);
  else if (variant === 'clear') element.style.setProperty('--cg-glass-tint', 'rgb(127 127 127 / .08)');
  else element.style.removeProperty('--cg-glass-tint');
  if (shadow !== 'adaptive') clearGlassShadow(element);
  element.dispatchEvent(new Event('cg-glass-change'));
}

export function readGlassProfile(element) {
  return profiles.get(element) ?? defaultProfile;
}

export function glassRadius(element, fallback) {
  const value = parseFloat(element.style.getPropertyValue('--cg-glass-radius'));
  return Number.isFinite(value) ? value : fallback;
}

export function setGlassUniforms(gl, uniforms, element) {
  const { blur, tint } = readGlassSettings();
  const profile = readGlassProfile(element);
  gl.uniform1f(uniforms.material_blur, blur);
  gl.uniform1f(uniforms.material_tint, tint);
  gl.uniform4fv(uniforms.profile, profile.optics);
  gl.uniform4fv(uniforms.profile_tint, profile.tint);
  return profile;
}
