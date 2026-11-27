import { openDB } from 'idb';

let dbp;
export function db() {
  return (dbp ||= openDB('daeyeok-seojae', 1, {
    upgrade(d) {
      d.createObjectStore('docs', { keyPath: 'id' });
      d.createObjectStore('pages', { keyPath: ['docId', 'n'] });
      d.createObjectStore('segs', { keyPath: ['docId', 'idx'] });
      d.createObjectStore('files', { keyPath: 'id' });
      d.createObjectStore('paras', { keyPath: ['docId', 'n'] });
      d.createObjectStore('glossary', { keyPath: 'term' });
      d.createObjectStore('kv');
    }
  }));
}
const range = (docId, lo = -1, hi = Number.MAX_SAFE_INTEGER) => IDBKeyRange.bound([docId, lo], [docId, hi]);

/* docs */
export async function putDoc(doc) { await (await db()).put('docs', doc); return doc; }
export async function getDoc(id) { return (await db()).get('docs', id); }
export async function listDocs(kind) {
  const all = await (await db()).getAll('docs');
  return all.filter(d => d.kind === kind).sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
}
export async function deleteDoc(id) {
  const d = await db();
  const tx = d.transaction(['docs', 'pages', 'segs', 'files', 'paras'], 'readwrite');
  tx.objectStore('docs').delete(id);
  for (const s of ['pages', 'segs', 'paras']) tx.objectStore(s).delete(range(id));
  const files = await tx.objectStore('files').getAll();
  for (const f of files) if (f.docId === id) tx.objectStore('files').delete(f.id);
  await tx.done;
}

/* pages */
export async function putPage(p) { await (await db()).put('pages', p); }
export async function putPages(list) {
  const tx = (await db()).transaction('pages', 'readwrite');
  for (const p of list) tx.store.put(p);
  await tx.done;
}
export async function getPage(docId, n) { return (await db()).get('pages', [docId, n]); }
export async function getPages(docId) { return (await db()).getAll('pages', range(docId)); }

/* segments */
export async function putSeg(s) { await (await db()).put('segs', s); }
export async function putSegs(list) {
  const tx = (await db()).transaction('segs', 'readwrite');
  for (const s of list) tx.store.put(s);
  await tx.done;
}
export async function segsOfPage(docId, n) { return (await db()).getAll('segs', range(docId, n * 10000, n * 10000 + 9999)); }
export async function segsOfDoc(docId) { return (await db()).getAll('segs', range(docId)); }
export async function deleteSegsOfPage(docId, n) { await (await db()).delete('segs', range(docId, n * 10000, n * 10000 + 9999)); }

/* files */
export async function putFile(f) { await (await db()).put('files', f); }
export async function getFile(id) { return (await db()).get('files', id); }

/* reference paragraphs */
export async function replaceParas(docId, list) {
  const tx = (await db()).transaction('paras', 'readwrite');
  tx.store.delete(range(docId));
  for (const p of list) tx.store.put(p);
  await tx.done;
}
export async function getPara(docId, n) { return (await db()).get('paras', [docId, n]); }
export async function parasOfDoc(docId) { return (await db()).getAll('paras', range(docId)); }

/* glossary */
export async function listGlossary() { return (await (await db()).getAll('glossary')).sort((a, b) => a.term.localeCompare(b.term)); }
export async function putTerm(t) { await (await db()).put('glossary', t); }
export async function deleteTerm(term) { await (await db()).delete('glossary', term); }

/* settings */
export async function getKV(k) { return (await db()).get('kv', k); }
export async function setKV(k, v) { await (await db()).put('kv', v, k); }

/* backup (원본 파일 제외) */
export async function exportAll() {
  const d = await db();
  const out = { app: 'daeyeok-seojae', version: 1, exportedAt: Date.now() };
  for (const s of ['docs', 'pages', 'segs', 'paras', 'glossary']) out[s] = await d.getAll(s);
  const kv = {};
  for (const k of await d.getAllKeys('kv')) if (k !== 'apiKey') kv[k] = await d.get('kv', k);
  out.kv = kv;
  return out;
}
export async function importAll(data) {
  if (!data || data.app !== 'daeyeok-seojae') throw new Error('이 앱의 백업 파일이 아닙니다.');
  const d = await db();
  for (const s of ['docs', 'pages', 'segs', 'paras', 'glossary']) {
    const rows = data[s] || [];
    for (let i = 0; i < rows.length; i += 500) {
      const tx = d.transaction(s, 'readwrite');
      for (const r of rows.slice(i, i + 500)) tx.store.put(r);
      await tx.done;
    }
  }
  for (const [k, v] of Object.entries(data.kv || {})) if (k !== 'apiKey') await d.put('kv', v, k);
  return { docs: (data.docs || []).length };
}
