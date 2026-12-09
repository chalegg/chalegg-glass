export function createGlassLightGroup({ reach = 84 } = {}) {
  const receivers = new Map();
  let current;

  return {
    subscribe(source, receive) {
      receivers.set(source, receive);
      return () => {
        receivers.delete(source);
        if (current?.source === source) {
          current = undefined;
          for (const callback of receivers.values()) callback(null);
        }
      };
    },
    publish(source, point, strength) {
      if (strength <= 0 && current?.source !== source) return;
      if (current?.source === source && current.point.x === point?.x && current.point.y === point.y && current.strength === strength) return;
      current = strength > 0 ? { source, point, strength, reach } : undefined;
      for (const [element, receive] of receivers) {
        if (element !== source) receive(current);
      }
    },
  };
}

export function glassLightAt(element, light) {
  if (!light || !element.getClientRects().length) return null;
  const { x, y } = light.point;
  const box = element.getBoundingClientRect();
  if (!box.width || !box.height) return null;
  const offsetX = Math.max(box.left - x, x - box.right, 0);
  const offsetY = Math.max(box.top - y, y - box.bottom, 0);
  const proximity = Math.max(0, 1 - Math.hypot(offsetX, offsetY) / light.reach);
  return {
    point: { x: (x - box.left) / box.width, y: (y - box.top) / box.height },
    strength: light.strength * proximity ** 2 * .47,
  };
}

// The first pixels stay close to the finger, then increasing resistance limits travel.
export function glassPull(offset, limit, response = 1) {
  return response * limit * Math.tanh(offset / 85);
}

export function setGlassPull(surface, dx, dy, lift = 1) {
  const x = glassPull(dx, 13, .6);
  const y = glassPull(dy, 13, .2);
  const stretch = glassPull(Math.abs(dx), .035, .6) - glassPull(Math.abs(dy), .035, .2);
  surface.style.setProperty('--cg-pull-x', `${x}px`);
  surface.style.setProperty('--cg-pull-y', `${y}px`);
  surface.style.setProperty('--cg-pull-scale', `${lift + stretch} ${lift - stretch}`);
  surface.setAttribute('data-glass-pulling', '');
}

export function releaseGlassPull(surface) {
  surface.removeAttribute('data-glass-pulling');
  for (const name of ['--cg-pull-x', '--cg-pull-y', '--cg-pull-scale']) surface.style.removeProperty(name);
}
