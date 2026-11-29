import { segsOfDoc } from './store.js';
import { h, LANGS } from './util.js';

export const LAYERS = [['src', '원문'], ['tokens', '단어·구문'], ['literal', '직역'], ['natural', '번역'], ['meaning', '해석'], ['cites', '참고']];
export const DEFAULTS = {
  format: 'docx', layout: 'segments', scope: 'all', from: 1, to: 1, refList: true,
  layers: { src: true, tokens: true, literal: true, natural: true, meaning: true, cites: true }
};
export const FORMATS = [['docx', 'Word'], ['pdf', 'PDF'], ['md', 'Markdown'], ['txt', '텍스트'], ['csv', 'CSV 표']];
export const LAYOUTS = [['segments', '구절별'], ['parallel', '원문·번역 대조표'], ['prose', '번역문만 이어서']];

/* 배치에 따라 쓸 수 없는 줄은 끈다. */
export function disabledLayers(format, layout) {
  if (format === 'csv') return [];
  if (layout === 'parallel') return ['tokens', 'src'];
  if (layout === 'prose') return ['tokens', 'meaning', 'cites'];
  return [];
}
export const layoutApplies = format => format !== 'csv';

const unitOf = doc => (doc.source === 'text' ? '구간' : '쪽');
const citeText = c => `《${c.title}》 ${c.page}${c.unit || '쪽'}`;
const tokensText = s => (s.tokens || []).map(t => `${t.w}(${t.g})`).join(' ');

export async function collect(doc, o, curPage) {
  let all = await segsOfDoc(doc.id);
  if (o.scope === 'page') all = all.filter(s => s.page === curPage);
  else if (o.scope === 'range') all = all.filter(s => s.page >= o.from && s.page <= o.to);
  const done = all.filter(s => s.state === 'done');
  const groups = [];
  for (const s of done) {
    let g = groups[groups.length - 1];
    if (!g || g.page !== s.page) { g = { page: s.page, items: [] }; groups.push(g); }
    g.items.push(s);
  }
  return { groups, done: done.length, total: all.length };
}

/* 같은 문단에서 나온 구절을 묶는다. 문단 정보가 없는 예전 구절은 한 쪽을 한 문단으로 본다. */
function proseGroups(items) {
  const out = [];
  for (const s of items) {
    const key = s.para ?? 'x';
    const last = out[out.length - 1];
    if (last && last.key === key) last.items.push(s); else out.push({ key, items: [s] });
  }
  return out;
}

export function refList(groups) {
  const seen = new Map();
  for (const g of groups) for (const s of g.items) for (const c of s.cites || []) {
    const k = c.docId || c.title;
    const e = seen.get(k) || { title: c.title, unit: c.unit || '쪽', pages: new Set() };
    e.pages.add(c.page); seen.set(k, e);
  }
  return [...seen.values()].map(e => `《${e.title}》 ${[...e.pages].sort((a, b) => a - b).join(', ')}${e.unit}`);
}

const head = (doc, groups) => {
  const lang = LANGS[doc.lang] || '';
  return { title: doc.title || '번역', meta: [doc.author, lang && '원문 언어: ' + lang, doc.genre].filter(Boolean).join(' · '), date: new Date().toLocaleDateString('ko-KR') };
};
const L = o => o.layers;

/* ---------- Markdown / 텍스트 ---------- */
function textLines(doc, groups, o, md) {
  const hd = head(doc, groups), unit = unitOf(doc);
  const bold = t => (md ? `**${t}**` : `[${t}]`);
  const out = [md ? `# ${hd.title}` : hd.title, ''];
  if (hd.meta) out.push(hd.meta, '');
  const multi = groups.length > 1;
  for (const g of groups) {
    if (multi) out.push(md ? `## ${g.page}${unit}` : `── ${g.page}${unit} ──`, '');
    if (o.layout === 'prose') {
      for (const pg of proseGroups(g.items)) {
        if (L(o).src) out.push(pg.items.map(s => s.src).join(' '), '');
        if (L(o).literal) out.push(pg.items.map(s => s.literal).filter(Boolean).join(' '), '');
        if (L(o).natural) out.push(pg.items.map(s => s.natural).join(' '), '');
      }
    } else if (o.layout === 'parallel') {
      if (md) {
        out.push('| 원문 | 번역 |', '|---|---|');
        const esc = t => String(t || '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
        for (const s of g.items) out.push(`| ${esc(s.src)} | ${esc([L(o).literal && s.literal && `(직역) ${s.literal}`, L(o).natural && s.natural, L(o).meaning && s.meaning && `(해석) ${s.meaning}`].filter(Boolean).join(' '))} |`);
        out.push('');
      } else {
        g.items.forEach((s, i) => { out.push(`${i + 1}. ${s.src}`); if (L(o).literal && s.literal) out.push(`   직역: ${s.literal}`); if (L(o).natural) out.push(`   ${s.natural}`); if (L(o).meaning && s.meaning) out.push(`   해석: ${s.meaning}`); out.push(''); });
      }
    } else {
      g.items.forEach((s, i) => {
        if (md) out.push(`#### ${i + 1}`, '');
        else out.push(`${i + 1}.`);
        if (L(o).src) out.push(`${bold('원문')} ${s.src}`, '');
        if (L(o).tokens && s.tokens?.length) out.push(`${bold('단어·구문')} ${tokensText(s)}`, '');
        if (L(o).literal && s.literal) out.push(`${bold('직역')} ${s.literal}`, '');
        if (L(o).natural) out.push(`${bold('번역')} ${s.natural}`, '');
        if (L(o).meaning && s.meaning) out.push(`${bold('해석')} ${s.meaning}`, '');
        if (L(o).cites && s.cites?.length) out.push(`참고: ${s.cites.map(citeText).join(', ')}`, '');
      });
    }
  }
  const refs = o.refList ? refList(groups) : [];
  if (refs.length) out.push(md ? '## 참고한 문헌' : '── 참고한 문헌 ──', '', ...refs.map(r => (md ? '- ' : '· ') + r), '');
  return out;
}
export const toMarkdown = (doc, groups, o) => textLines(doc, groups, o, true).join('\n');
export const toText = (doc, groups, o) => textLines(doc, groups, o, false).join('\n');

/* ---------- CSV (엑셀에서 한글이 깨지지 않게 BOM을 붙인다) ---------- */
export function toCsv(doc, groups, o) {
  const unit = unitOf(doc);
  const cols = [[unit, s => s.page], ['번호', (s, i) => i + 1]];
  if (L(o).src) cols.push(['원문', s => s.src]);
  if (L(o).tokens) cols.push(['단어·구문', tokensText]);
  if (L(o).literal) cols.push(['직역', s => s.literal || '']);
  if (L(o).natural) cols.push(['번역', s => s.natural]);
  if (L(o).meaning) cols.push(['해석', s => s.meaning || '']);
  if (L(o).cites) cols.push(['참고', s => (s.cites || []).map(citeText).join('; ')]);
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const rows = [cols.map(c => q(c[0])).join(',')];
  for (const g of groups) g.items.forEach((s, i) => rows.push(cols.map(c => q(c[1](s, i))).join(',')));
  return '﻿' + rows.join('\r\n');
}

/* ---------- 인쇄용(PDF로 저장) ---------- */
export function toPrintNode(doc, groups, o) {
  const hd = head(doc, groups), unit = unitOf(doc);
  const root = h('div', { class: 'pr' }, h('h1', { text: hd.title }), hd.meta ? h('div', { class: 'pr-meta', text: hd.meta }) : null);
  const multi = groups.length > 1;
  for (const g of groups) {
    if (multi) root.append(h('h2', { text: `${g.page}${unit}` }));
    if (o.layout === 'prose') {
      for (const pg of proseGroups(g.items)) {
        if (L(o).src) root.append(h('p', { class: 'pr-src', text: pg.items.map(s => s.src).join(' ') }));
        if (L(o).literal) { const t = pg.items.map(s => s.literal).filter(Boolean).join(' '); if (t) root.append(h('p', { class: 'pr-lit', text: t })); }
        if (L(o).natural) root.append(h('p', { class: 'pr-nat', text: pg.items.map(s => s.natural).join(' ') }));
      }
    } else if (o.layout === 'parallel') {
      const tb = h('table', { class: 'pr-par' }, h('thead', {}, h('tr', {}, h('th', { text: '원문' }), h('th', { text: '번역' }))));
      const body = h('tbody');
      for (const s of g.items) body.append(h('tr', {}, h('td', { class: 'pr-src', text: s.src }), h('td', {},
        L(o).literal && s.literal ? h('div', { class: 'pr-lit', text: s.literal }) : null,
        L(o).natural ? h('div', { class: 'pr-nat', text: s.natural }) : null,
        L(o).meaning && s.meaning ? h('div', { class: 'pr-mean', text: s.meaning }) : null)));
      tb.append(body); root.append(tb);
    } else {
      g.items.forEach((s, i) => {
        const seg = h('div', { class: 'pr-seg' });
        if (L(o).src) seg.append(h('div', { class: 'pr-src' }, h('span', { class: 'pr-n', text: i + 1 + '. ' }), s.src));
        if (L(o).tokens && s.tokens?.length) seg.append(h('div', { class: 'pr-toks' }, s.tokens.map(t => h('span', { class: 'pr-tok' }, h('span', { class: 'w', text: t.w }), h('span', { class: 'g', text: t.g })))));
        if (L(o).literal && s.literal) seg.append(h('div', { class: 'pr-lit' }, h('span', { class: 'pr-l', text: '직역 ' }), s.literal));
        if (L(o).natural) seg.append(h('div', { class: 'pr-nat', text: s.natural }));
        if (L(o).meaning && s.meaning) seg.append(h('div', { class: 'pr-mean', text: s.meaning }));
        if (L(o).cites && s.cites?.length) seg.append(h('div', { class: 'pr-cite', text: '참고: ' + s.cites.map(citeText).join(', ') }));
        root.append(seg);
      });
    }
  }
  const refs = o.refList ? refList(groups) : [];
  if (refs.length) root.append(h('h2', { text: '참고한 문헌' }), h('ul', {}, refs.map(r => h('li', { text: r }))));
  return root;
}

/* ---------- Word ---------- */
export async function toDocx(doc, groups, o) {
  const D = await import('docx');
  const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, BorderStyle, ShadingType, HeadingLevel, Footer, PageNumber, AlignmentType } = D;
  const hd = head(doc, groups), unit = unitOf(doc);
  const SRC = { ascii: 'Times New Roman', hAnsi: 'Times New Roman', eastAsia: '바탕' };
  const BODY = { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: '맑은 고딕' };
  const run = (text, { size = 10.5, bold, italics, color, font = BODY } = {}) => new TextRun({ text: String(text ?? ''), size: Math.round(size * 2), bold, italics, color, font });
  const para = (children, opt = {}) => new Paragraph({ children: Array.isArray(children) ? children : [children], spacing: { after: 80, line: 300 }, ...opt });
  const NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  const noBorders = { top: NONE, bottom: NONE, left: NONE, right: NONE };
  const LINE = { style: BorderStyle.SINGLE, size: 4, color: 'C9D3DC' };
  const lineBorders = { top: LINE, bottom: LINE, left: LINE, right: LINE };
  const W = 9638; // A4, 여백 2cm
  const children = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [run(hd.title, { size: 20, bold: true })], spacing: { after: 120 } }),
    hd.meta ? para(run(hd.meta, { size: 10, color: '5B6978' })) : null,
    para(run('내보낸 날: ' + hd.date, { size: 9, color: '8794A1' }), { spacing: { after: 240 } })
  ].filter(Boolean);

  const tokenTables = tokens => {
    const N = 6, out = [];
    for (let i = 0; i < tokens.length; i += N) {
      const chunk = tokens.slice(i, i + N);
      const cw = Math.floor(W / N);
      const cell = (t, k) => new TableCell({
        width: { size: cw, type: WidthType.DXA }, borders: noBorders, margins: { top: 30, bottom: 30, left: 90, right: 90 },
        shading: t.fill ? { type: ShadingType.CLEAR, fill: t.fill, color: 'auto' } : undefined,
        children: [new Paragraph({ spacing: { after: 0 }, children: [run(t.text, t.opt)] })]
      });
      const w = Array.from({ length: N }, (_, k) => chunk[k] ? { text: chunk[k].w, fill: 'E6EFF6', opt: { size: 10.5, font: SRC } } : { text: '' });
      const g = Array.from({ length: N }, (_, k) => chunk[k] ? { text: chunk[k].g, fill: 'E6EFF6', opt: { size: 8.5, color: '1D5F8C', bold: true } } : { text: '' });
      out.push(new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: Array(N).fill(cw), borders: { ...noBorders, insideHorizontal: NONE, insideVertical: NONE }, rows: [new TableRow({ children: w.map(cell), cantSplit: true }), new TableRow({ children: g.map(cell), cantSplit: true })] }));
      out.push(new Paragraph({ spacing: { after: 40 }, children: [run('', { size: 2 })] }));
    }
    return out;
  };

  const multi = groups.length > 1;
  for (const g of groups) {
    if (multi) children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 280, after: 140 }, children: [run(`${g.page}${unit}`, { size: 13, bold: true })] }));
    if (o.layout === 'prose') {
      for (const pg of proseGroups(g.items)) {
        if (L(o).src) children.push(para(run(pg.items.map(s => s.src).join(' '), { font: SRC, color: '444444' })));
        if (L(o).literal) { const t = pg.items.map(s => s.literal).filter(Boolean).join(' '); if (t) children.push(para(run(t, { size: 10, color: '6B7785' }))); }
        if (L(o).natural) children.push(para(run(pg.items.map(s => s.natural).join(' '), { size: 11 }), { spacing: { after: 200, line: 340 } }));
      }
    } else if (o.layout === 'parallel') {
      const half = Math.floor(W / 2);
      const th = t => new TableCell({ width: { size: half, type: WidthType.DXA }, borders: lineBorders, shading: { type: ShadingType.CLEAR, fill: 'EEF2F6', color: 'auto' }, margins: { top: 60, bottom: 60, left: 100, right: 100 }, children: [para(run(t, { bold: true, size: 10 }), { spacing: { after: 0 } })] });
      const rows = [new TableRow({ tableHeader: true, children: [th('원문'), th('번역')] })];
      for (const s of g.items) {
        const right = [];
        if (L(o).literal && s.literal) right.push(para(run(s.literal, { size: 9.5, color: '6B7785' })));
        if (L(o).natural) right.push(para(run(s.natural, { size: 11 })));
        if (L(o).meaning && s.meaning) right.push(para(run(s.meaning, { size: 9, color: '5B6978' })));
        if (!right.length) right.push(para(run('')));
        rows.push(new TableRow({ cantSplit: true, children: [
          new TableCell({ width: { size: half, type: WidthType.DXA }, borders: lineBorders, margins: { top: 60, bottom: 60, left: 100, right: 100 }, children: [para(run(s.src, { font: SRC }), { spacing: { after: 0 } })] }),
          new TableCell({ width: { size: half, type: WidthType.DXA }, borders: lineBorders, margins: { top: 60, bottom: 60, left: 100, right: 100 }, children: right })
        ] }));
      }
      children.push(new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: [half, half], rows }));
      children.push(new Paragraph({ children: [run('')] }));
    } else {
      g.items.forEach((s, i) => {
        if (L(o).src) children.push(para([run((i + 1) + '. ', { size: 9, bold: true, color: '1D5F8C' }), run(s.src, { size: 11.5, font: SRC })], { keepNext: true, spacing: { before: 200, after: 80 } }));
        if (L(o).tokens && s.tokens?.length) children.push(...tokenTables(s.tokens));
        if (L(o).literal && s.literal) children.push(para([run('직역  ', { size: 8.5, bold: true, color: '8794A1' }), run(s.literal, { size: 10, color: '5B6978' })], { indent: { left: 0 } }));
        if (L(o).natural) children.push(para(run(s.natural, { size: 11.5 }), { spacing: { before: 60, after: 100, line: 340 } }));
        if (L(o).meaning && s.meaning) children.push(new Paragraph({ spacing: { after: 100, line: 300 }, shading: { type: ShadingType.CLEAR, fill: 'F3F5F8', color: 'auto' }, children: [run(s.meaning, { size: 9.5, color: '3E4A57' })] }));
        if (L(o).cites && s.cites?.length) children.push(para(run('참고: ' + s.cites.map(citeText).join(', '), { size: 8.5, italics: true, color: '8794A1' })));
      });
    }
  }
  const refs = o.refList ? refList(groups) : [];
  if (refs.length) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 360, after: 140 }, children: [run('참고한 문헌', { size: 13, bold: true })] }));
    for (const r of refs) children.push(para(run('· ' + r, { size: 10 })));
  }
  const d = new Document({
    creator: '대역 서재', title: hd.title,
    styles: { default: { document: { run: { font: BODY, size: 21 } } } },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, color: '8794A1' })] })] }) },
      children
    }]
  });
  return Packer.toBlob(d);
}
