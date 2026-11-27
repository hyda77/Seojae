import { h, LANGS, toast, confirmButton, pickFiles, fmtDate } from '../util.js';
import { listDocs, deleteDoc, putDoc } from '../store.js';
import { ingestFile } from '../ingest.js';
import { indexRef } from '../job.js';
import { searchRefs } from '../translate.js';
import { openRefViewer } from './refviewer.js';
import { errorText } from '../claude.js';

const KINDS = ['사전·용어집', '주석·해설서', '논문·연구서', '기존 번역본', '기타'];

export function renderRefs(root) {
  const status = h('div', { class: 'status', role: 'status', 'aria-live': 'polite' });
  const bar = h('div', { class: 'bar', hidden: true }, h('i'));
  const kind = h('select', { id: 'rk' }, KINDS.map(k => h('option', { text: k })));
  const author = h('input', { type: 'text', id: 'ra', placeholder: '저자·출처 (선택)', 'aria-label': '저자·출처' });
  const list = h('div', { class: 'list' });
  const results = h('div', { class: 'list' });
  const q = h('input', { type: 'text', id: 'rq', placeholder: '참고 문헌에서 찾기 (예: sobriety, 단주)', 'aria-label': '참고 문헌 검색' });

  async function upload(files) {
    if (!files.length) return;
    navigator.storage?.persist?.();
    for (const f of files) {
      let doc;
      try {
        status.textContent = `${f.name} 읽는 중…`; bar.hidden = false;
        doc = await ingestFile(f, { kind: 'ref', onProgress: (n, t) => { bar.firstChild.style.width = (n / t * 100) + '%'; status.textContent = `${f.name} 읽는 중 ${n} / ${t}쪽`; } });
        doc.author = author.value.trim(); doc.refKind = kind.value; await putDoc(doc);
        const r = await indexRef(doc.id, { onProgress: m => { status.textContent = `${f.name} — ${m}`; } });
        if (r.skipped) toast(`${r.skipped}쪽은 글자를 읽어야 합니다. API 키를 넣은 뒤 "다시 색인"을 눌러 주세요.`, 7000);
      } catch (e) { toast(errorText(e) !== '문제가 생겼습니다.' ? errorText(e) : (e.message || '저장하지 못했습니다.'), 7000); }
    }
    bar.hidden = true; status.textContent = ''; draw();
  }

  root.append(
    h('div', { class: 'head' }, h('div', {}, h('h1', { text: '참고 문헌' }), h('div', { class: 'sub', text: '사전, 주석서, 논문, 기존 번역본을 올려 두면 번역할 때 관련 대목을 찾아 참고합니다.' }))),
    h('div', { class: 'card stack' },
      h('div', { class: 'two' }, h('label', { class: 'f', for: 'rk' }, '종류', kind), h('label', { class: 'f', for: 'ra' }, '저자·출처', author)),
      h('div', { class: 'btns' }, h('button', { class: 'btn primary', type: 'button', onclick: async () => upload(await pickFiles({ accept: '.pdf,.docx,.txt,.md,.text,image/*', multiple: true })) }, '문헌 올리기')),
      h('div', { class: 'hint', text: 'PDF, Word, 텍스트, 사진. 스캔본은 글자를 읽어 색인합니다(API 키 필요). 저장한 문헌은 이 기기에만 보관됩니다.' }), bar, status),
    h('div', { style: 'height:14px' }), list,
    h('div', { class: 'card stack', style: 'margin-top:14px' }, h('h2', { text: '문헌 속 검색' }), h('div', { class: 'btns' }, h('div', { style: 'flex:1;min-width:180px' }, q),
      h('button', { class: 'btn', type: 'button', onclick: search }, '찾기')), results));

  q.addEventListener('keydown', e => { if (e.key === 'Enter') search(); });
  async function search() {
    results.textContent = '';
    if (!q.value.trim()) return;
    const found = await searchRefs(q.value, 8);
    if (!found.length) { results.append(h('div', { class: 'hint', text: '찾은 대목이 없습니다. 사용 중으로 켜 둔 문헌의 단어와 같은 말로 찾아 보세요.' })); return; }
    for (const f of found) results.append(h('div', { class: 'card' }, h('button', { class: 'chip cite', type: 'button', onclick: () => openRefViewer(f) }, `《${f.title}》 ${f.page}${f.unit || '쪽'} — 눌러서 문헌에서 보기`), h('p', { style: 'font-family:var(--serif);margin-top:8px', text: f.text })));
  }

  async function draw() {
    const docs = await listDocs('ref');
    list.textContent = '';
    if (!docs.length) { list.append(h('div', { class: 'empty' }, h('h3', { text: '올려 둔 참고 문헌이 없습니다' }), 'AA 공식 번역본, 용어집, 주석서를 올려 두면 번역할 때 참고합니다.')); return; }
    for (const d of docs) {
      const on = d.enabled !== false;
      const cb = h('input', { type: 'checkbox', id: 'en-' + d.id }); cb.checked = on;
      cb.addEventListener('change', async () => { await putDoc({ ...d, enabled: cb.checked, updatedAt: Date.now() }); });
      const lang = h('select', { 'aria-label': '언어', style: 'width:auto;min-height:34px;padding:4px 8px' }, Object.entries(LANGS).filter(([k]) => k !== 'auto').map(([k, v]) => h('option', { value: k, selected: d.lang === k }, v)));
      lang.addEventListener('change', async () => { await putDoc({ ...d, lang: lang.value, updatedAt: Date.now() }); });
      list.append(h('div', { class: 'card item' },
        h('h3', { text: d.title }), h('p', { text: [d.author, d.refKind].filter(Boolean).join(' · ') }),
        h('div', { class: 'meta' },
          h('span', { class: 'chip', text: d.pageCount + '쪽' }), h('span', { class: 'chip ' + (d.indexed ? 'ok' : 'warn'), text: d.indexed ? `단락 ${d.paraCount || 0}개 색인됨` : '색인 안 됨' }),
          d.skippedPages ? h('span', { class: 'chip warn', text: `${d.skippedPages}쪽은 글자 읽기 필요` }) : null, h('span', { class: 'chip', text: fmtDate(d.createdAt) })),
        h('label', { style: 'display:flex;gap:8px;align-items:center;font-size:.88rem' }, cb, '번역에 사용'),
        h('label', { class: 'f' }, '문헌 언어', lang),
        h('div', { class: 'btns' },
          h('button', { class: 'btn small', type: 'button', onclick: async e => {
            e.target.disabled = true;
            try { const r = await indexRef(d.id, { onProgress: m => { status.textContent = `${d.title} — ${m}`; } }); toast(`단락 ${r.paras}개를 색인했습니다.`); }
            catch (err) { toast(errorText(err) || err.message, 7000); }
            status.textContent = ''; draw();
          } }, '다시 색인'),
          confirmButton('삭제', '정말 삭제', async () => { await deleteDoc(d.id); draw(); }))));
    }
  }
  draw();
}
