import { h, toast, download } from '../util.js';
import { getKV, setKV } from '../store.js';
import { DEFAULTS, FORMATS, LAYOUTS, LAYERS, disabledLayers, layoutApplies, collect, toMarkdown, toText, toCsv, toPrintNode, toDocx } from '../export.js';

const MIME = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', md: 'text/markdown', txt: 'text/plain', csv: 'text/csv' };
let openNow = null;

export async function openExport(doc, curPage) {
  if (openNow) openNow.close();
  const saved = (await getKV('exportOpts')) || {};
  const o = { ...DEFAULTS, ...saved, layers: { ...DEFAULTS.layers, ...(saved.layers || {}) } };
  o.from = Math.min(Math.max(saved.from || 1, 1), doc.pageCount);
  o.to = Math.min(Math.max(saved.to || doc.pageCount, o.from), doc.pageCount);
  const unit = doc.source === 'text' ? '구간' : '쪽';
  const opener = document.activeElement;

  const body = h('div', { class: 'sheet-body', style: 'gap:14px' });
  const closeBtn = h('button', { class: 'btn small', type: 'button' }, '닫기');
  const sheet = h('div', { class: 'sheet tall', role: 'dialog', 'aria-modal': 'true', 'aria-label': '번역 내보내기' },
    h('div', { class: 'sheet-head' }, h('div', { class: 'sheet-word', style: 'font-size:1.15rem', text: '번역 내보내기' }), closeBtn), body);
  const overlay = h('div', { class: 'sheet-overlay' }, sheet);
  const prevOverflow = document.body.style.overflow;
  function close() { overlay.remove(); document.body.style.overflow = prevOverflow; document.removeEventListener('keydown', onKey); openNow = null; opener?.focus?.(); }
  const onKey = e => { if (e.key === 'Escape') close(); };
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  document.addEventListener('keydown', onKey);
  document.body.style.overflow = 'hidden';
  document.body.append(overlay); closeBtn.focus();
  openNow = { close };

  const persist = () => setKV('exportOpts', o);
  const group = (label, ...kids) => h('div', { class: 'xgroup' }, h('div', { class: 'xlabel', text: label }), ...kids);
  const pills = (items, cur, set) => h('div', { class: 'pills', style: 'margin:0' }, items.map(([k, label]) => h('button', { class: 'pill' + (cur === k ? ' on' : ''), type: 'button', 'aria-pressed': String(cur === k), onclick: () => { set(k); persist(); draw(); } }, label)));
  const count = h('div', { class: 'hint', 'aria-live': 'polite' });

  async function updateCount() {
    const { done, total } = await collect(doc, o, curPage);
    count.textContent = done ? `번역을 마친 ${done}구절을 내보냅니다.` + (total > done ? ` (번역 전 ${total - done}구절은 빠집니다.)` : '') : '내보낼 번역이 없습니다. 먼저 번역을 해 주세요.';
    count.dataset.done = String(done);
    for (const b of sheet.querySelectorAll('[data-needs]')) b.disabled = !done;
  }

  async function build() {
    const { groups, done } = await collect(doc, o, curPage);
    if (!done) throw new Error('내보낼 번역이 없습니다.');
    return groups;
  }
  const fileName = ext => (doc.title || '번역').replace(/[\\/:*?"<>|]/g, '_') + (o.scope === 'page' ? `_${curPage}${unit}` : o.scope === 'range' ? `_${o.from}-${o.to}${unit}` : '') + '.' + ext;
  async function makeFile() {
    const groups = await build();
    let data;
    if (o.format === 'docx') data = await toDocx(doc, groups, o);
    else if (o.format === 'md') data = toMarkdown(doc, groups, o);
    else if (o.format === 'txt') data = toText(doc, groups, o);
    else data = toCsv(doc, groups, o);
    return new File([data], fileName(o.format), { type: MIME[o.format] });
  }
  async function act(fn, btn) {
    const label = btn.textContent; btn.disabled = true; btn.textContent = '만드는 중…';
    try { await fn(); } catch (e) { toast(e.message || '파일을 만들지 못했습니다.', 6000); }
    btn.disabled = false; btn.textContent = label;
  }

  async function doDownload(btn) {
    await persist();
    if (o.format === 'pdf') {
      const groups = await build();
      document.getElementById('printroot')?.remove();
      const root = h('div', { id: 'printroot' }, toPrintNode(doc, groups, o));
      document.body.append(root);
      const cleanup = () => { root.remove(); window.removeEventListener('afterprint', cleanup); };
      window.addEventListener('afterprint', cleanup);
      toast('인쇄 화면에서 "PDF로 저장"을 고르세요.', 5000);
      setTimeout(() => window.print(), 300);
      return;
    }
    const f = await makeFile();
    download(f.name, f, f.type);
    toast('내려받았습니다: ' + f.name, 4000);
  }
  async function doShare() {
    await persist();
    const f = await makeFile();
    try { await navigator.share({ files: [f], title: doc.title }); }
    catch (e) { if (e.name !== 'AbortError') { download(f.name, f, f.type); toast('공유하지 못해 내려받았습니다.', 4000); } }
  }
  async function doCopy() {
    const groups = await build();
    const t = groups.flatMap(g => g.items.map(s => s.natural)).join('\n\n');
    try { await navigator.clipboard.writeText(t); toast('번역문을 복사했습니다.'); } catch { toast('복사하지 못했습니다.'); }
  }
  const canShareFiles = () => { try { return !!navigator.canShare?.({ files: [new File(['x'], 'x.txt', { type: 'text/plain' })] }); } catch { return false; } };

  function draw() {
    body.textContent = '';
    body.append(group('형식', pills(FORMATS, o.format, k => (o.format = k))));
    if (layoutApplies(o.format)) body.append(group('배치', pills(LAYOUTS, o.layout, k => (o.layout = k))));
    const range = h('div', { class: 'pills', style: 'margin:0;align-items:center' });
    range.append(...[['all', '전체'], ['page', `이 ${unit}(${curPage})`], ['range', `${unit} 범위`]].map(([k, label]) => h('button', { class: 'pill' + (o.scope === k ? ' on' : ''), type: 'button', 'aria-pressed': String(o.scope === k), onclick: () => { o.scope = k; persist(); draw(); } }, label)));
    const scopeBox = [range];
    if (o.scope === 'range') {
      const num = (key, label) => h('label', { class: 'f', style: 'flex:1' }, label, h('input', { type: 'number', min: 1, max: doc.pageCount, value: o[key], 'aria-label': label, onchange: e => { o[key] = Math.min(Math.max(Number(e.target.value) || 1, 1), doc.pageCount); persist(); updateCount(); } }));
      scopeBox.push(h('div', { style: 'display:flex;gap:10px;margin-top:8px' }, num('from', '시작'), num('to', '끝')));
    }
    body.append(group('범위', ...scopeBox));
    const off = disabledLayers(o.format, o.layout);
    const boxes = LAYERS.filter(([k]) => !(o.format !== 'csv' && o.layout === 'prose' && k === 'src' && false)).map(([k, label]) => {
      const dis = off.includes(k);
      const cb = h('input', { type: 'checkbox', id: 'x-' + k, disabled: dis }); cb.checked = !dis && !!o.layers[k];
      cb.addEventListener('change', () => { o.layers[k] = cb.checked; persist(); });
      return h('label', { class: 'xcheck' + (dis ? ' off' : ''), for: 'x-' + k }, cb, label);
    });
    body.append(group('포함할 줄', h('div', { class: 'xchecks' }, boxes)));
    if (o.format !== 'csv') {
      const rl = h('input', { type: 'checkbox', id: 'x-reflist' }); rl.checked = !!o.refList;
      rl.addEventListener('change', () => { o.refList = rl.checked; persist(); });
      body.append(h('label', { class: 'xcheck', for: 'x-reflist' }, rl, '끝에 참고한 문헌 목록 붙이기'));
    }
    if (o.format === 'pdf') body.append(h('div', { class: 'hint', text: 'PDF는 휴대폰의 인쇄 화면을 거칩니다. 인쇄 화면에서 "PDF로 저장"을 고르세요.' }));
    body.append(count);
    const btns = h('div', { class: 'btns' });
    const dl = h('button', { class: 'btn primary', type: 'button', 'data-needs': '1', onclick: e => act(() => doDownload(e.currentTarget), e.currentTarget) }, o.format === 'pdf' ? 'PDF로 저장(인쇄)' : '내려받기');
    btns.append(dl);
    if (o.format !== 'pdf' && canShareFiles()) btns.append(h('button', { class: 'btn', type: 'button', 'data-needs': '1', onclick: e => act(doShare, e.currentTarget) }, '공유'));
    btns.append(h('button', { class: 'btn', type: 'button', 'data-needs': '1', onclick: e => act(doCopy, e.currentTarget) }, '번역문 복사'));
    body.append(btns);
    updateCount();
  }
  draw();
}
