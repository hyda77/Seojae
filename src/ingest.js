import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { putDoc, putPages, putFile, getFile, getDoc, getPage, putPage } from './store.js';
import { callClaude, textOf } from './claude.js';
import { uid, detectLang } from './util.js';

let pdfjsP;
const pdfjs = () => (pdfjsP ||= import('pdfjs-dist').then(m => { m.GlobalWorkerOptions.workerSrc = workerUrl; return m; }));
const pdfCache = new Map();

export const SUPPORTED_HELP = 'PDF, Word(.docx), 텍스트(.txt .md), 사진(.jpg .png)을 읽을 수 있습니다.';

async function decodeText(buf, name) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, ''); }
  catch { try { return new TextDecoder('euc-kr').decode(buf); } catch { throw new Error(name + ': 글자 인코딩을 읽지 못했습니다.'); } }
}

function reflow(text) {
  return text
    .replace(/(\p{L})-\n(?=\p{Ll})/gu, '$1')
    .replace(/([㐀-鿿぀-ヿ가-힯])\n(?=[㐀-鿿぀-ヿ가-힯])/g, '$1')
    .replace(/([^\n])\n(?!\n)/g, '$1 ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n\n+ ?/g, '\n\n')
    .trim();
}

async function pageText(page) {
  const tc = await page.getTextContent();
  // 1) 같은 높이에 있는 글자 조각을 한 줄로 묶는다. 앞 줄과만 비교하므로 단이 바뀌어도 순서가 유지된다.
  const lines = [];
  let cur = null;
  for (const it of tc.items) {
    if (typeof it.str !== 'string') continue;
    const y = it.transform[5], hgt = it.height || 10;
    if (cur && Math.abs(cur.y - y) <= hgt * 0.45) { cur.text += it.str; continue; }
    if (!it.str.trim()) continue;
    cur = { y, hgt, text: it.str };
    lines.push(cur);
  }
  // 2) 본문의 기본 줄 간격(작은 쪽 30% 지점)보다 눈에 띄게 넓을 때만 문단이 바뀐 것으로 본다.
  //    줄 간격이 원래 넓은 문서는 기본 간격도 넓어 문단으로 오인하지 않는다.
  const gaps = [];
  for (let i = 1; i < lines.length; i++) { const g = lines[i - 1].y - lines[i].y; if (g > 0) gaps.push(g); }
  gaps.sort((x, y) => x - y);
  const base = gaps.length >= 2 ? gaps[Math.floor((gaps.length - 1) * 0.3)] : 0;
  let out = '';
  lines.forEach((ln, i) => {
    if (i) {
      const g = lines[i - 1].y - ln.y;
      const para = g < 0 || (base ? g > base * 1.4 : g > ln.hgt * 1.9);
      out += para ? '\n\n' : '\n';
    }
    out += ln.text;
  });
  return reflow(out);
}

function newDoc(kind, title, source, extra = {}) {
  const now = Date.now();
  return { id: uid(), kind, title, author: '', refKind: '', lang: 'auto', genre: '', instructions: '', createdAt: now, updatedAt: now,
    pageCount: 0, source, fileName: '', lastPage: 1, enabled: true, indexed: false, ...extra };
}

async function splitVirtualPages(text, perPage = 3200) {
  const paras = text.replace(/\r/g, '').split(/\n{2,}|\n/).map(s => s.trim()).filter(Boolean);
  const pages = []; let cur = '';
  for (const p of paras) {
    if (cur && cur.length + p.length > perPage) { pages.push(cur); cur = ''; }
    cur = cur ? cur + '\n\n' + p : p;
  }
  if (cur) pages.push(cur);
  return pages.length ? pages : [''];
}

export async function ingestFile(file, { kind = 'work', onProgress = () => {} } = {}) {
  const name = file.name || '문서';
  const base = name.replace(/\.[^.]+$/, '');
  const ext = (name.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();
  if (['hwp', 'hwpx'].includes(ext)) throw new Error(name + ': 한글 파일은 아직 읽지 못합니다. PDF나 Word로 저장해 올려 주세요.');
  if (ext === 'doc') throw new Error(name + ': 예전 형식(.doc)입니다. Word에서 .docx로 저장해 올려 주세요.');
  if (['epub', 'rtf', 'pages'].includes(ext)) throw new Error(name + ': 이 형식은 읽지 못합니다. PDF나 Word로 저장해 올려 주세요.');
  const buf = await file.arrayBuffer();
  let doc, pages = [];

  if (ext === 'pdf' || file.type === 'application/pdf') {
    const lib = await pdfjs();
    const pdf = await lib.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
    doc = newDoc(kind, base, 'pdf', { fileName: name, pageCount: pdf.numPages });
    await putFile({ id: doc.id, docId: doc.id, name, type: 'application/pdf', blob: new Blob([buf], { type: 'application/pdf' }) });
    for (let n = 1; n <= pdf.numPages; n++) {
      const text = await pageText(await pdf.getPage(n));
      pages.push({ docId: doc.id, n, text, needsOcr: text.replace(/\s/g, '').length < 25 });
      if (n % 5 === 0 || n === pdf.numPages) onProgress(n, pdf.numPages);
    }
    pdfCache.set(doc.id, pdf);
  } else if (ext === 'docx') {
    const mammoth = (await import('mammoth/mammoth.browser.min.js')).default;
    const { value } = await mammoth.extractRawText({ arrayBuffer: buf });
    const parts = await splitVirtualPages(value);
    doc = newDoc(kind, base, 'text', { fileName: name, pageCount: parts.length });
    pages = parts.map((text, i) => ({ docId: doc.id, n: i + 1, text, needsOcr: false }));
  } else if (/^image\//.test(file.type) || ['jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
    return ingestImages([file], { kind, title: base });
  } else {
    const text = await decodeText(buf, name);
    const parts = await splitVirtualPages(text);
    doc = newDoc(kind, base, 'text', { fileName: name, pageCount: parts.length });
    pages = parts.map((t, i) => ({ docId: doc.id, n: i + 1, text: t, needsOcr: false }));
  }

  const sample = pages.map(p => p.text).join('\n').slice(0, 4000);
  doc.lang = sample.trim() ? detectLang(sample) : 'auto';
  await putPages(pages);
  await putDoc(doc);
  return doc;
}

export async function ingestImages(files, { kind = 'work', title = '' } = {}) {
  const doc = newDoc(kind, title || '촬영한 문서 ' + new Date().toLocaleDateString('ko-KR'), 'images', { pageCount: files.length });
  const pages = [];
  for (let i = 0; i < files.length; i++) {
    const blob = await shrinkImage(files[i], 2200);
    await putFile({ id: doc.id + ':' + (i + 1), docId: doc.id, name: files[i].name || 'page' + (i + 1), type: 'image/jpeg', blob });
    pages.push({ docId: doc.id, n: i + 1, text: '', needsOcr: true });
  }
  await putPages(pages);
  await putDoc(doc);
  return doc;
}

export async function shrinkImage(blob, maxSide) {
  const bmp = await createImageBitmap(blob);
  const r = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * r); c.height = Math.round(bmp.height * r);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return new Promise(res => c.toBlob(b => res(b), 'image/jpeg', 0.85));
}

async function loadPdf(docId) {
  if (pdfCache.has(docId)) return pdfCache.get(docId);
  const f = await getFile(docId);
  if (!f) throw new Error('원본 PDF가 없습니다. (백업에서 복원한 문헌은 원본 파일이 포함되지 않습니다.)');
  const lib = await pdfjs();
  const pdf = await lib.getDocument({ data: new Uint8Array(await f.blob.arrayBuffer()) }).promise;
  pdfCache.set(docId, pdf);
  return pdf;
}

/* 원본 쪽을 캔버스에 그린다. width는 CSS 픽셀. highlight(단락 글)를 주면 PDF 위에 그 대목을 형광펜으로 칠한다.
   반환: { ok, highlighted } */
export async function renderPage(doc, n, canvas, width, highlight = '') {
  if (doc.source === 'pdf') {
    const lib = await pdfjs();
    const pdf = await loadPdf(doc.id);
    const page = await pdf.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = (width / base.width) * dpr;
    const vp = page.getViewport({ scale });
    canvas.width = vp.width; canvas.height = vp.height;
    canvas.style.width = width + 'px'; canvas.style.height = vp.height / dpr + 'px';
    const ctx = canvas.getContext('2d');
    await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
    let highlighted = false;
    if (highlight) {
      try { highlighted = await paintHighlight(lib, page, vp, ctx, highlight); } catch { /* 표시만 못 할 뿐 쪽은 그대로 보인다 */ }
    }
    return { ok: true, highlighted };
  }
  if (doc.source === 'images') {
    const f = await getFile(doc.id + ':' + n);
    if (!f) return { ok: false, highlighted: false };
    const bmp = await createImageBitmap(f.blob);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr; canvas.height = (bmp.height / bmp.width) * width * dpr;
    canvas.style.width = width + 'px'; canvas.style.height = canvas.height / dpr + 'px';
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return { ok: true, highlighted: false };
  }
  return { ok: false, highlighted: false };
}

const normCh = ch => (/[\p{L}\p{N}]/u.test(ch) ? ch.toLowerCase() : '');
export const normText = s => [...s].map(normCh).join('');

/* 쪽의 글자 조각들을 이어 붙여 단락 위치를 찾고, 겹치는 조각에 노란 칠을 한다. */
async function paintHighlight(lib, page, vp, ctx, para) {
  const tc = await page.getTextContent();
  let acc = '';
  const spans = [];
  for (const it of tc.items) {
    if (typeof it.str !== 'string') continue;
    const start = acc.length;
    acc += normText(it.str);
    spans.push({ it, start, end: acc.length });
  }
  const target = normText(para);
  if (target.length < 8) return false;
  let from = acc.indexOf(target), to = from + target.length;
  if (from < 0 && target.length > 80) {
    const a = acc.indexOf(target.slice(0, 50));
    if (a >= 0) { const e = acc.indexOf(target.slice(-50), a); from = a; to = e >= 0 ? e + 50 : a + target.length; }
  }
  if (from < 0) return false;
  ctx.save();
  ctx.fillStyle = 'rgba(255, 214, 0, 0.42)';
  let any = false;
  for (const s of spans) {
    if (s.end <= from || s.start >= to || s.end === s.start) continue;
    const tx = lib.Util.transform(vp.transform, s.it.transform);
    const hgt = Math.hypot(tx[2], tx[3]);
    ctx.fillRect(tx[4], tx[5] - hgt * 0.95, s.it.width * vp.scale, hgt * 1.2);
    any = true;
  }
  ctx.restore();
  return any;
}

async function pageImageBlob(doc, n) {
  if (doc.source === 'images') return (await getFile(doc.id + ':' + n))?.blob;
  if (doc.source !== 'pdf') return null;
  const pdf = await loadPdf(doc.id);
  const page = await pdf.getPage(n);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(3, 1800 / Math.max(base.width, base.height));
  const vp = page.getViewport({ scale });
  const c = document.createElement('canvas');
  c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  await page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp }).promise;
  return new Promise(res => c.toBlob(b => res(b), 'image/jpeg', 0.85));
}

const blobToB64 = blob => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1]);
  r.onerror = () => rej(r.error);
  r.readAsDataURL(blob);
});

export const canOcr = doc => doc.source === 'pdf' || doc.source === 'images';

export async function ocrPage(doc, n, { signal } = {}) {
  const blob = await pageImageBlob(doc, n);
  if (!blob) throw new Error('이 쪽의 이미지를 만들 수 없습니다.');
  const lang = doc.lang && doc.lang !== 'auto' ? doc.lang : '';
  const hint = lang === 'lzh' ? '한문 고전이면 세로쓰기는 오른쪽 열부터 읽고, 글자는 이체자도 보이는 그대로 옮긴다. '
    : lang === 'en' ? '영어 본문이다. ' : '';
  const resp = await callClaude({
    model: undefined, signal, maxTokens: 6000,
    messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await blobToB64(blob) } },
      { type: 'text', text: '이 이미지는 문헌의 한 쪽이다. 보이는 글자를 그대로 옮겨 적어라. ' + hint +
        '설명이나 인사말 없이 본문만 출력한다. 문단 사이는 빈 줄 한 줄, 같은 문단 안의 줄바꿈은 공백으로 잇고, 줄 끝에서 하이픈으로 끊긴 단어는 붙인다. ' +
        '쪽 번호와 머리글·바닥글은 빼고, 각주는 본문 뒤에 "[각주]"를 붙여 적는다. 읽을 수 없는 글자는 [?]로 표시하고 추측해서 채우지 않는다.' }
    ] }]
  });
  return textOf(resp).trim();
}

export async function runOcrAndSave(docId, n, opts) {
  const doc = await getDoc(docId);
  const text = await ocrPage(doc, n, opts);
  const page = (await getPage(docId, n)) || { docId, n };
  await putPage({ ...page, text, needsOcr: false, ocrDone: true });
  return text;
}
