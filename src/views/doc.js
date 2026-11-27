import { h, LANGS, LANG_ATTR, toast, confirmButton, download, pickFiles } from '../util.js';
import { getDoc, putDoc, getPage, putPage, putSeg, segsOfPage, segsOfDoc, deleteSegsOfPage, getPages, putFile, putPages } from '../store.js';
import { renderPage, runOcrAndSave, canOcr, shrinkImage } from '../ingest.js';
import { bus, job, runTranslate, ensureSegments, retranslate } from '../job.js';
import { errorText } from '../claude.js';
import { openWordSheet } from './wordsheet.js';
import { openRefViewer } from './refviewer.js';

const AA_PRESET = 'Alcoholics Anonymous(AA) 문헌이다. 빅북, 12단계, 12전통 등 AA 공동체의 관용 용어는 용어집을 우선해 일관되게 옮긴다. 1930~50년대 미국 영어와 기독교적·옥스퍼드 그룹의 배경이 있는 표현, 당시의 알코올중독 인식을 알고 번역에 반영한다. 한국 AA의 공식 번역어가 용어집이나 참고 문헌에 있으면 그것을 따른다.';

export function renderDoc(root, id) {
  let doc, n = 1, alive = true;
  const segBox = h('div');
  const pagerMid = h('div', { class: 'mid' });
  const pageStatus = h('div', { class: 'status', role: 'status' });

  async function boot() {
    doc = await getDoc(id);
    if (!doc) { root.append(h('div', { class: 'empty' }, h('h3', { text: '문헌을 찾을 수 없습니다' }), h('a', { href: '#/library', text: '문헌 목록으로' }))); return; }
    n = Math.min(Math.max(doc.lastPage || 1, 1), doc.pageCount);
    build();
    await showPage();
  }

  /* ---------- 상단 ---------- */
  function build() {
    const unit = doc.source === 'text' ? '구간' : '쪽';
    const title = h('input', { type: 'text', id: 'm-title', value: doc.title });
    const author = h('input', { type: 'text', id: 'm-author', value: doc.author || '' });
    const lang = h('select', { id: 'm-lang' }, Object.entries(LANGS).map(([k, v]) => h('option', { value: k, selected: doc.lang === k }, v)));
    const genre = h('input', { type: 'text', id: 'm-genre', value: doc.genre || '', placeholder: 'AA 문헌, 철학서, 불경…' });
    const instr = h('textarea', { id: 'm-instr', style: 'min-height:110px;font-family:var(--sans);font-size:.9rem', placeholder: '번역 지침 (선택). 문체, 시대 배경, 용어 처리 원칙 등.' }, doc.instructions || '');
    const meta = h('details', { class: 'card', open: !doc.instructions && doc.kind === 'work' && !doc.metaSeen },
      h('summary', {}, '문헌 정보와 번역 지침'),
      h('div', { class: 'stack', style: 'margin-top:12px' },
        h('label', { class: 'f', for: 'm-title' }, '제목', title),
        h('div', { class: 'two' }, h('label', { class: 'f', for: 'm-author' }, '저자', author), h('label', { class: 'f', for: 'm-lang' }, '원문 언어', lang)),
        h('label', { class: 'f', for: 'm-genre' }, '문헌 성격', genre),
        h('label', { class: 'f', for: 'm-instr' }, '번역 지침', instr),
        h('div', { class: 'btns' },
          h('button', { class: 'btn', type: 'button', onclick: () => { instr.value = AA_PRESET; genre.value ||= 'AA(Alcoholics Anonymous) 문헌'; lang.value = lang.value === 'auto' ? 'en' : lang.value; } }, 'AA 문헌 지침 넣기'),
          h('button', { class: 'btn primary', type: 'button', onclick: async () => {
            doc = { ...doc, title: title.value.trim() || doc.title, author: author.value.trim(), lang: lang.value, genre: genre.value.trim(), instructions: instr.value.trim(), metaSeen: true, updatedAt: Date.now() };
            await putDoc(doc); toast('저장했습니다.'); h1.textContent = doc.title;
          } }, '저장')),
        h('div', { class: 'btns', style: 'border-top:1px solid var(--line);padding-top:10px' },
          h('button', { class: 'btn', type: 'button', onclick: exportMd }, '번역 내보내기(.md)'),
          h('button', { class: 'btn', type: 'button', onclick: copyAll }, '번역 복사'),
          doc.source === 'images' ? h('button', { class: 'btn', type: 'button', onclick: addPhotos }, '사진 쪽 추가') : null)));
    const h1 = h('h1', { text: doc.title });

    const pageIn = h('input', { type: 'number', min: 1, max: doc.pageCount, value: n, 'aria-label': unit + ' 번호' });
    pageIn.addEventListener('change', () => go(Number(pageIn.value)));
    pagerMid.append(pageIn, ` / ${doc.pageCount}${unit}`);
    const pager = h('div', { class: 'pager' },
      h('button', { class: 'btn small', type: 'button', onclick: () => go(n - 1), 'aria-label': '이전 ' + unit }, '◀'),
      pagerMid,
      h('button', { class: 'btn small', type: 'button', onclick: () => go(n + 1), 'aria-label': '다음 ' + unit }, '▶'));

    root.append(
      h('a', { href: '#/library', class: 'sub', style: 'text-decoration:none' }, '← 문헌 목록'), h1,
      h('div', { class: 'meta', style: 'margin:6px 0 12px' }, h('span', { class: 'chip', text: LANGS[doc.lang] || '언어 미정' }), h('span', { class: 'chip', text: doc.pageCount + unit })),
      meta, h('div', { style: 'height:10px' }), pager, pageStatus, pagePanel(), segBox, actionBar()
    );
    pagerMid._input = pageIn;
  }

  function go(m) {
    m = Math.min(Math.max(Math.round(m) || 1, 1), doc.pageCount);
    n = m; pagerMid._input.value = n; showPage();
    putDoc({ ...doc, lastPage: n });
    window.scrollTo(0, 0);
  }

  /* ---------- 원문 쪽 패널 ---------- */
  const imgWrap = h('div', { style: 'margin-top:10px' });
  const textArea = h('textarea', { class: 'textedit', id: 'pagetext', 'aria-label': '원문 텍스트' });
  const pageHint = h('div', { class: 'hint' });
  function pagePanel() {
    const imgBtn = h('button', { class: 'btn', type: 'button', onclick: async () => {
      imgWrap.textContent = '';
      const c = h('canvas', { class: 'pageimg' }); imgWrap.append(c);
      try { if (!(await renderPage(doc, n, c, Math.min(760, root.clientWidth - 34))).ok) imgWrap.textContent = '이 문헌에는 원본 쪽 이미지가 없습니다.'; }
      catch (e) { imgWrap.textContent = e.message; }
    } }, '원본 쪽 보기');
    return h('details', { class: 'card', style: 'margin-bottom:12px', id: 'pagepanel' },
      h('summary', {}, '원문 쪽 확인·고치기'),
      h('div', { class: 'stack', style: 'margin-top:12px' },
        doc.source !== 'text' ? imgBtn : null, imgWrap, textArea, pageHint,
        h('div', { class: 'btns' },
          h('button', { class: 'btn primary', type: 'button', onclick: savePageText }, '원문 저장'),
          canOcr(doc) ? h('button', { class: 'btn', type: 'button', id: 'ocrbtn', onclick: ocrNow }, '글자 읽기(OCR)') : null,
          h('button', { class: 'btn', type: 'button', onclick: resplit }, '구절 다시 나누기'))));
  }
  async function savePageText() {
    const p = (await getPage(doc.id, n)) || { docId: doc.id, n };
    await putPage({ ...p, text: textArea.value, needsOcr: !textArea.value.trim() && p.needsOcr, edited: true });
    toast('저장했습니다. 번역된 구절은 그대로이므로 "구절 다시 나누기"를 눌러야 새 원문이 반영됩니다.', 5000);
  }
  async function resplit() {
    await savePageText(); await deleteSegsOfPage(doc.id, n);
    await ensureSegments(doc, n); await showPage(); toast('구절을 다시 나눴습니다.');
  }
  async function ocrNow() {
    const b = document.getElementById('ocrbtn'); b.disabled = true; b.textContent = '읽는 중…';
    try { await runOcrAndSave(doc.id, n); await showPage(); toast('글자를 읽었습니다. 틀린 곳을 고친 뒤 번역하세요.', 5000); }
    catch (e) { toast(errorText(e) || e.message, 6000); }
    b.disabled = false; b.textContent = '글자 읽기(OCR)';
  }
  async function addPhotos() {
    const files = await pickFiles({ accept: 'image/*', multiple: true, capture: 'environment' });
    if (!files.length) return;
    let count = doc.pageCount; const added = [];
    for (const f of files) {
      count++;
      await putFile({ id: doc.id + ':' + count, docId: doc.id, name: f.name || 'page' + count, type: 'image/jpeg', blob: await shrinkImage(f, 2200) });
      added.push({ docId: doc.id, n: count, text: '', needsOcr: true });
    }
    await putPages(added);
    doc = { ...doc, pageCount: count, updatedAt: Date.now() }; await putDoc(doc);
    toast(files.length + '쪽을 추가했습니다.'); root.textContent = ''; build(); go(count);
  }

  /* ---------- 구절 목록 ---------- */
  async function showPage() {
    if (!alive) return;
    const page = await getPage(doc.id, n);
    textArea.value = page?.text || '';
    pageHint.textContent = page && !page.text.trim() && page.needsOcr ? '이 쪽은 글자가 없어 읽어야 합니다. "글자 읽기(OCR)"를 누르거나, 번역을 시작하면 자동으로 읽습니다.' : '';
    imgWrap.textContent = '';
    if (!page?.text?.trim() && page?.needsOcr) document.getElementById('pagepanel').open = true;
    pageStatus.textContent = '';
    await drawSegs();
  }
  async function drawSegs() {
    const segs = await segsOfPage(doc.id, n);
    segBox.textContent = '';
    if (!segs.length) {
      const page = await getPage(doc.id, n);
      segBox.append(h('div', { class: 'empty' }, h('h3', { text: '아직 번역하지 않은 쪽입니다' }),
        page?.text?.trim() ? '아래 "이 쪽 번역"을 누르면 구절로 나누어 번역합니다.' : (page?.needsOcr ? '이 쪽은 글자를 읽어야 합니다. 번역을 시작하면 먼저 글자를 읽습니다.' : '이 쪽에는 글이 없습니다.')));
      return;
    }
    segs.forEach((s, k) => segBox.append(card(s, k)));
  }

  function card(s, k) {
    const lang = LANG_ATTR[doc.lang];
    const c = h('article', { class: 'seg', 'aria-label': (k + 1) + '번째 구절' });
    c.append(h('div', { class: 'row' }, h('div', { class: 'lbl' }, h('b', { text: String(k + 1) }), '원문'), h('div', { class: 'src', lang }, s.src)));
    if (s.state === 'done') {
      c.append(
        h('div', { class: 'row' }, h('div', { class: 'lbl' }, '단어·구문', h('span', { class: 'lblhint', text: '눌러서 사전 보기' })),
          h('div', { class: 'glossrow' }, s.tokens.map(t => h('button', { class: 'tok', type: 'button', 'aria-label': `${t.w} 사전 보기`, onclick: () => openWordSheet({ doc, seg: s, token: t }) }, h('span', { class: 'w', lang }, t.w), h('span', { class: 'g', text: t.g }))))),
        ...(s.literal ? [h('div', { class: 'row' }, h('div', { class: 'lbl', text: '직역' }), h('div', { class: 'lit', text: s.literal }))] : []),
        h('div', { class: 'row' }, h('div', { class: 'lbl', text: '번역' }), h('div', { class: 'nat', text: s.natural })),
        ...(s.meaning ? [h('div', { class: 'row' }, h('div', { class: 'lbl', text: '의미와 해석' }), h('div', { class: 'mean', text: s.meaning }))] : []),
        ...(s.cites?.length ? [h('div', { class: 'cites', style: 'padding:0 0 10px' }, s.cites.map(x => h('button', { class: 'chip cite', type: 'button', 'aria-label': `참고한 대목 열기: ${x.title} ${x.page}${x.unit || '쪽'}`, onclick: () => openRefViewer(x) }, `참고: 《${x.title}》 ${x.page}${x.unit || '쪽'}`)))] : []),
        h('div', { class: 'segtools' },
          h('button', { class: 'btn small', type: 'button', onclick: () => editSeg(s, c, k) }, '고치기'),
          h('button', { class: 'btn small', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(`${s.src}\n${s.natural}`); toast('복사했습니다.'); } catch { toast('복사하지 못했습니다.'); } } }, '복사'),
          h('button', { class: 'btn small', type: 'button', disabled: job.running, onclick: () => redo(s) }, '다시 번역')));
    } else {
      c.append(h('div', { class: 'row' }, s.state === 'busy' ? h('div', { class: 'busy', text: '번역 중…' }) : h('div', { class: 'pend', text: '대기 중' })));
    }
    return c;
  }
  function editSeg(s, c, k) {
    const lit = h('textarea', { 'aria-label': '직역', style: 'min-height:80px' }, s.literal || '');
    const nat = h('textarea', { 'aria-label': '번역', style: 'min-height:110px' }, s.natural);
    const mean = h('textarea', { 'aria-label': '의미와 해석', style: 'min-height:110px;font-family:var(--sans);font-size:.92rem' }, s.meaning);
    const form = h('div', { class: 'stack', style: 'padding:12px 0' }, h('label', { class: 'f' }, '직역', lit), h('label', { class: 'f' }, '번역', nat), ...(s.meaning ? [h('label', { class: 'f' }, '의미와 해석', mean)] : []),
      h('div', { class: 'btns' },
        h('button', { class: 'btn primary', type: 'button', onclick: async () => { s.literal = lit.value; s.natural = nat.value; if (s.meaning) s.meaning = mean.value; s.edited = true; await putSeg(s); c.replaceWith(card(s, k)); } }, '저장'),
        h('button', { class: 'btn', type: 'button', onclick: () => c.replaceWith(card(s, k)) }, '취소')));
    c.querySelectorAll('.row:nth-child(n+3), .segtools, .cites').forEach(e => e.remove());
    c.append(form);
  }
  async function redo(s) {
    try { s.state = 'busy'; await drawSegs(); await retranslate(doc, s); toast('다시 번역했습니다.'); }
    catch (e) { s.state = 'done'; toast(errorText(e), 6000); }
    await drawSegs();
  }

  /* ---------- 하단 버튼 ---------- */
  function actionBar() {
    const go1 = h('button', { class: 'btn primary', type: 'button', id: 'tr1' }, '이 쪽 번역');
    const goN = h('button', { class: 'btn', type: 'button', id: 'trN' }, '여기서 끝까지 번역');
    const sync = () => { go1.disabled = goN.disabled = job.running; };
    sync(); for (const t of ['start', 'end']) bus.addEventListener(t, sync);
    go1.addEventListener('click', () => start([n]));
    goN.addEventListener('click', () => start(Array.from({ length: doc.pageCount - n + 1 }, (_, i) => n + i)));
    return h('div', { class: 'actionbar' }, go1, goN);
  }
  async function start(pages) {
    const err = await runTranslate(doc.id, pages);
    if (err) toast(errorText(err), 7000); else toast('번역을 마쳤습니다.');
    if (alive) await drawSegs();
  }

  /* ---------- 내보내기 ---------- */
  async function mdText() {
    const segs = await segsOfDoc(doc.id);
    const L = [`# ${doc.title}`, ''];
    if (doc.author) L.push(`저자: ${doc.author}`, '');
    let page = 0;
    for (const s of segs) {
      if (s.state !== 'done') continue;
      if (s.page !== page) { page = s.page; L.push(`## ${page}${doc.source === 'text' ? '구간' : '쪽'}`, ''); }
      L.push(`**원문** ${s.src}`, '', '**단어·구문** ' + s.tokens.map(t => `${t.w}(${t.g})`).join(' '), '', ...(s.literal ? [`**직역** ${s.literal}`, ''] : []), `**번역** ${s.natural}`, '', ...(s.meaning ? [`**해석** ${s.meaning}`, ''] : []));
      if (s.cites?.length) L.push('참고: ' + s.cites.map(x => `《${x.title}》 ${x.page}${x.unit || '쪽'}`).join(', '), '');
    }
    return L.join('\n');
  }
  async function exportMd() { download((doc.title || '번역').replace(/[\\/:*?"<>|]/g, '_') + '.md', await mdText(), 'text/markdown'); }
  async function copyAll() {
    const segs = (await segsOfDoc(doc.id)).filter(s => s.state === 'done');
    try { await navigator.clipboard.writeText(segs.map(s => s.natural).join('\n\n')); toast('번역문을 복사했습니다.'); } catch { toast('복사하지 못했습니다.'); }
  }

  /* ---------- 이벤트 ---------- */
  const onSeg = e => { if (e.detail.docId === id && e.detail.page === n) { drawSegs(); } };
  const onProg = e => { if (e.detail.docId === id) pageStatus.textContent = job.running ? `${job.label} 번역 중 (${job.done} / ${job.total})` : ''; };
  const onPage = e => { if (e.detail.docId === id && e.detail.page === n) getPage(id, n).then(p => { textArea.value = p?.text || ''; }); };
  bus.addEventListener('seg', onSeg); bus.addEventListener('progress', onProg); bus.addEventListener('page', onPage);
  bus.addEventListener('end', onProg);

  boot();
  return () => { alive = false; bus.removeEventListener('seg', onSeg); bus.removeEventListener('progress', onProg); bus.removeEventListener('page', onPage); bus.removeEventListener('end', onProg); };
}
