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

const emitSeg = (docId, batch) => { for (const p of new Set(batch.map(s => s.page))) emit('seg', { docId, page: p }); };

/* 일감 목록을 최대 n개씩 동시에 처리한다. */
async function pool(items, n, fn, signal) {
  const q = [...items];
  await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => {
    while (q.length) {
      if (signal.aborted) throw new AppError('cancelled');
      await fn(q.shift());
    }
  }));
}

/* pages: 번역할 쪽 번호 배열 */
export async function runTranslate(docId, pages) {
  if (job.running) throw new Error('이미 진행 중인 작업이 있습니다.');
  const doc = await getDoc(docId);
  job.running = true; job.docId = docId; job.ctl = new AbortController(); job.done = 0; job.total = pages.length; job.label = '준비 중';
  await keepAwake(true);
  emit('start', { docId });
  const { signal } = job.ctl;
  let error = null;
  try {
    const ctx = await makeContext();
    const autoOcr = (await getKV('autoOcr')) !== false;
    const conc = Math.min(Math.max(Number(await getKV('concurrency')) || 3, 1), 5);

    // 1단계: 글자 읽기(필요한 쪽)와 구절 나누기. 쪽끼리는 서로 기다리지 않는다.
    const pageSegs = new Map();
    let prepared = 0;
    await pool(pages, Math.min(conc, 3), async n => {
      const page = await getPage(docId, n);
      if (page && !page.text.trim() && page.needsOcr) {
        if (!canOcr(doc) || !autoOcr) throw new AppError('noocr');
        await runOcrAndSave(docId, n, { signal });
        emit('page', { docId, page: n });
      }
      pageSegs.set(n, await ensureSegments(doc, n));
      job.label = `준비 중 ${++prepared} / ${pages.length}쪽`; emit('progress', { docId, page: n });
      emit('page', { docId, page: n });
    }, signal);

    // 2단계: 번역할 구절을 묶음으로 나눠 여러 묶음을 동시에 보낸다.
    const order = pages.flatMap(n => pageSegs.get(n) || []);
    const before = pages[0] > 1 ? (await segsOfPage(docId, pages[0] - 1)).pop() : null;
    const prevOf = new Map(order.map((s, i) => [s, order[i - 1] || before || null]));
    // 직역 줄이 생기기 전에 번역한 구절(literal 필드 없음)도 다시 번역해 새 형식으로 채운다.
    const pending = order.filter(s => s.state !== 'done' || (s.literal === undefined && !s.edited));
    job.total = pending.length; job.done = 0;
    const label = () => (job.label = `${job.done} / ${job.total}구절`);
    label(); emit('progress', { docId });

    const queue = makeBatches(pending);
    const inner = new AbortController();
    signal.addEventListener('abort', () => inner.abort());
    let failure = null;
    const worker = async () => {
      while (queue.length && !failure) {
        const batch = queue.shift();
        batch.forEach(s => (s.state = 'busy')); emitSeg(docId, batch);
        try {
          await translateBatch(doc, batch, prevOf.get(batch[0]), ctx, inner.signal);
        } catch (e) {
          batch.forEach(s => { if (s.state === 'busy') s.state = 'pending'; });
          emitSeg(docId, batch);
          if (e.code === 'truncated' && batch.length > 1) {
            const half = Math.ceil(batch.length / 2);
            queue.unshift(batch.slice(0, half), batch.slice(half));
            continue;
          }
          if (!failure) { failure = e; inner.abort(); }
          return;
        }
        await putSegs(batch);
        job.done += batch.filter(s => s.state === 'done').length; label();
        emit('progress', { docId }); emitSeg(docId, batch);
      }
    };
    await Promise.all(Array.from({ length: conc }, worker));
    if (failure) throw failure;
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
