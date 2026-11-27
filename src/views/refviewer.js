import { h, toast } from '../util.js';
import { getDoc, getPage, getPara, listDocs } from '../store.js';
import { renderPage, normText } from '../ingest.js';

let current = null;

/* 본문에서 단락 위치를 찾아 [시작, 끝) 글자 번호를 돌려준다. 공백·문장부호 차이는 무시한다. */
function locate(text, para) {
  const map = [];
  let norm = '';
  for (let i = 0; i < text.length;) {
    const ch = String.fromCodePoint(text.codePointAt(i));
    const c = normText(ch);
    for (let k = 0; k < c.length; k++) map.push([i, i + ch.length]);
    norm += c;
    i += ch.length;
  }
  const target = normText(para);
  if (target.length < 8) return null;
  let from = norm.indexOf(target), to = from + target.length;
  if (from < 0 && target.length > 80) {
    const a = norm.indexOf(target.slice(0, 50));
    if (a >= 0) { const e = norm.indexOf(target.slice(-50), a); from = a; to = e >= 0 ? e + 50 : a + target.length; }
  }
  if (from < 0) return null;
  return [map[from][0], map[Math.min(to, map.length) - 1][1]];
}

export async function openRefViewer(cite) {
  if (current) current.close();
  let docId = cite.docId;
  if (!docId) docId = (await listDocs('ref')).find(r => r.title === cite.title)?.id;
  const doc = docId ? await getDoc(docId) : null;
  if (!doc) { toast('이 문헌은 자료실에서 지워졌거나 찾을 수 없습니다.', 4500); return; }

  const unit = doc.source === 'text' ? '구간' : '쪽';
  const anchor = cite.page;
  let paraText = cite.text || '';
  if (cite.n != null) paraText = (await getPara(docId, cite.n))?.text || paraText;
  let page = anchor;
  let tab = doc.source === 'pdf' ? 'image' : 'text';
  const opener = document.activeElement;

  const body = h('div', { class: 'sheet-body' });
  const pageLabel = h('div', { class: 'mid', style: 'flex:1;text-align:center;font-weight:500' });
  const closeBtn = h('button', { class: 'btn small', type: 'button' }, '닫기');
  const tabText = h('button', { class: 'btn', type: 'button', onclick: () => setTab('text') }, '본문 보기');
  const tabImg = h('button', { class: 'btn', type: 'button', onclick: () => setTab('image') }, '원본 쪽 보기');
  const canImage = doc.source === 'pdf' || doc.source === 'images';
  const sheet = h('div', { class: 'sheet tall', role: 'dialog', 'aria-modal': 'true', 'aria-label': `참고 문헌: ${doc.title}` },
    h('div', { class: 'sheet-head' },
      h('div', { style: 'min-width:0' }, h('div', { class: 'sheet-word', style: 'font-size:1.1rem', text: '《' + doc.title + '》' }), h('div', { class: 'sheet-ctx', text: [doc.author, doc.refKind].filter(Boolean).join(' · ') })),
      closeBtn),
    h('div', { style: 'display:flex;align-items:center;gap:8px;margin-bottom:10px' },
      h('button', { class: 'btn small', type: 'button', 'aria-label': '이전', onclick: () => go(page - 1) }, '◀'), pageLabel,
      h('button', { class: 'btn small', type: 'button', 'aria-label': '다음', onclick: () => go(page + 1) }, '▶')),
    canImage ? h('div', { class: 'tabs2' }, tabText, tabImg) : null,
    body);
  const overlay = h('div', { class: 'sheet-overlay' }, sheet);
  const prevOverflow = document.body.style.overflow;

  function close() {
    overlay.remove(); document.body.style.overflow = prevOverflow;
    document.removeEventListener('keydown', onKey); current = null; opener?.focus?.();
  }
  const onKey = e => { if (e.key === 'Escape') close(); };
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  document.addEventListener('keydown', onKey);
  document.body.style.overflow = 'hidden';
  document.body.append(overlay);
  closeBtn.focus();
  current = { close };

  function setTab(t) { tab = t; draw(); }
  function go(n) { page = Math.min(Math.max(n, 1), doc.pageCount); draw(); sheet.scrollTop = 0; }

  async function draw() {
    pageLabel.textContent = `${page} / ${doc.pageCount}${unit}` + (page === anchor ? ' · 참고한 쪽' : '');
    tabText.setAttribute('aria-pressed', String(tab === 'text')); tabImg.setAttribute('aria-pressed', String(tab === 'image'));
    body.textContent = '';
    const isAnchor = page === anchor && paraText;
    if (tab === 'image' && canImage) {
      const c = h('canvas', { class: 'pageimg', 'data-hl': '0' });
      const note = h('div', { class: 'hint' });
      body.append(c, note);
      try {
        const r = await renderPage(doc, page, c, Math.min(760, sheet.clientWidth - 40), isAnchor ? paraText : '');
        if (!r.ok) note.textContent = '이 쪽의 원본 이미지를 찾지 못했습니다. (백업으로 복원한 문헌은 원본 파일이 없습니다.)';
        else if (r.highlighted) { c.dataset.hl = '1'; note.textContent = '노란색이 참고한 대목입니다.'; }
        else if (isAnchor) note.textContent = doc.source === 'images' ? '사진 문헌은 원본 위에 표시하지 못합니다. "본문 보기"에서 참고한 대목을 확인하세요.' : '원본 위에서 대목의 위치를 찾지 못했습니다. "본문 보기"에서 확인하세요.';
      } catch (e) { note.textContent = e.message || '쪽을 그리지 못했습니다.'; }
      return;
    }
    const p = await getPage(doc.id, page);
    const text = p?.text || '';
    if (!text.trim()) { body.append(h('div', { class: 'hint', text: '이 쪽에는 읽은 글이 없습니다. 스캔본이라면 글자 읽기를 한 뒤 "다시 색인"을 눌러야 합니다.' })); return; }
    const span = isAnchor ? locate(text, paraText) : null;
    if (span) {
      const mark = h('mark', { class: 'hl' }, text.slice(span[0], span[1]));
      body.append(h('div', { class: 'reftext' }, text.slice(0, span[0]), mark, text.slice(span[1])));
      requestAnimationFrame(() => mark.scrollIntoView({ block: 'center' }));
    } else {
      body.append(h('div', { class: 'reftext' }, text));
      if (isAnchor) body.append(h('div', { class: 'hint', style: 'margin-top:8px', text: '이 쪽에서 참고한 단락의 위치를 찾지 못했습니다. 문헌을 다시 올렸거나 색인이 오래된 경우입니다. 참고한 단락은 다음과 같습니다.' }), h('div', { class: 'reftext' }, h('mark', { class: 'hl' }, paraText)));
    }
  }
  draw();
}
