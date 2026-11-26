import { h, toast, confirmButton, download } from '../util.js';
import { listGlossary, putTerm, deleteTerm } from '../store.js';

export function renderGlossary(root) {
  const term = h('input', { type: 'text', id: 'gt', placeholder: '원어 (예: Higher Power)', autocomplete: 'off' });
  const ko = h('input', { type: 'text', id: 'gk', placeholder: '번역어 (예: higher power의 번역어)', autocomplete: 'off' });
  const note = h('input', { type: 'text', id: 'gn', placeholder: '메모 (선택)', autocomplete: 'off' });
  const bulk = h('textarea', { id: 'gb', style: 'min-height:110px;font-family:var(--sans);font-size:.88rem', placeholder: '한 줄에 하나씩: 원어, 번역어, 메모\nHigher Power, 위대한 힘, 12단계에서 쓰는 말' });
  const list = h('div', { class: 'list' });

  async function add(t, k, n) {
    t = t.trim(); k = k.trim();
    if (!t || !k) return false;
    await putTerm({ term: t, ko: k, note: (n || '').trim() });
    return true;
  }
  root.append(
    h('div', { class: 'head' }, h('div', {}, h('h1', { text: '용어집' }), h('div', { class: 'sub', text: '여기에 적은 번역어는 번역할 때 반드시 따릅니다. 책 한 권에서 같은 용어가 같게 나옵니다.' }))),
    h('div', { class: 'card stack' },
      h('label', { class: 'f', for: 'gt' }, '원어', term), h('label', { class: 'f', for: 'gk' }, '번역어', ko), h('label', { class: 'f', for: 'gn' }, '메모', note),
      h('div', { class: 'btns' }, h('button', { class: 'btn primary', type: 'button', onclick: async () => {
        if (await add(term.value, ko.value, note.value)) { term.value = ko.value = note.value = ''; draw(); } else toast('원어와 번역어를 모두 적어 주세요.');
      } }, '추가'))),
    h('details', { class: 'card', style: 'margin-top:12px' }, h('summary', {}, '여러 개 한꺼번에 넣기'),
      h('div', { class: 'stack', style: 'margin-top:10px' }, bulk,
        h('div', { class: 'btns' }, h('button', { class: 'btn', type: 'button', onclick: async () => {
          let c = 0;
          for (const line of bulk.value.split('\n')) { const [t, k, ...n] = line.split(/[,\t]/); if (await add(t || '', k || '', n.join(','))) c++; }
          bulk.value = ''; toast(c + '개를 넣었습니다.'); draw();
        } }, '넣기'),
          h('button', { class: 'btn', type: 'button', onclick: async () => download('용어집.csv', (await listGlossary()).map(g => [g.term, g.ko, g.note || ''].join(', ')).join('\n'), 'text/csv') }, '내려받기(.csv)')))),
    h('div', { style: 'height:14px' }), list);

  async function draw() {
    const items = await listGlossary();
    list.textContent = '';
    if (!items.length) { list.append(h('div', { class: 'empty' }, h('h3', { text: '용어집이 비어 있습니다' }), '자주 나오는 용어와 고정할 번역어를 적어 두세요.')); return; }
    for (const g of items) {
      list.append(h('div', { class: 'card', style: 'display:flex;justify-content:space-between;gap:10px;align-items:center' },
        h('div', { style: 'min-width:0' }, h('div', { style: 'font-family:var(--serif);font-weight:600;overflow-wrap:anywhere', text: g.term }),
          h('div', { text: g.ko, style: 'overflow-wrap:anywhere' }), g.note ? h('div', { class: 'hint', text: g.note }) : null),
        confirmButton('삭제', '확인', async () => { await deleteTerm(g.term); draw(); })));
    }
  }
  draw();
}
