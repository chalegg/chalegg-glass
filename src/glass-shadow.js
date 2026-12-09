const probes = new WeakMap();

export function clearGlassShadow(host) {
  const probe = probes.get(host);
  if (probe) {
    clearTimeout(probe.timer);
    probes.delete(host);
  }
  host.style.removeProperty('--cg-glass-shadow');
}

export function updateGlassShadow(host, source, crop, enabled) {
  if (!enabled) return;
  let probe = probes.get(host);
  if (!probe) {
    const canvas = document.createElement('canvas');
    canvas.width = 24;
    canvas.height = 24;
    probe = { context: canvas.getContext('2d', { willReadFrequently: true }), time: -Infinity };
    probes.set(host, probe);
  }
  if (!probe.context || probe.denied === source) return;
  probe.input = { source, crop };
  if (probe.timer !== undefined) return;
  const delay = 85 - (performance.now() - probe.time);
  if (delay > 0) probe.timer = setTimeout(() => sample(host, probe), delay);
  else sample(host, probe);
}

function sample(host, probe) {
  probe.time = performance.now();
  probe.timer = undefined;
  const { source, crop } = probe.input;
  const ctx = probe.context;
  const { width, height } = ctx.canvas;
  let pixels;
  try {
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(source, ...crop, 0, 0, width, height);
    pixels = ctx.getImageData(0, 0, width, height).data;
  } catch {
    probe.denied = source;
    ctx.canvas.width = width;
    host.style.removeProperty('--cg-glass-shadow');
    return;
  }
  const luma = i => (.2126 * pixels[i] + .7152 * pixels[i + 1] + .0722 * pixels[i + 2]) / 255;
  let contrast = 0;
  let edges = 0;
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const i = (y * width + x) * 4;
      const value = luma(i);
      contrast += Math.abs(value - luma(i + 4)) + Math.abs(value - luma(i + width * 4));
      edges += 2;
    }
  }
  const strength = Math.min(.17, Math.max(0, (contrast / edges - .025) * 1.4));
  const value = strength > .004 ? `0 3px 11px rgb(0 0 0 / ${strength.toFixed(3)})` : 'none';
  if (host.style.getPropertyValue('--cg-glass-shadow') !== value) {
    host.style.setProperty('--cg-glass-shadow', value);
  }
}
