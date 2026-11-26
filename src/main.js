import './style.css';
import { registerSW } from 'virtual:pwa-register';
import { h } from './util.js';
import { job, bus, stopJob } from './job.js';
import { renderLibrary } from './views/library.js';
import { renderDoc } from './views/doc.js';
import { renderRefs } from './views/refs.js';
import { renderGlossary } from './views/glossary.js';
import { renderSettings } from './views/settings.js';

registerSW({ immediate: true });

const app = document.getElementById('app');
const main = h('main', { id: 'main' });
const banner = h('div', { id: 'jobbar', hidden: true });
const nav = h('nav', { class: 'bottomnav', 'aria-label': '메뉴' });
app.append(banner, main, nav);

const TABS = [
  ['library', '문헌'], ['refs', '참고 문헌'], ['glossary', '용어집'], ['settings', '설정']
];
let cleanup = null;

function route() {
  const [, view = 'library', arg] = location.hash.split('/');
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  main.textContent = ''; window.scrollTo(0, 0);
  const active = view === 'doc' ? 'library' : view;
  nav.textContent = '';
  for (const [k, label] of TABS) nav.append(h('a', { href: '#/' + k, class: k === active ? 'on' : '', 'aria-current': k === active ? 'page' : null }, label));
  const fn = { library: renderLibrary, doc: renderDoc, refs: renderRefs, glossary: renderGlossary, settings: renderSettings }[view] || renderLibrary;
  cleanup = fn(main, arg) || null;
}
window.addEventListener('hashchange', route);
route();

function drawBanner() {
  banner.hidden = !job.running;
  if (!job.running) return;
  banner.textContent = '';
  banner.append(
    h('span', {}, `번역 중 · ${job.label || ''} (${job.done} / ${job.total}쪽)`),
    h('button', { class: 'btn small', onclick: stopJob, type: 'button' }, '중지')
  );
}
for (const t of ['start', 'progress', 'end']) bus.addEventListener(t, drawBanner);
