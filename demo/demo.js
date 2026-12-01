import { mountExpandableNavigation, mountNavigationBar } from '../src/index.js';

const rail = document.querySelector('.main-rail');
const scene = document.querySelector('#scene');
const themeToggle = document.querySelector('#theme-toggle');

mountNavigationBar(rail, { scrollSource: scene });
mountExpandableNavigation(document.querySelector('.compact-demo'));

themeToggle.addEventListener('click', () => {
  const light = document.documentElement.dataset.theme !== 'light';
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  themeToggle.setAttribute('aria-pressed', String(light));
});
