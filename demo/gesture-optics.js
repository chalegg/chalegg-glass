import { mountGlassIconButton, mountGlassMenu, mountGlassToolbar } from '../src/index.js';
const stage = document.querySelector('#stage');
const scene = document.querySelector('#scene');
const modes = { soft: ['#20152b', '#6352ab', '#36285c'], blue: ['#111b3f','#3c6ccf','#263462'], warm: ['#371833','#c66f77','#6c395d'] };
let mode = 'soft';
let revision = 0;
function paint() {
  const box = stage.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio, 1.5);
  scene.width = Math.round(box.width * dpr); scene.height = Math.round(box.height * dpr);
  const ctx = scene.getContext('2d');
  const bg = ctx.createLinearGradient(0, 0, scene.width, scene.height);
  modes[mode].forEach((color, i) => bg.addColorStop(i / 2, color));
  ctx.fillStyle = bg; ctx.fillRect(0, 0, scene.width, scene.height);
  ctx.strokeStyle = '#d0b4ff28'; ctx.lineWidth = 1.25 * dpr;
  for (let x = 0; x < scene.width + 100; x += 24 * dpr) {
    ctx.beginPath(); ctx.moveTo(x + scene.height * .38, 0); ctx.lineTo(x - scene.width * .36, scene.height); ctx.stroke();
  }
  scene.dataset.revision = String(++revision);
  scene.dispatchEvent(new Event('load'));
}
const root = new AbortController();
const layout = new ResizeObserver(paint);
layout.observe(stage); paint();
const anchor = document.querySelector('#anchor');
const menu = document.querySelector('#menu');
const opts = { backdrop: scene, backdropBounds: () => scene.getBoundingClientRect(), maxDpr: 1.5 };
const stop = [
  mountGlassIconButton(document.querySelector('#round'), opts),
  mountGlassIconButton(anchor, opts),
  mountGlassToolbar(document.querySelector('#toolbar'), opts),
  mountGlassMenu(anchor, menu, { ...opts, shape: 'rounded-rectangle', radius: 17, corner: 'top-right' }),
];
menu.addEventListener('click', event => {
  const option = event.target.closest('button[data-color]');
  if (!option) return;
  mode = option.dataset.color;
  document.querySelector('#mode').textContent = '当前灯光：' + option.textContent;
  paint();
}, { signal: root.signal });
window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  root.abort(); layout.disconnect(); stop.reverse().forEach(dispose => dispose());
});
