const STOP = new Set('the and for that with was were are this which from have has had not but his her they their them you your its our out all can will would could should been being there then than into upon also each any one who what when where how'.split(' '));

export function tokenize(s) {
  const out = [];
  const low = s.toLowerCase();
  for (const w of low.match(/[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]{3,}/gu) || []) {
    if (STOP.has(w)) continue;
    out.push(w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w);
  }
  for (const run of low.match(/[㐀-鿿぀-ヿ가-힯]+/g) || []) {
    if (run.length === 1) out.push(run);
    for (let i = 0; i < run.length - 1; i++) out.push(run.slice(i, i + 2));
  }
  return out;
}

export class Bm25 {
  constructor(paras) {
    this.paras = paras;
    this.tf = [];
    this.df = new Map();
    let total = 0;
    for (const p of paras) {
      const m = new Map();
      const toks = tokenize(p.text);
      total += toks.length;
      for (const t of toks) m.set(t, (m.get(t) || 0) + 1);
      for (const t of m.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
      this.tf.push({ m, len: toks.length });
    }
    this.avg = paras.length ? total / paras.length : 1;
  }
  search(query, k = 5, minScore = 1.5) {
    const q = [...new Set(tokenize(query))];
    const N = this.paras.length;
    const scored = [];
    for (let i = 0; i < N; i++) {
      const { m, len } = this.tf[i];
      let s = 0;
      for (const t of q) {
        const f = m.get(t);
        if (!f) continue;
        const df = this.df.get(t);
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * len / this.avg));
      }
      if (s >= minScore) scored.push({ p: this.paras[i], s });
    }
    scored.sort((a, b) => b.s - a.s);
    return scored.slice(0, k);
  }
}
