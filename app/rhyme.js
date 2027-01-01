'use strict';
/* ================= rhymes =================
   Finds rhymes by sound, not by spelling. The word list holds how each word is said, most used first: capitals are vowels, small letters are consonants,
   and a mark before a vowel means it's stressed. Word sounds from the CMU Pronouncing Dictionary. */
const RHYME = (() => {
  let L = null, M = null, one = null, loading; const VOW = /[A-O]/;
  const load = () => L ? Promise.resolve() : loading ||= fetch('rhymes.txt').then(r => { if (!r.ok) throw Error('rhymes'); return r.text(); }).then(t => { L = t.split('\n').map((s, i) => { const [w, p] = s.split(' '); return mk(w, p, i); }); M = new Map(L.map(x => [x.w, x])); one = L.filter(x => x.n === 1 && x.i < 17000); }).finally(() => { loading = null; });
  /* groups: one per syllable from the stressed one on, as [vowel, the consonants after it] */
  function mk(w, p, i) { let a = p.lastIndexOf("'"), b = p.lastIndexOf(','); if (a < 0) a = b; if (a < 0) { a = [...p].findLastIndex(c => VOW.test(c)); } const t = p.slice(a).replace(/[',]/g, ''), all = p.replace(/[',]/g, ''), on = p.slice(0, a).replace(/[',]/g, '').match(/[a-zSTZ]*$/)[0]; return { w, i, t, t2: b > a ? p.slice(b).replace(/[',]/g, '') : '', all, on, g: grp(t), n: (all.match(/[A-O]/g) || []).length }; }
  const grp = t => [...t.matchAll(/([A-O])([^A-O]*)/g)].map(m => [m[1], m[2]]);
  /* Word as typed to how it sounds. Dropped g's and slang endings still work; anything unknown borrows the sound of the longest matching ending. */
  function sound(w) {
    w = w.toLowerCase().replace(/’/g, "'").replace(/[^a-z']/g, ''); if (!w) return null; const plain = w.replace(/^'+|'+$/g, '').replace(/(.)\1\1+/g, '$1$1').replace(/^skrr/, 'skr'); let x = M.get(plain); if (x) return x;
    if (/in$/.test(plain) && (x = M.get(plain + 'g'))) { const p = x.all.replace(/x$/, 'n'); return { ...x, w: plain, all: p, t: x.t.replace(/x$/, 'n'), g: grp(x.t.replace(/x$/, 'n')) }; }
    for (const s of ["'s", 's', "'"]) if (plain.endsWith(s) && (x = M.get(plain.slice(0, -s.length)))) { const e = /[ptkfT]$/.test(x.t) ? 's' : 'z'; return { ...x, w: plain, t: x.t + e, all: x.all + e, g: grp(x.t + e) }; }
    for (let k = 1; k < plain.length - 1; k++) { const e = plain.slice(k); x = L.find(y => y.w.endsWith(e)); if (x) return { ...x, w: plain, guess: true }; } return null;
  }
  const V = c => c === 'J' ? 'C' : c, KIN = ['ptk', 'bdg', 'fTsS', 'vqzZ', 'mnx', 'lrwy', 'cjS'], kin = (a, b) => a === b ? 1 : KIN.some(k => k.includes(a) && k.includes(b)) ? .7 : 0;
  function end(a, b) { if (a === b) return 1; if (!a || !b) return Math.max(a.length, b.length) === 1 ? .45 : .2; const n = Math.max(a.length, b.length); let s = 0; for (let i = 1; i <= Math.min(a.length, b.length); i++) s += kin(a.at(-i), b.at(-i)); return s / n * .95; }
  function near(a, b) { if (a.length !== b.length) return 0; let s = 0; for (let i = 0; i < a.length; i++) { if (i ? V(a[i][0]) !== V(b[i][0]) : a[i][0] !== b[i][0]) return 0; s += end(a[i][1], b[i][1]); } return s / a.length; }
  const same = (x, y) => x.w === y.w || x.all === y.all || x.w.replace(/'?s$/, '') === y.w.replace(/'?s$/, '');
  function find(word) {
    const x = sound(word); if (!x) return null; const full = [], close = [];
    for (const y of L) { if (same(x, y)) continue; if (y.t === x.t) { if (y.on !== x.on || !y.on) full.push(y); continue; } if (x.t2 && (y.t === x.t2 || y.t2 === x.t2) || y.t2 && y.t2 === x.t) { close.push([y, .8]); continue; } const s = near(x.g, y.g); if (s >= .55) close.push([y, s]); }
    const often = (a, b) => a.i - b.i; full.sort(often); close.sort((a, b) => (b[1] - a[1]) * 9000 + a[0].i - b[0].i); return { x, full: full.slice(0, 60).map(y => y.w), close: close.slice(0, 60).map(y => y[0].w), two: two(x) };
  }
  /* Two short words that together sound like the end of a longer one: orange, door hinge. */
  const DULL = new Set("for your our you pre nor or'er yeah etc sea a i an the of to and is be it its it's he he's she's that that's as at by if in on or so do did has had have was were are am been does their there they we me us him his her who whom whose which what than then from shall per via non re de la el le un des den von van sir mr mrs st co inc ltd etc vs ie eg em en es ed ex id ms dr ve ll isn't don't can't won't i'm i'll i've i'd we'll we've we're you'll you're you've you'd they're who's what's there's let's ain't".split(' '));
  const SAID = 'door hinge,four inch,more cringe,store binge,one tree,sun key,one right,white knight,still fur'.split(','); /* the ones people really say go first */
  function two(x) {
    let g = x.g; if (g.length < 2 && x.n > 1) g = grp(x.all); if (g.length < 2 || g.length > 3) return []; if (g.length === 3) return []; const [[v1, mid], [v2, last]] = g, out = new Map();
    for (let k = 0; k <= mid.length; k++) { const a = mid.slice(0, k), on = mid.slice(k); if (!a && !'KILOFEMAD'.includes(v1)) continue;
      const A = one.filter(y => y.g[0][0] === v1 && !DULL.has(y.w) && y.i < 5000 && y.w.length > 2 && end(y.g[0][1], a) > .9).slice(0, 14), B = one.filter(y => !DULL.has(y.w) && y.w.length > 2 && V(y.g[0][0]) === V(v2) && end(y.g[0][1], last) > .62).map(y => [y, end(y.g[0][1], last) + (y.on === on ? .25 : 0)]).sort((p, q) => (q[1] - p[1]) * 30000 + p[0].i - q[0].i).slice(0, 16);
      A.forEach((p, i) => B.forEach(([q, s], j) => { if (p.w !== q.w) out.set(p.w + ' ' + q.w, Math.max(out.get(p.w + ' ' + q.w) || -99, s * 10 - Math.abs(i - j) * .9 - (i + j) * .35)); })); }
    for (const s of SAID) if (out.has(s)) out.set(s, 99); const used = {}; return [...out].sort((a, b) => b[1] - a[1]).filter(([p]) => p.split(' ').every(w => (used[w] = (used[w] || 0) + 1) < 4)).slice(0, 30).map(p => p[0]);
  }
  const beats = line => line.split(/\s+/).reduce((n, w) => { const s = w && sound(w); return n + (s ? s.n : 0); }, 0);
  return { load, find, beats, get ready() { return !!L; } };
})();
if (typeof window !== 'undefined') window.RHYME = RHYME;
