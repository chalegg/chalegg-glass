// Brighten the sampled and refracted pixels. No separate white overlay.
export function createGlassPulse(reducedMotion) {
  let contact;
  return {
    start(x, y) {
      contact = { x, y, time: performance.now() };
    },
    sample(box, now = performance.now()) {
      if (!contact) return;
      const reduced = reducedMotion.matches;
      const progress = Math.max(0, (now - contact.time) / (reduced ? 180 : 535));
      if (progress >= 1 || !box.width || !box.height) {
        contact = undefined;
        return;
      }
      const clamp = n => Math.max(0, Math.min(1, n));
      return {
        x: clamp((contact.x - box.left) / box.width), y: clamp((contact.y - box.top) / box.height),
        progress, spread: reduced ? .52 : 1,
      };
    },
  };
}
