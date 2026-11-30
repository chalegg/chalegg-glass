import { mountNavigationBar } from '../src/index.js';

const rail = document.querySelector('[data-navigation-bar]');
const scene = document.querySelector('#scene');
const wallpaper = document.querySelector('#wallpaper');
const themeToggle = document.querySelector('#theme-toggle');

mountNavigationBar(rail, { backdrop: wallpaper, scrollSource: scene });

themeToggle.addEventListener('click', () => {
  const light = document.documentElement.dataset.theme !== 'light';
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  themeToggle.setAttribute('aria-pressed', String(light));
});
