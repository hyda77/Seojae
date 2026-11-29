import { getDoc, getPage, getPages, putDoc, putSeg, putSegs, segsOfPage, getKV } from './store.js';
import { splitSegmentsP, paragraphsOf } from './segment.js';
import { makeContext, translateBatch } from './translate.js';
import { runOcrAndSave, canOcr } from './ingest.js';
import { replaceParas } from './store.js';
import { AppError } from './claude.js';

export const bus = new EventTarget();
export const job = { running: false, docId: null, label: '', done: 0, total: 0, ctl: null };
const emit = (type, detail = {}) => bus.dispatchEvent(new CustomEvent(type, { detail }));

let wake = null;
async function keepAwake(on) {
  try {
    if (on && navigator.wakeLock) wake = await navigator.wakeLock.request('screen');
    else if (!on && wake) { await wake.release(); wake = null; }
  } catch { /* 지원하지 않거나 거절됨 */ }
}
document.addEventListener('visibilitychange', () => { if (job.running && document.visibilityState === 'visible') keepAwake(true); });

export function stopJob() { job.ctl?.abort(); }

export async function retranslate(doc, seg) {
  const ctx = await makeContext();
  await translateBatch(doc, [seg], null, ctx, undefined);
  await putSeg(seg);
}

function makeBatches(segs) {
  const out = []; let b = [], n = 0;
  for (const s of segs) {
    b.push(s); n += s.src.length;
    if (n >= 700 || b.length >= 6) { out.push(b); b = []; n = 0; }
  }
  if (b.length) out.push(b);
  return out;
}

export async function ensureSegments(doc, n) {
  let segs = await segsOfPage(doc.id, n);
  if (segs.length) return segs;
  const page = await getPage(doc.id, n);
  const mode = (await getKV('segMode')) || 'sentence';
  const parts = splitSegmentsP(page?.text || '', mode);
  segs = parts.map(({ src, para }, k) => ({ docId: doc.id, idx: n * 10000 + k, page: n, para, src, tokens: [], literal: '', natural: '', meaning: '', cites: [], state: 'pending' }));
  if (segs.length) await putSegs(segs);
  return segs;
}

/* pages: 번역할 쪽 번호 배열 */
export async function runTranslate(docId, pages) {
  if (job.running) throw new Error('이미 진행 중인 작업이 있습니다.');
  const doc = await getDoc(docId);
  job.running = true; job.docId = docId; job.ctl = new AbortController(); job.done = 0; job.total = pages.length; job.label = '';
  await keepAwake(true);
  emit('start', { docId });
  const { signal } = job.ctl;
  let error = null;
  try {
    const ctx = await makeContext();
    const autoOcr = (await getKV('autoOcr')) !== false;
    for (const n of pages) {
      if (signal.aborted) throw new AppError('cancelled');
      job.label = `${n}쪽`; emit('progress', { docId, page: n });
      let page = await getPage(docId, n);
      if (page && !page.text.trim() && page.needsOcr) {
        if (!canOcr(doc) || !autoOcr) throw new AppError('noocr');
        job.label = `${n}쪽 글자 읽는 중`; emit('progress', { docId, page: n });
        await runOcrAndSave(docId, n, { signal });
        emit('page', { docId, page: n });
      }
      const segs = await ensureSegments(doc, n);
      emit('page', { docId, page: n });
      // 직역 줄이 생기기 전에 번역한 구절(literal 필드 없음)도 다시 번역해 새 형식으로 채운다.
      const pending = segs.filter(s => s.state !== 'done' || (s.literal === undefined && !s.edited));
      if (pending.length) {
        let prev = null;
        if (pending[0] === segs[0]) {
          const before = n > 1 ? await segsOfPage(docId, n - 1) : [];
          prev = before.filter(s => s.state === 'done').pop() || null;
        } else prev = segs[segs.indexOf(pending[0]) - 1] || null;
        if (prev && prev.state !== 'done') prev = null;
        const queue = makeBatches(pending);
        while (queue.length) {
          if (signal.aborted) throw new AppError('cancelled');
          const batch = queue.shift();
          batch.forEach(s => (s.state = 'busy')); emit('seg', { docId, page: n });
          try {
            await translateBatch(doc, batch, prev, ctx, signal);
          } catch (e) {
            batch.forEach(s => { if (s.state === 'busy') s.state = 'pending'; });
            if (e.code === 'truncated' && batch.length > 1) {
              const half = Math.ceil(batch.length / 2);
              queue.unshift(batch.slice(0, half), batch.slice(half));
              continue;
            }
            emit('seg', { docId, page: n });
            throw e;
          }
          await putSegs(batch);
          prev = batch.filter(s => s.state === 'done').pop() || prev;
          emit('seg', { docId, page: n });
        }
      }
      job.done++;
      await putDoc({ ...(await getDoc(docId)), lastPage: n, updatedAt: Date.now() });
    }
  } catch (e) { error = e; }
  job.running = false; job.ctl = null; await keepAwake(false);
  emit('end', { docId, error });
  return error;
}

/* 참고 문헌 색인: 필요한 쪽은 OCR하고 단락으로 나눠 저장 */
export async function indexRef(docId, { onProgress = () => {}, signal } = {}) {
  const doc = await getDoc(docId);
  const pages = await getPages(docId);
  const key = await getKV('apiKey');
  let skipped = 0;
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    if (!p.text.trim() && p.needsOcr) {
      if (!canOcr(doc) || !key) { skipped++; continue; }
      onProgress(`글자 읽는 중 ${i + 1} / ${pages.length}쪽`);
      p.text = await runOcrAndSave(docId, p.n, { signal });
    } else onProgress(`색인 중 ${i + 1} / ${pages.length}쪽`);
  }
  const paras = []; let seq = 0;
  for (const p of pages) for (const t of paragraphsOf(p.text)) paras.push({ docId, n: seq++, page: p.n, text: t });
  await replaceParas(docId, paras);
  await putDoc({ ...(await getDoc(docId)), indexed: paras.length > 0, paraCount: paras.length, skippedPages: skipped, updatedAt: Date.now() });
  return { paras: paras.length, skipped };
}
