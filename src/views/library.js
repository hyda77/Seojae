import { h, fmtDate, LANGS, toast, confirmButton, pickFiles } from '../util.js';
import { listDocs, deleteDoc, segsOfDoc } from '../store.js';
import { ingestFile, ingestImages, SUPPORTED_HELP } from '../ingest.js';

export function renderLibrary(root) {
  const status = h('div', { class: 'status', role: 'status', 'aria-live': 'polite' });
  const bar = h('div', { class: 'bar', hidden: true }, h('i'));
  const list = h('div', { class: 'list' });

  async function upload(files) {
    if (!files.length) return;
    navigator.storage?.persist?.();
    let last = null;
    for (const f of files) {
      try {
        status.textContent = `${f.name} 읽는 중…`; bar.hidden = false;
        last = await ingestFile(f, { onProgress: (n, t) => { status.textContent = `${f.name} 읽는 중 ${n} / ${t}쪽`; bar.firstChild.style.width = (n / t * 100) + '%'; } });
      } catch (e) { toast(e.message || '파일을 읽지 못했습니다.', 6000); }
    }
    bar.hidden = true; status.textContent = '';
    if (last && files.length === 1) { location.hash = '#/doc/' + last.id; return; }
    draw();
  }
  async function camera() {
    const files = await pickFiles({ accept: 'image/*', capture: 'environment' });
    if (!files.length) return;
    status.textContent = '사진 저장 중…';
    const d = await ingestImages(files);
    location.hash = '#/doc/' + d.id;
  }

  root.append(
    h('div', { class: 'head' }, h('div', {}, h('h1', { text: '문헌' }), h('div', { class: 'sub', text: '번역할 PDF, Word, 텍스트, 사진을 올립니다.' }))),
    h('div', { class: 'btns', style: 'margin-bottom:10px' },
      h('button', { class: 'btn primary', type: 'button', onclick: async () => upload(await pickFiles({ accept: '.pdf,.docx,.txt,.md,.text,.srt,.csv,image/*,application/pdf', multiple: true })) }, '파일 올리기'),
      h('button', { class: 'btn', type: 'button', onclick: camera }, '카메라로 찍기')),
    h('div', { class: 'hint', text: SUPPORTED_HELP }), bar, status, h('div', { style: 'height:8px' }), list
  );

  async function draw() {
    const docs = await listDocs('work');
    list.textContent = '';
    if (!docs.length) {
      list.append(h('div', { class: 'empty' }, h('h3', { text: '아직 올린 문헌이 없습니다' }),
        '위의 "파일 올리기"로 PDF나 Word 파일을 올리거나, 카메라로 책 쪽을 찍어 보세요. 스캔본이나 사진은 글자를 읽어 낸 뒤 번역합니다.'));
      return;
    }
    for (const d of docs) {
      const segs = await segsOfDoc(d.id);
      const done = segs.filter(s => s.state === 'done').length;
      list.append(h('div', { class: 'card item' },
        h('h3', { text: d.title }),
        h('p', { text: [d.author, d.genre].filter(Boolean).join(' · ') }),
        h('div', { class: 'meta' },
          h('span', { class: 'chip', text: LANGS[d.lang] || '언어 미정' }),
          h('span', { class: 'chip', text: d.pageCount + (d.source === 'text' ? '구간' : '쪽') }),
          h('span', { class: 'chip ' + (done ? 'ok' : ''), text: done ? `번역 ${done}구절` : '번역 전' }),
          h('span', { class: 'chip', text: fmtDate(d.updatedAt || d.createdAt) })),
        h('div', { class: 'btns' },
          h('a', { class: 'btn primary', href: '#/doc/' + d.id, style: 'text-decoration:none;display:inline-flex;align-items:center' }, '열기'),
          confirmButton('삭제', '정말 삭제', async () => { await deleteDoc(d.id); draw(); }))));
    }
  }
  draw();
}
