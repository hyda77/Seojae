import { h } from '../util.js';
import { wordsOf, cleanWord, lookupWord, explainPhrase } from '../dict.js';
import { errorText } from '../claude.js';

let openSheet = null;

export function openWordSheet({ doc, seg, token }) {
  if (openSheet) openSheet.close();
  const lang = doc.lang && doc.lang !== 'auto' ? doc.lang : 'auto';
  const words = wordsOf(token.w);
  const multi = words.length > 1;
  const opener = document.activeElement;
  let ctl = null, current = null;

  const body = h('div', { class: 'sheet-body', 'aria-live': 'polite' });
  const closeBtn = h('button', { class: 'btn small', type: 'button', 'aria-label': '닫기' }, '닫기');
  const pills = h('div', { class: 'pills' });
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': '사전: ' + cleanWord(token.w) },
    h('div', { class: 'sheet-head' },
      h('div', { style: 'min-width:0' },
        h('div', { class: 'sheet-word', lang: lang === 'auto' ? null : lang, text: token.w }),
        h('div', { class: 'sheet-ctx', text: '이 문장에서: ' + token.g })),
      closeBtn),
    multi ? pills : null, body);
  const overlay = h('div', { class: 'sheet-overlay' }, sheet);
  const prevOverflow = document.body.style.overflow;

  function close() {
    ctl?.abort();
    overlay.remove(); document.body.style.overflow = prevOverflow;
    document.removeEventListener('keydown', onKey);
    openSheet = null; opener?.focus?.();
  }
  const onKey = e => { if (e.key === 'Escape') close(); };
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  document.addEventListener('keydown', onKey);
  document.body.style.overflow = 'hidden';
  document.body.append(overlay);
  closeBtn.focus();
  openSheet = { close };

  function drawPills() {
    if (!multi) return;
    pills.textContent = '';
    const items = [{ key: 'phrase', label: '구문 전체' }, ...words.map((w, i) => ({ key: 'w' + i, label: w }))];
    for (const it of items) pills.append(h('button', { class: 'pill' + (current === it.key ? ' on' : ''), type: 'button', 'aria-pressed': String(current === it.key), onclick: () => load(it.key) }, it.label));
  }

  async function load(key, force = false) {
    ctl?.abort(); ctl = new AbortController();
    const mine = ctl;
    current = key; drawPills();
    body.textContent = ''; body.append(h('div', { class: 'busy', text: key === 'phrase' ? '구문을 풀이하는 중…' : '사전을 찾는 중…' }));
    try {
      if (key === 'phrase') {
        const text = await explainPhrase(cleanWord(token.w), seg.src, token.g, lang, { signal: mine.signal });
        if (mine.signal.aborted) return;
        body.textContent = '';
        body.append(h('p', { class: 'sheet-text', text }), h('div', { class: 'hint', text: '문장 속 쓰임을 모델이 풀이한 것입니다. 사전 검색 결과가 아닙니다.' }));
      } else {
        const w = key === 'single' ? words[0] : words[Number(key.slice(1))];
        const e = await lookupWord(w, lang, { signal: mine.signal, force });
        if (mine.signal.aborted) return;
        renderEntry(w, e);
      }
    } catch (err) {
      if (mine.signal.aborted || err.code === 'cancelled') return;
      body.textContent = '';
      body.append(h('div', { class: 'err', text: errorText(err) }), h('button', { class: 'btn small', type: 'button', onclick: () => load(key, true) }, '다시 시도'));
    }
  }

  function renderEntry(w, e) {
    body.textContent = '';
    if (e.lemma && e.lemma.toLowerCase() !== w.toLowerCase()) body.append(h('div', { class: 'sheet-lemma' }, '기본형 ', h('b', { text: e.lemma })));
    for (const s of e.senses || []) {
      body.append(h('div', { class: 'pos', text: s.pos }), h('ol', { class: 'defs' }, (s.defs || []).map(d => h('li', { text: d }))));
    }
    if (!(e.senses || []).length) body.append(h('div', { class: 'hint', text: '찾은 뜻이 없습니다.' }));
    if (e.etymology) body.append(h('details', { class: 'ety', open: true }, h('summary', { text: '어원' }), h('p', { class: 'sheet-text', text: e.etymology })));
    if (e.note) body.append(h('p', { class: 'hint', text: e.note }));
    const src = e.source || {};
    body.append(h('div', { class: 'sheet-src' },
      src.kind === 'wiktionary'
        ? ['출처: ', ...src.titles.flatMap((t, i) => [i ? ', ' : '', h('a', { href: 'https://en.wiktionary.org/wiki/' + encodeURIComponent(t), target: '_blank', rel: 'noopener', text: 'Wiktionary “' + t + '”' })]), ' (CC BY-SA 4.0). 뜻풀이와 어원은 이를 바탕으로 한국어로 정리했습니다.']
        : '사전 검색 결과가 없어 모델의 지식으로 정리했습니다. 틀릴 수 있으니 어원은 특히 확인해 주세요.',
      ' ', h('button', { class: 'btn small', type: 'button', onclick: () => load(current, true) }, '다시 찾기')));
  }

  load(multi ? 'phrase' : 'single');
}
