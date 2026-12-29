'use strict';
/* Sound engine: makes the built-in sounds, plays projects live, and renders them for export.
   Time inside a project is measured in "steps": 1 step = one 16th note, 16 steps = 1 bar. */
const SR = 44100;
const mtof = m => 440 * 2 ** ((m - 69) / 12);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* ---------- small DSP helpers ---------- */
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 2147483648 - 1; }; }
function biquad(x, type, f, q = 0.707) {
  const w = 2 * Math.PI * Math.min(f, SR * 0.45) / SR, c = Math.cos(w), a = Math.sin(w) / (2 * q);
  let b0, b1, b2; const a0 = 1 + a, a1 = -2 * c, a2 = 1 - a;
  if (type === 'lp') { b1 = 1 - c; b0 = b2 = b1 / 2; } else if (type === 'hp') { b1 = -(1 + c); b0 = b2 = -b1 / 2; } else { b0 = a; b1 = 0; b2 = -a; }
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i], y = (b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y; }
  return x;
}
const buf = sec => new Float32Array(Math.ceil(sec * SR));
function noise(sec, seed) { const r = rng(seed), b = buf(sec); for (let i = 0; i < b.length; i++) b[i] = r(); return b; }
function env(x, dec, att = 0) { for (let i = 0; i < x.length; i++) { const t = i / SR; x[i] *= Math.exp(-t / dec) * (att ? Math.min(1, t / att) : 1); } return x; }
function mix(out, x, g = 1, at = 0) { const o = Math.round(at * SR); for (let i = 0; i < x.length && i + o < out.length; i++) out[i + o] += x[i] * g; return out; }
function drive(x, k) { if (k) for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * (1 + k)); return x; }
function finish(x, peak = 0.9) {
  let m = 0; for (const v of x) m = Math.max(m, Math.abs(v));
  const n = x.length, f = Math.min(n, 400), g = m ? peak / m : 1;
  for (let i = 0; i < n; i++) x[i] *= g * (i > n - f ? (n - i) / f : 1);
  return x;
}
function toBuffer(...chans) {
  const b = new AudioBuffer({ length: chans[0].length, numberOfChannels: chans.length, sampleRate: SR });
  chans.forEach((c, i) => b.copyToChannel(c, i)); return b;
}

/* ---------- drums, synthesised from scratch ---------- */
const D = {
  kick({ hi = 180, lo = 48, sweep = .035, dec = .22, len = .6, click = .4, dr = 1, body = 0 }) {
    const o = buf(len); let ph = 0;
    for (let i = 0; i < o.length; i++) {
      const t = i / SR, f = lo + (hi - lo) * Math.exp(-t / sweep) + hi * 2.2 * Math.exp(-t / .004);
      ph += 2 * Math.PI * f / SR; o[i] = (Math.sin(ph) + body * Math.sin(ph * 2) * Math.exp(-t / .05)) * Math.exp(-Math.max(0, t - .03) / dec);
    }
    drive(o, dr); mix(o, env(biquad(noise(.02, 5), 'hp', 1800), .003), click); return finish(o, .95);
  },
  snare({ f = 190, tone = .7, dec = .09, nz = .9, nd = .12, hp = 900, len = .45, dr = .6 }) {
    const o = buf(len); let a = 0, b = 0;
    for (let i = 0; i < o.length; i++) {
      const t = i / SR, k = 1 + .9 * Math.exp(-t / .012); a += 2 * Math.PI * f * k / SR; b += 2 * Math.PI * f * 1.58 * k / SR;
      o[i] = tone * (Math.sin(a) + .55 * Math.sin(b)) * Math.exp(-t / dec);
    }
    const n = biquad(noise(len, 11), 'hp', hp), m = biquad(noise(len, 12), 'bp', 3600, .7);
    mix(o, env(n, nd), nz * .55); mix(o, env(m, nd * .6), nz * .9);
    mix(o, env(biquad(noise(.01, 13), 'hp', 3000), .002), .6); return finish(drive(o, dr), .9);
  },
  clap({ bp = 1500, dec = .11, q = 1.1, len = .5, gap = .011 }) {
    const o = buf(len);
    for (let k = 0; k < 4; k++) mix(o, env(biquad(noise(k === 3 ? .4 : .03, 21 + k), 'bp', bp, q), k === 3 ? dec : .006), k === 3 ? .8 : 1, k * gap);
    mix(o, env(biquad(noise(.3, 27), 'hp', 4000), dec * .5), .18, gap * 3); return finish(drive(o, .5), .85);
  },
  hat({ dec = .03, base = 330, hp = 7500, nz = .5, len }) {
    len = len || Math.min(1.2, dec * 7 + .03); const o = buf(len), rs = [2, 3, 4.16, 5.43, 6.79, 8.21];
    for (let i = 0; i < o.length; i++) { let v = 0; for (const r of rs) v += ((i / SR * base * r) % 1) < .5 ? 1 : -1; o[i] = v / 6; }
    mix(o, noise(len, 31), nz); biquad(o, 'hp', hp); biquad(o, 'hp', hp * .8); return finish(env(o, dec, .0006), .6);
  },
  tom({ f = 110, dec = .2, len = .6 }) {
    const o = buf(len); let p = 0;
    for (let i = 0; i < o.length; i++) { const t = i / SR; p += 2 * Math.PI * f * (1 + .7 * Math.exp(-t / .03)) / SR; o[i] = Math.sin(p) * Math.exp(-t / dec); }
    mix(o, env(biquad(noise(.05, 41), 'lp', 2500), .01), .3); return finish(drive(o, .6), .85);
  },
  rim({ f = 1700, dec = .012 }) {
    const o = buf(.12); for (let i = 0; i < o.length; i++) { const t = i / SR; o[i] = (Math.sin(2 * Math.PI * f * t) + .7 * Math.sin(2 * Math.PI * f * .29 * t)) * Math.exp(-t / dec); }
    mix(o, env(biquad(noise(.02, 45), 'bp', 2800, 1), .003), .8); return finish(o, .75);
  },
  crash({ dec = .55 }) {
    const L = noise(2.2, 51); const o = buf(2.2);
    for (let i = 0; i < o.length; i++) { let v = 0; for (const r of [2.1, 3.17, 4.33, 5.9, 7.31, 9.7]) v += ((i / SR * 417 * r) % 1) < .5 ? 1 : -1; o[i] = v / 9 + L[i] * .7; }
    biquad(o, 'hp', 4200); return finish(env(o, dec, .001), .6);
  },
  bell({ f = 560, dec = .14 }) { /* cowbell */
    const o = buf(.6); for (let i = 0; i < o.length; i++) { const t = i / SR, sq = x => (x % 1) < .5 ? 1 : -1; o[i] = (sq(t * f) + sq(t * f * 1.504)) * (.6 * Math.exp(-t / .015) + .5 * Math.exp(-t / dec)); }
    biquad(o, 'bp', f * 1.9, .9); return finish(drive(o, 1), .75);
  },
  shaker({ dec = .045 }) { return finish(env(biquad(noise(.2, 61), 'bp', 6500, .9), dec, .018), .55); },
};
function crush(x, bits, hold, lp) { const q = 2 ** bits; let h = 0; for (let i = 0; i < x.length; i++) { if (i % hold === 0) h = Math.round(x[i] * q) / q; x[i] = h; } return biquad(x, 'lp', lp); }
const dusty = x => finish(crush(drive(x, .8), 7, 2, 7500), .85);
const PAD_NAMES = ['Kick', 'Snare', 'Clap', 'Rim', 'Closed hat', 'Open hat', 'Shaker', 'Tom', 'Cowbell', 'Crash'];
const std = (k, s, c, r, h, o, sh, t, b, cr) => [() => D.kick(k), () => D.snare(s), () => D.clap(c), () => D.rim(r), () => D.hat(h), () => D.hat(o), () => D.shaker(sh), () => D.tom(t), () => D.bell(b), () => D.crash(cr)];
const KITS = {
  trap: { name: 'Trap', make: std({ hi: 210, lo: 46, dec: .2, click: .6, dr: 1.6 }, { f: 205, dec: .07, nd: .13, hp: 1400 }, { bp: 1700, dec: .13 }, {}, { dec: .022, hp: 8500 }, { dec: .16, hp: 7800 }, {}, { f: 95, dec: .26 }, { f: 587 }, {}) },
  house: { name: 'House', make: std({ hi: 240, lo: 50, dec: .17, sweep: .028, click: .5, dr: 1.2, len: .45 }, { f: 220, tone: .4, nd: .1, hp: 1800 }, { bp: 1250, dec: .16, q: .8 }, { f: 1900 }, { dec: .03, base: 360, hp: 7000 }, { dec: .13, base: 360, hp: 6500 }, { dec: .06 }, { f: 130 }, { f: 540 }, { dec: .7 }) },
  boombap: { name: 'Boom bap', make: std({ hi: 150, lo: 56, dec: .13, click: .5, dr: 2, body: .3, len: .4 }, { f: 178, tone: .9, dec: .1, nd: .1, hp: 700, dr: 1.4 }, { bp: 1150, dec: .09 }, { f: 1500 }, { dec: .035, base: 300, hp: 5200 }, { dec: .14, base: 300, hp: 5000 }, {}, { f: 105, dec: .16 }, { f: 520 }, { dec: .45 }).map(f => () => dusty(f())) },
  phonk: { name: 'Phonk', make: std({ hi: 230, lo: 44, dec: .3, click: .7, dr: 5 }, { f: 190, tone: .8, nd: .16, dr: 2.5 }, { bp: 1400, dec: .18 }, {}, { dec: .026, hp: 7600 }, { dec: .2, hp: 7000 }, {}, { f: 88, dec: .3 }, { f: 620, dec: .22 }, {}).map((f, i) => () => i === 9 ? f() : finish(drive(f(), 1.2), .92)) },
  electro: { name: 'Electro 80s', make: std({ hi: 110, lo: 52, dec: .42, sweep: .05, click: .15, dr: .3, len: 1.1 }, { f: 185, tone: .8, dec: .11, nd: .17, hp: 1000, dr: 0 }, { bp: 1000, dec: .2, q: 1.5 }, { f: 1750 }, { dec: .04, base: 270, hp: 6800, nz: .1 }, { dec: .28, base: 270, hp: 6500, nz: .1 }, {}, { f: 82, dec: .34, len: .9 }, { f: 555, dec: .2 }, { dec: .8 }) },
};
const kitCache = {};
function kitBuffer(kit, i) { const k = kit + i; return kitCache[k] || (kitCache[k] = toBuffer(KITS[kit].make[i]())); }
const kitPads = kit => PAD_NAMES.map((name, i) => ({ name, src: `kit:${kit}:${i}`, vol: [1, .85, .8, .7, .55, .5, .55, .8, .5, .6][i], semi: 0, off: 0, dur: 0, choke: i === 4 || i === 5 ? 1 : 0 }));

/* ---------- melodic instruments ---------- */
const INST = {
  piano: { name: 'Piano', group: 'Keys', gen: 'piano', r: .25, g: .8 },
  epiano: { name: 'Electric piano', group: 'Keys', osc: [['sine', 0, 0, 1]], fm: [[1, 1.4, .9], [14, .22, .07]], a: .002, d: 1.4, s: .12, r: .3, fc: 5200, g: .5, trem: 1 },
  organ: { name: 'Organ', group: 'Keys', osc: [['sine', -12, 0, .7], ['sine', 0, 0, 1], ['sine', 7, 0, .5], ['sine', 12, 0, .5], ['sine', 24, 0, .2]], a: .008, d: .1, s: .95, r: .06, fc: 6000, g: .22, vib: 3 },
  bells: { name: 'Glass bells', group: 'Keys', osc: [['sine', 0, 0, 1], ['sine', 12, 4, .3]], fm: [[3.5, 1.7, .5]], a: .001, d: 1.6, s: 0, r: .9, fc: 9000, g: .34 },
  musicbox: { name: 'Music box', group: 'Keys', osc: [['sine', 12, 0, 1], ['sine', 31, 0, .22]], fm: [[5.4, .8, .05]], a: .001, d: .7, s: 0, r: .5, fc: 9000, g: 0.6 },
  guitar: { name: 'Soft guitar', group: 'Strings', gen: 'guitar', r: .2, g: 1.5 },
  strings: { name: 'Strings', group: 'Strings', osc: [['sawtooth', 0, -9, 1], ['sawtooth', 0, 8, 1], ['sawtooth', -12, 3, .5], ['sawtooth', 12, -4, .25]], a: .16, d: .6, s: .85, r: .5, fc: 2300, g: 0.26, vib: 5, wide: 1 },
  pizz: { name: 'Pizzicato', group: 'Strings', osc: [['triangle', 0, 0, 1], ['sawtooth', 0, 5, .35]], a: .002, d: .16, s: 0, r: .12, fc: 900, fe: 2.4, fd: .06, g: 1.1 },
  b808: { name: '808 bass', group: 'Bass', osc: [['sine', 0, 0, 1], ['triangle', 12, 0, .07]], a: .002, d: 2.2, s: .25, r: .12, fc: 1400, g: .95, mono: 1, glide: .06, punch: 1, sat: 2.2 },
  sub: { name: 'Clean sub', group: 'Bass', osc: [['sine', 0, 0, 1]], a: .006, d: .3, s: .9, r: .08, fc: 700, g: .75, mono: 1, glide: .04 },
  reese: { name: 'Reese bass', group: 'Bass', osc: [['sawtooth', 0, -14, .8], ['sawtooth', 0, 13, .8], ['sine', -12, 0, .7]], a: .01, d: .3, s: .9, r: .1, fc: 620, q: 2, g: .36, mono: 1 },
  acid: { name: 'Acid bass', group: 'Bass', osc: [['sawtooth', 0, 0, 1]], a: .002, d: .35, s: .4, r: .06, fc: 320, fe: 3.2, fd: .16, q: 11, g: 0.5, mono: 1, glide: .05 },
  fbass: { name: 'Finger bass', group: 'Bass', osc: [['triangle', 0, 0, 1], ['sawtooth', 0, 0, .3], ['sine', 0, 0, .4]], a: .004, d: .6, s: .45, r: .07, fc: 480, fe: 1.8, fd: .09, g: .6, mono: 1 },
  pluck: { name: 'Pluck', group: 'Synth', osc: [['sawtooth', 0, -6, .7], ['square', 0, 6, .5]], a: .001, d: .25, s: 0, r: .18, fc: 700, fe: 3, fd: .1, q: 2, g: 0.75 },
  supersaw: { name: 'Super saw', group: 'Synth', osc: [['sawtooth', 0, -18, .6], ['sawtooth', 0, -8, .8], ['sawtooth', 0, 0, 1], ['sawtooth', 0, 9, .8], ['sawtooth', 0, 19, .6]], a: .008, d: .4, s: .8, r: .22, fc: 7000, g: 0.27, wide: 1 },
  lead: { name: 'Square lead', group: 'Synth', osc: [['square', 0, -5, .6], ['square', 0, 5, .6]], a: .005, d: .2, s: .8, r: .1, fc: 3800, g: 0.27, vib: 6, mono: 1, glide: .05 },
  whistle: { name: 'Whistle lead', group: 'Synth', osc: [['sine', 0, 0, 1], ['triangle', 12, 0, .1]], a: .02, d: .2, s: .9, r: .12, fc: 8000, g: .36, vib: 10, mono: 1, glide: .08 },
  chip: { name: 'Chiptune', group: 'Synth', osc: [['square', 0, 0, 1]], a: .001, d: .12, s: .5, r: .03, fc: 12000, g: 0.34 },
  cowlead: { name: 'Cowbell lead', group: 'Synth', osc: [['square', 0, 0, .7], ['square', 7, 4, .6]], a: .001, d: .2, s: 0, r: .1, fc: 2600, fe: .8, fd: .04, q: 3, g: 0.9, sat: 2 },
  pad: { name: 'Warm pad', group: 'Pads', osc: [['sawtooth', 0, -10, .7], ['sawtooth', 0, 11, .7], ['triangle', -12, 0, .7]], a: .5, d: 1, s: .85, r: 1.1, fc: 950, g: 0.32, wide: 1 },
  vox: { name: 'Choir pad', group: 'Pads', osc: [['sawtooth', 0, -8, .8], ['sawtooth', 0, 7, .8]], a: .22, d: .5, s: .9, r: .6, fc: 5000, g: 1.2, vib: 7, form: 1, wide: 1 },
  airy: { name: 'Airy pad', group: 'Pads', osc: [['triangle', 0, -6, 1], ['triangle', 12, 7, .5], ['sine', 19, 0, .16]], a: .7, d: 1, s: .8, r: 1.4, fc: 3200, g: .26, wide: 1 },
};
const noteCache = new Map();
function genNote(kind, midi) {
  const key = kind + midi; if (noteCache.has(key)) return noteCache.get(key);
  const f = mtof(midi); let L, R;
  if (kind === 'piano') {
    const len = clamp(4.2 - (midi - 40) * .035, 1.4, 4.5); L = buf(len); R = buf(len);
    const np = Math.min(18, Math.floor(15000 / f)), rand = rng(midi * 77 + 3);
    for (let n = 1; n <= np; n++) {
      const fn = f * n * Math.sqrt(1 + .00035 * n * n); if (fn > 16000) break;
      const amp = Math.exp(-(n - 1) * (.28 + (midi - 40) * .006)) * (n % 7 === 0 ? .3 : 1), dec = (2.4 * 2 ** ((60 - midi) / 20)) / (1 + .35 * (n - 1));
      for (let s = 0; s < 2; s++) {
        const w = 2 * Math.PI * fn * (1 + (s ? 1 : -1) * .00035) / SR, c = 2 * Math.cos(w), ph = rand() * 3; let y1 = Math.sin(ph - w), y2 = Math.sin(ph - 2 * w), e = amp * .5, e2 = amp * .2;
        const k = Math.exp(-1 / (dec * .35 * SR)), k2 = Math.exp(-1 / (dec * 1.6 * SR)), gl = s ? .6 : 1, gr = s ? 1 : .6;
        for (let i = 0; i < L.length; i++) { const y = c * y1 - y2; y2 = y1; y1 = y; const v = y * (e + e2); L[i] += v * gl; R[i] += v * gr; e *= k; e2 *= k2; }
      }
    }
    const th = env(biquad(noise(.06, midi), 'lp', 1400), .012); mix(L, th, .35); mix(R, th, .35);
    const at = Math.round(.0015 * SR); for (let i = 0; i < at; i++) { L[i] *= i / at; R[i] *= i / at; }
  } else {
    const len = 2.6, N = SR / f; L = buf(len); const n = Math.floor(N - .5), frac = N - .5 - n, line = noise(n / SR + .001, midi + 9).slice(0, n + 1);
    biquad(line, 'lp', 2600 + midi * 25); let p = 0, prev = 0; const damp = .9965 - Math.max(0, midi - 55) * .00012;
    for (let i = 0; i < L.length; i++) { const a = line[p], b = line[(p + 1) % n], v = a * (1 - frac) + b * frac; L[i] = a; const y = (v + prev) * .5 * damp; prev = v; line[p] = y; p = (p + 1) % n; }
    const body = biquad(Float32Array.from(L), 'bp', 210, 1.2); mix(L, body, .5); biquad(L, 'hp', 70);
    R = new Float32Array(L.length); const d = Math.round(.0006 * SR); for (let i = d; i < L.length; i++) R[i] = L[i - d];
  }
  let m = 0; for (let i = 0; i < L.length; i++) m = Math.max(m, Math.abs(L[i]), Math.abs(R[i]));
  for (let i = 0; i < L.length; i++) { const g = .7 / m * Math.min(1, (L.length - i) / 2000); L[i] *= g; R[i] *= g; }
  const b = toBuffer(L, R); noteCache.set(key, b); return b;
}

/* ---------- user samples ---------- */
const samples = new Map(); /* id -> {id,name,buffer} */
function srcBuffer(src) {
  if (!src) return null;
  if (src.startsWith('kit:')) { const [, k, i] = src.split(':'); return KITS[k] ? kitBuffer(k, +i) : null; }
  return samples.get(src)?.buffer || null;
}
/* Time-stretch without changing pitch (WSOLA). f > 1 makes it longer. */
function stretch(b, f) {
  if (Math.abs(f - 1) < .002) return b;
  const ch = [...Array(b.numberOfChannels).keys()].map(c => b.getChannelData(c)), n = b.length, W = 2048, H = W / 2, S = 420, outN = Math.floor(n * f);
  const out = ch.map(() => new Float32Array(outN + W)), win = Float32Array.from({ length: W }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / W));
  const m = ch.length > 1 ? Float32Array.from(ch[0], (v, i) => v + ch[1][i]) : ch[0]; let prev = 0;
  for (let k = 0; k * H < outN; k++) {
    let pos = Math.round(k * H / f);
    if (k) {
      const target = prev + H; let best = -Infinity, bp = pos;
      const score = p => { if (p < 0 || p + H >= n || target + H >= n) return -Infinity; let s = 0, e = 1e-6; for (let i = 0; i < H; i += 6) { s += m[p + i] * m[target + i]; e += m[p + i] * m[p + i]; } return s / Math.sqrt(e); };
      for (let d = -S; d <= S; d += 6) { const s = score(pos + d); if (s > best) { best = s; bp = pos + d; } }
      const c = bp; for (let d = -5; d <= 5; d++) { const s = score(c + d); if (s > best) { best = s; bp = c + d; } }
      pos = Math.max(0, bp);
    }
    prev = pos;
    for (let c = 0; c < ch.length; c++) for (let i = 0; i < W; i++) { const o = k * H + i; if (pos + i < n) out[c][o] += ch[c][pos + i] * (k === 0 && i < H ? 1 : win[i]); }
  }
  const r = new AudioBuffer({ length: outN, numberOfChannels: ch.length, sampleRate: b.sampleRate }); out.forEach((o, c) => r.copyToChannel(o.subarray(0, outN), c)); return r;
}
/* ---------- vocals: noise gate and pitch correction ---------- */
function gate(b, amt) { /* turns the quiet gaps between words down */
  const n = b.length, H = 441, src = b.getChannelData(0), lv = []; for (let i = 0; i < n; i += H) { let s = 0; for (let k = i; k < Math.min(n, i + H); k++) s += src[k] * src[k]; lv.push(Math.sqrt(s / H)); }
  const top = [...lv].sort((x, y) => y - x)[Math.floor(lv.length * .05)] || 0, th = top * (.02 + .13 * amt), floor = 1 - amt, out = new AudioBuffer({ length: n, numberOfChannels: b.numberOfChannels, sampleRate: b.sampleRate }); let hold = 0;
  const want = lv.map((v, i) => { if (v > th || (lv[i + 1] || 0) > th || (lv[i + 2] || 0) > th) hold = 14; else hold--; return hold > 0 ? 1 : floor; });
  for (let c = 0; c < b.numberOfChannels; c++) { const d = Float32Array.from(b.getChannelData(c)); let g = want[0]; for (let i = 0; i < n; i++) { const w = want[Math.floor(i / H)]; g += (w - g) * (w > g ? .004 : .0006); d[i] *= g; } out.copyToChannel(d, c); } return out;
}
/* Pitch track: one value per 10 ms, 0 where nothing is being sung. */
function pitchTrack(x, sr) {
  const D = 4, r = sr / D, n = Math.floor(x.length / D), y = new Float32Array(n); let a = 0, b2 = 0; const k = 1 - Math.exp(-2 * Math.PI * 1400 / sr); for (let i = 0; i < n * D; i++) { a += k * (x[i] - a); b2 += k * (a - b2); if (i % D === 0) y[i / D] = b2; }
  const W = 420, lo = Math.floor(r / 900), hi = Math.ceil(r / 70), hop = r / 100, out = []; const c = new Float32Array(hi + 2);
  for (let f = 0; f * hop + W + hi + 2 < n; f++) {
    const o = Math.floor(f * hop); let e0 = 0; for (let i = 0; i < W; i++) e0 += y[o + i] ** 2; if (e0 / W < 2e-5) { out.push(0); continue; }
    let e = 0, best = 0; for (let i = 0; i < W; i++) e += y[o + lo - 1 + i] ** 2;
    for (let l = lo - 1; l <= hi + 1; l++) { let s = 0; for (let i = 0; i < W; i += 2) s += y[o + i] * y[o + l + i]; c[l] = 2 * s / Math.sqrt(e0 * e + 1e-12); if (l >= lo && l <= hi && c[l] > best) best = c[l]; e += y[o + l + W] ** 2 - y[o + l] ** 2; }
    let p = 0; if (best > .72) for (let l = lo; l <= hi; l++) if (c[l] > best * .9 && c[l] >= c[l - 1] && c[l] >= c[l + 1]) { const den = c[l - 1] - 2 * c[l] + c[l + 1]; p = r / (l + (den ? .5 * (c[l - 1] - c[l + 1]) / den : 0)); break; } out.push(p);
  }
  for (let i = 1; i < out.length - 1; i++) { const m = [out[i - 1], out[i], out[i + 1]].sort((p, q) => p - q)[1]; if (Math.abs(out[i] - m) > m * .2) out[i] = m; } return out;
}
/* How far each moment of a pitch track has to move to land on the scale, as a playback ratio. The Autotune panel draws from this too. */
function tuneRatio(f0, amt, hard, key, steps, shift = 0) {
  const near = v => { let best = 99, r = v; for (let k = Math.floor(v) - 2; k <= v + 3; k++) if (steps.includes(((k - key) % 12 + 12) % 12) && Math.abs(k - v) < best) { best = Math.abs(k - v); r = k; } return r; };
  const ratio = new Float32Array(f0.length); let cor = 0, held = null, was = 0; const glide = 1 - Math.exp(-1 / (.5 + (1 - hard) * 14));
  for (let i = 0; i < f0.length; i++) { if (!f0[i]) { was = 0; held = null; ratio[i] = 1; continue; } const v = 69 + 12 * Math.log2(f0[i] / 440) + shift, t = near(v); if (held == null || Math.abs(v - held) > .62) held = t; const want = (held - v) * amt; cor = was ? cor + (want - cor) * glide : want * hard; was = 1; ratio[i] = 2 ** (cor / 12); } return ratio;
}
/* Pulls singing onto the notes of a scale by re-spacing its individual cycles (PSOLA), so words keep their speed and tone. */
function tune(b, amt, hard, key, steps, shift = 0) {
  const n = b.length, sr = b.sampleRate, ch = [...Array(b.numberOfChannels).keys()].map(c => b.getChannelData(c)), m = ch.length > 1 ? Float32Array.from(ch[0], (v, i) => (v + ch[1][i]) / 2) : ch[0], f0 = pitchTrack(m, sr), F = sr / 100;
  const ratio = tuneRatio(f0, amt, hard, key, steps, shift);
  const marks = [], per = []; let t = 0; while (t < n) { const f = f0[Math.floor(t / F)] || 0, p = f ? sr / f : sr / 120; let at = Math.round(t); if (f) { const R = Math.floor(p * (marks.length && per.at(-1).v ? .22 : .5)); let best = -9; for (let k = Math.max(0, at - R); k <= Math.min(n - 1, at + R); k++) if (m[k] > best) { best = m[k]; at = k; } } if (marks.length && at <= marks.at(-1)) at = marks.at(-1) + Math.max(1, Math.round(p * .5)); marks.push(at); per.push({ p, v: f > 0 }); t = at + p; }
  const out = ch.map(() => new Float32Array(n)), wsum = new Float32Array(n); let o = marks[0] || 0, j = 0;
  while (o < n && marks.length) { while (j < marks.length - 1 && Math.abs(marks[j + 1] - o) <= Math.abs(marks[j] - o)) j++; const { p, v } = per[j], L = Math.round(p), a = marks[j], q = Math.round(o); for (let k = -L; k < L; k++) { const s = a + k, d = q + k; if (s < 0 || s >= n || d < 0 || d >= n) continue; const w = .5 + .5 * Math.cos(Math.PI * k / L); for (let c = 0; c < ch.length; c++) out[c][d] += ch[c][s] * w; wsum[d] += w; } o += p / (v ? ratio[Math.min(ratio.length - 1, Math.floor(o / F))] || 1 : 1); }
  const r = new AudioBuffer({ length: n, numberOfChannels: ch.length, sampleRate: sr }); out.forEach((d, c) => { for (let i = 0; i < n; i++) d[i] /= Math.max(.5, wsum[i]); r.copyToChannel(d, c); }); return r;
}
const procCache = new Map();
function cookKey(c, tr, proj) { const au = tr?.chain ? chainTune(tr) : null, tn = tr?.chain ? au?.amt || 0 : tr?.tune || 0, hd = au ? au.spd : tr?.hard ?? .8, gt = tr?.chain ? 0 : tr?.gate || 0; return { tn, hd, gt, steps: SCALE_STEPS[proj.scale] || SCALE_STEPS.none, k: tn || gt ? `${c.smp}|${gt}|${tn}|${tn ? [hd, proj.key, proj.scale, c.semi || 0] : ''}` : '' }; }
/* The sample with its track's vocal processing applied. `proj` supplies the key to tune to. */
function cooked(c, tr, proj) {
  const s = samples.get(c.smp); if (!s) return [null, '']; const { k, tn, hd, gt, steps } = cookKey(c, tr, proj); if (!k) return [s.buffer, '']; if (procCache.has(k)) return [procCache.get(k), k];
  let b = s.buffer; if (gt) b = gate(b, gt); if (tn) b = tune(b, tn, hd, proj.key, steps, c.semi || 0); if (procCache.size > 12) procCache.delete(procCache.keys().next().value); procCache.set(k, b); return [b, k];
}
const SCALE_STEPS = { minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11], harm: [0, 2, 3, 5, 7, 8, 11], phryg: [0, 1, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], pent: [0, 3, 5, 7, 10], none: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
const clipCache = new Map();
function clipBuffer(c, tr, proj) {
  const [base, pk] = cooked(c, tr, proj); if (!base) return null;
  const r = 2 ** ((c.semi || 0) / 12), f = r / (c.speed || 1), key = `${c.smp}|${f.toFixed(4)}|${c.rev ? 1 : 0}|${pk}`;
  if (Math.abs(f - 1) < .002 && !c.rev) return base;
  if (clipCache.has(key)) return clipCache.get(key);
  let b = base;
  if (c.rev) { const x = new AudioBuffer({ length: b.length, numberOfChannels: b.numberOfChannels, sampleRate: b.sampleRate }); for (let i = 0; i < b.numberOfChannels; i++) x.copyToChannel(Float32Array.from(b.getChannelData(i)).reverse(), i); b = x; }
  b = stretch(b, f); if (clipCache.size > 24) clipCache.delete(clipCache.keys().next().value); clipCache.set(key, b); return b;
}

/* The same two steps, done by the worker ahead of time. clipBuffer() then finds the result waiting. */
const prepping = new Map();
function clipReady(c, tr, proj) { const s = samples.get(c.smp); if (!s) return true; const k = cookKey(c, tr, proj); if (k.k && !procCache.has(k.k)) return false; const f = 2 ** ((c.semi || 0) / 12) / (c.speed || 1); return Math.abs(f - 1) < .002 && !c.rev || c.rev || clipCache.has(`${c.smp}|${f.toFixed(4)}|0|${k.k}`); }
async function prepClip(c, tr, proj) {
  const s = samples.get(c.smp); if (!s || clipReady(c, tr, proj)) return; const { k, tn, hd, gt, steps } = cookKey(c, tr, proj), f = 2 ** ((c.semi || 0) / 12) / (c.speed || 1), key = `${c.smp}|${f.toFixed(4)}|0|${k}`, semi = c.semi || 0, pk = proj.key; if (prepping.has(key)) return prepping.get(key);
  const go = (async () => { let b = k && procCache.get(k) || s.buffer; if (k && !procCache.has(k)) { if (gt) b = await JOB('gate', b, gt); if (tn) b = await JOB('tune', b, tn, hd, pk, steps, semi); if (procCache.size > 12) procCache.delete(procCache.keys().next().value); procCache.set(k, b); } if (Math.abs(f - 1) >= .002 && !c.rev && !clipCache.has(key)) { b = await JOB('stretch', b, f); if (clipCache.size > 24) clipCache.delete(clipCache.keys().next().value); clipCache.set(key, b); } })().finally(() => prepping.delete(key)); prepping.set(key, go); return go;
}
const prepAll = proj => { const by = new Map(proj.tracks.map(t => [t.id, t])); return Promise.all(proj.clips.filter(c => c.smp && !c.mute && by.has(c.track)).map(c => prepClip(c, by.get(c.track), proj).catch(e => console.warn('prepare', e)))); };

/* ---------- mixer graph, the same live and for export ---------- */
const satCurves = {};
function satCurve(k) { const key = k.toFixed(2); if (satCurves[key]) return satCurves[key]; const n = 2049, c = new Float32Array(n), d = Math.tanh(1 + k); for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.tanh(x * (1 + k)) / d; } return satCurves[key] = c; }
const ceiling = (() => { const n = 4097, c = new Float32Array(n); for (let i = 0; i < n; i++) { const x = (i / (n - 1) * 2 - 1), a = Math.abs(x); c[i] = Math.sign(x) * (a < .8 ? a : .8 + .18 * Math.tanh((a - .8) / .18)); } return c; })();
const impulses = new Map(); function impulse(sec) { let b = impulses.get(sec); if (!b) { b = impulseOf(sec); if (impulses.size > 5) impulses.clear(); impulses.set(sec, b); } return b; }
function impulseOf(sec) {
  const n = Math.ceil(sec * SR), ch = [0, 1].map(c => { const r = rng(900 + c), x = new Float32Array(n); let lp = 0; for (let i = 0; i < n; i++) { const t = i / n, k = .75 * (1 - t) ** 1.5 + .06; lp += k * (r() - lp); x[i] = lp * (1 - t) ** 2.6 * Math.min(1, i / 300); } return x; });
  let e = 0; for (const v of ch[0]) e += v * v; const g = 1 / Math.sqrt(e) * .8; ch.forEach(x => { for (let i = 0; i < n; i++) x[i] *= g; }); return toBuffer(...ch);
}
/* Two group faders sit between the tracks and the song: every vocal, and everything that makes up the beat. */
const busOf = t => t.type === 'audio' && !t.beat ? 'vox' : 'beat', busGain = (p, t) => { const b = p.bus?.[busOf(t)]; return !b ? 1 : b.mute ? 0 : Math.min(4, Math.max(0, b.vol)) || 0; };
/* Linking, the way studio mixers do it. A track whose `out` names another channel plays into that one, at level `lv`, instead of straight into
   the song; with `also` it goes to both. p.links holds channels that have no clips of their own, made to sit a preset or plugins on. */
const LINK = {
  mk: (name, color, o) => ({ id: 'l' + Math.random().toString(36).slice(2, 9), type: 'audio', link: true, name, color, vol: .8488, pan: 0, mute: false, solo: false, lo: 0, mid: 0, hi: 0, cut: 1, drive: 0, comp: 0, rev: 0, dly: 0, duck: 0, chain: [], blend: 1, ...o }),
  get: (p, id) => p.links?.find(l => l.id === id) || p.tracks.find(l => l.id === id), to: (p, t) => t.out ? LINK.get(p, t.out) : undefined,
  /* every linked track between this one and the song */
  up(p, t) { const o = []; for (let l = LINK.to(p, t); l && !o.includes(l); l = LINK.to(p, l)) o.push(l); return o; },
  /* would sending `t` into `l` make a circle? */
  loops: (p, t, l) => l.id === t.id || LINK.up(p, l).some(x => x.id === t.id),
  feeds: (p, l) => [...p.tracks, ...p.links || []].filter(t => t.out === l.id),
  heard: (p, t, solo) => !t.mute && (!solo || t.solo || LINK.up(p, t).some(l => l.solo)),
  fed: (p, l) => p.tracks.some(t => t.out === l.id) || !!p.links?.some(t => t.out === l.id),
  fix(p) {
    const n = (v, a, b, d) => Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d, ids = new Set(p.tracks.map(t => t.id)); if (p.links != null) { p.links = (Array.isArray(p.links) ? p.links : []).filter(l => l && /^[a-z0-9]{1,40}$/i.test(l.id) && !ids.has(l.id) && ids.add(l.id)).slice(0, 24).map(l => { const o = { ...LINK.mk(String(l.name || 'Linked').slice(0, 40), /^#[0-9a-f]{6}$/i.test(l.color) ? l.color : '#6fc3ee'), id: l.id }; for (const k in LINK.R) if (k in l) o[k] = n(l[k], ...LINK.R[k]); o.mute = !!l.mute; o.solo = !!l.solo; o.chain = fxClean(l.chain).filter(i => i.k !== 'tune'); for (const k of ['fx', 'pre', 'out']) if (typeof l[k] === 'string') o[k] = l[k].slice(0, 40); if (l.lv != null) o.lv = l.lv; if (l.also) o.also = true; return o; }); if (!p.links.length) delete p.links; }
    for (const t of [...p.tracks, ...p.links || []]) if (t.out != null && (!LINK.get(p, t.out) || LINK.loops(p, t, LINK.get(p, t.out)))) delete t.out; for (const t of [...p.tracks, ...p.links || []]) { if (!t.out) { delete t.lv; delete t.also; } else { if (t.lv != null) t.lv = n(t.lv, 0, 1.25, 1); if (t.also) t.also = true; else delete t.also; } }
    if (p.rack != null) { p.rack = fxClean(p.rack).filter(i => i.k !== 'tune'); if (!p.rack.length) delete p.rack; } return p;
  },
  R: { vol: [0, 1.4, .8], pan: [-1, 1, 0], lo: [-15, 15, 0], mid: [-15, 15, 0], hi: [-15, 15, 0], cut: [0, 1, 1], low: [0, 1, 0], drive: [0, 1, 0], comp: [0, 1, 0], rev: [0, 1, 0], dly: [0, 1, 0], duck: [0, 1, 0], wide: [0, 1, 0], blend: [0, 1, 1], lof: [40, 800, 160], mif: [100, 8000, 1100], miq: [.2, 8, .8], m2: [-15, 15, 0], m2f: [400, 14000, 3000], m2q: [.2, 8, 1], hif: [1500, 16000, 5500], cx: [0, 1, 0], cth: [-60, 0, -20], cra: [1, 20, 3], cat: [.5, 100, 6], cre: [20, 1000, 160], cmk: [-6, 18, 0] }
};
class Graph {
  constructor(ctx, proj, dest) {
    this.ctx = ctx; this.ch = new Map(); this.live = new Set(); this.audio = new Set(); this.choke = {}; this.mono = {};
    const G = (v = 1) => { const g = ctx.createGain(); g.gain.value = v; return g; }; this.G = G;
    this.master = G(proj.vol); const lim = ctx.createDynamicsCompressor(); lim.threshold.value = -4; lim.knee.value = 3; lim.ratio.value = 14; lim.attack.value = .003; lim.release.value = .12;
    const cl = ctx.createWaveShaper(); cl.curve = ceiling; this.an = ctx.createAnalyser(); this.an.fftSize = 1024;
    this.lim = lim; this.cl = cl; this.mon = G(); this.gate = G(); this.rk = new Chain(ctx, G); this.rk.own = { id: 'song', name: 'Song' }; this.mch = new Chain(ctx, G); this.master.connect(this.rk.in); this.rk.out.connect(this.mch.in); this.mch.out.connect(lim).connect(cl).connect(this.an).connect(this.gate).connect(this.mon).connect(dest);
    this.revIn = G(); this.conv = ctx.createConvolver(); this.conv.normalize = false; const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 220; this.revIn.connect(hp).connect(this.conv).connect(this.master);
    this.dlyIn = G(); const l = ctx.createDelay(3), r = ctx.createDelay(3), fb = G(), lp = ctx.createBiquadFilter(), pl = ctx.createStereoPanner(), pr = ctx.createStereoPanner(); lp.type = 'lowpass'; lp.frequency.value = 3800; pl.pan.value = -.7; pr.pan.value = .7;
    this.dlyIn.connect(l); l.connect(pl).connect(this.master); l.connect(r); r.connect(pr).connect(this.master); r.connect(lp).connect(fb).connect(l); Object.assign(this, { dl: l, dr: r, fb });
    this.sync(proj, true);
  }
  set(p, v, now) { if (now) p.value = v; else p.setTargetAtTime(v, this.ctx.currentTime, .015); }
  sync(proj, now) {
    this.proj = proj; this.set(this.master.gain, proj.vol, now);
    /* Mastering replaces the safety limiter with its own chain. `raw` is the bare mix, used to measure it. */
    const own = proj.raw || proj.master?.on; if (this.own !== own) { this.own = own; this.lim.threshold.value = own ? 0 : -4; this.lim.ratio.value = own ? 1 : 14; this.lim.knee.value = own ? 0 : 3; this.cl.curve = own ? null : ceiling; } this.rk.sync(proj.rack, 1, proj.bpm, now); this.mch.sync(proj.raw ? [] : masterList(proj.master), 1, proj.bpm, now);
    if (this.revSize !== proj.rev) { this.revSize = proj.rev; this.conv.buffer = impulse(proj.rev); }
    const d = 60 / proj.bpm * proj.dly; this.set(this.dl.delayTime, Math.min(3, d), now); this.set(this.dr.delayTime, Math.min(3, d), now); this.set(this.fb.gain, proj.dfb, now);
    const all = [...proj.tracks, ...proj.links || []], solo = all.some(t => t.solo);
    for (const t of all) {
      let c = this.ch.get(t.id), fresh = now;
      if (!c) {
        fresh = true; const x = this.ctx, bq = (type, f, q) => { const b = x.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q) b.Q.value = q; return b; };
        c = { in: this.G(), hub: this.G(), own: this.G(), sat: x.createWaveShaper(), hp: bq('highpass', 10, .7), wl: x.createDelay(.1), wr: x.createDelay(.1), wg: this.G(0), lo: bq('lowshelf', 160), mid: bq('peaking', 1100, .8), m2: bq('peaking', 3000, 1), hi: bq('highshelf', 5500), cut: bq('lowpass', 20000, .7), comp: x.createDynamicsCompressor(), vol: this.G(), duck: this.G(), pan: x.createStereoPanner(), post: this.G(), rev: this.G(0), dly: this.G(0), an: x.createAnalyser() };
        c.comp.attack.value = .006; c.comp.release.value = .16; c.comp.knee.value = 8; c.an.fftSize = 512;
        c.wl.delayTime.value = .013; c.wr.delayTime.value = .021; const pL = x.createStereoPanner(), pR = x.createStereoPanner(); pL.pan.value = -1; pR.pan.value = 1; c.duck.connect(c.wg); c.wg.connect(c.wl).connect(pL).connect(c.pan); c.wg.connect(c.wr).connect(pR).connect(c.pan);
        c.in.connect(c.own).connect(c.hub).connect(c.sat); c.sat.connect(c.hp).connect(c.lo).connect(c.mid).connect(c.m2).connect(c.hi).connect(c.cut).connect(c.comp).connect(c.vol).connect(c.duck).connect(c.pan); c.pan.connect(c.post); c.pan.connect(c.an); c.rev.connect(this.revIn); c.dly.connect(this.dlyIn); this.ch.set(t.id, c);
      }
      if (!c.chain && (t.type === 'audio' || t.chain?.length)) { c.chain = new Chain(this.ctx, this.G); c.chain.own = c; c.hub.disconnect(); c.hub.connect(c.chain.in); c.chain.out.connect(c.sat); } c.id = t.id; c.name = t.name;
      c.chain?.sync(t.chain, t.blend ?? 1, proj.bpm, fresh);
      const k = t.drive || 0; if (c.k !== k) { c.k = k; c.sat.curve = k ? satCurve(k * 8) : null; }
      this.set(c.hp.frequency, t.low ? 40 * 2 ** (t.low * 4) : t.link ? 0 : 10, fresh); this.set(c.wg.gain, (t.wide || 0) * .8, fresh); this.set(c.lo.gain, t.lo, fresh); this.set(c.mid.gain, t.mid, fresh); this.set(c.hi.gain, t.hi, fresh); this.set(c.m2.gain, t.m2 || 0, fresh);
      this.set(c.lo.frequency, t.lof || 160, fresh); this.set(c.mid.frequency, t.mif || 1100, fresh); this.set(c.mid.Q, t.miq || .8, fresh); this.set(c.m2.frequency, t.m2f || 3000, fresh); this.set(c.m2.Q, t.m2q || 1, fresh); this.set(c.hi.frequency, t.hif || 5500, fresh); this.set(c.cut.frequency, t.link && t.cut >= 1 ? this.ctx.sampleRate / 2 : 120 * 2 ** (t.cut * 7.4), fresh);
      const cx = !!t.cx; this.set(c.comp.threshold, cx ? t.cth : -34 * t.comp, fresh); this.set(c.comp.ratio, cx ? t.cra : 1 + 5 * t.comp, fresh); this.set(c.comp.attack, cx ? t.cat / 1000 : .006, fresh); this.set(c.comp.release, cx ? t.cre / 1000 : .16, fresh);
      this.set(c.vol.gain, !(t.link ? !t.mute : LINK.heard(proj, t, solo) || !t.mute && all.some(x => x.solo && LINK.up(proj, x).includes(t))) ? 0 : t.vol ** 1.6 * 1.3 * (t.link ? 1 : busGain(proj, t)) * (cx ? 10 ** (t.cmk / 20) : 1), fresh); this.set(c.pan.pan, t.pan, fresh); this.set(c.rev.gain, t.rev ** 1.5, fresh); this.set(c.dly.gain, t.dly ** 1.5, fresh);
    }
    for (const [id, c] of this.ch) if (!all.some(t => t.id === id)) { c.pan.disconnect(); c.post.disconnect(); c.chain?.end(); this.ch.delete(id); }
    if (this.want && this.units().some(u => !u.run)) this.flow(true); else this.wire();
  }
  units() { return [...this.ch.values()].map(c => c.chain).concat(this.rk).filter(Boolean).flatMap(c => c.units).filter(u => u.go); }
  /* Joins every channel to where it plays: a linked track or the song. Installed plugins hold sound up for a moment,
     so everything that isn't held up waits for them and the song stays together. */
  wire() {
    const p = this.proj, all = [...p.tracks, ...p.links || []], F = this.flowing, CMP = 264 / this.ctx.sampleRate, /* a channel's compressor looks this far ahead */ tot = new Map(), into = new Map(), fed = l => LINK.fed(p, l);
    const late = l => { if (into.has(l.id)) return into.get(l.id); into.set(l.id, 0); const v = Math.max(0, ...all.filter(t => t.out === l.id && LINK.to(p, t)).map(sum)); into.set(l.id, v); return v; }, sum = t => { if (!tot.has(t.id)) tot.set(t.id, (fed(t) ? late(t) + CMP : 0) + (F ? this.ch.get(t.id).chain?.lat || 0 : 0)); return tot.get(t.id); };
    const base = Math.max(0, ...all.map(sum)); this.lat = base + (F ? this.rk.lat : 0); this.rk.even(); this.base = base;
    const D = (c, k, v) => { if (v > 1e-5 && !c[k]) { c[k] = this.ctx.createDelay(8); c.to = undefined; } if (c[k] && c[k].v !== v) c[k].delayTime.value = c[k].v = v; };
    for (const t of all) {
      const c = this.ch.get(t.id), l = LINK.to(p, t), d = l && this.ch.get(l.id); c.inl = fed(t) ? late(t) + CMP : 0; c.late = sum(t); c.chain?.even(); D(c, 'od', (d ? late(l) : base) - c.late); D(c, 'sd', base - c.late);
      /* the channel's own clips wait for whatever plays into it */
      if (c.inl > 1e-5 && !c.id2) { c.id2 = this.ctx.createDelay(8); c.own.disconnect(); c.own.connect(c.id2).connect(c.hub); } if (c.id2 && c.id2.v !== c.inl) c.id2.delayTime.value = c.id2.v = c.inl;
      c.og ||= this.G(); this.set(c.og.gain, l ? t.lv ?? 1 : 1, c.to === undefined); const to = d ? d.hub : this.master, sig = d && t.also ? 1 : 0; if (c.to === to && c.also === sig) continue; c.to = to; c.also = sig; c.post.disconnect(); c.od?.disconnect(); c.sd?.disconnect(); c.og.disconnect(); (c.od ? c.post.connect(c.od) : c.post).connect(c.og).connect(to); const s = c.sd ? c.post.connect(c.sd) : c.post; s.connect(c.rev); s.connect(c.dly); if (sig) s.connect(this.master);
    }
  }
  /* Installed plugins only work while the song plays. The rest of the time sound passes straight through, so keys and the mic stay quick. */
  flow(on, from) {
    clearTimeout(this.ft); this.want = on; const g = this.gate.gain, t = this.ctx.currentTime, up = at => { g.setValueAtTime(0, at); g.linearRampToValueAtTime(1, at + .006); }, again = () => { for (const c of [...this.ch.values()].map(c => c.chain).concat(this.rk)) if (c) c.t0 = null; this.wire(); };
    if (on) { const us = this.units(); if (!us.length) { if (this.flowing) { this.flowing = false; again(); } return; } this.flowing = true; for (const u of us) u.go(); again(); g.cancelScheduledValues(t); g.setValueAtTime(0, t); return up(Math.max(t + .02, (from || t) + this.lat - .012)); }
    if (!this.flowing) return; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + .005); this.ft = setTimeout(() => { this.flowing = false; for (const u of this.units()) u.off(); again(); up(this.ctx.currentTime + .02); }, 14);
  }
  keep(src, nodes, set = this.live) { const v = { src, nodes }; set.add(v); src[src.length - 1].onended = () => { set.delete(v); nodes.forEach(n => n.disconnect()); }; return v; }
  duckAll(t) { for (const tr of this.proj.tracks) if (tr.duck) { const g = this.ch.get(tr.id)?.duck.gain; if (g) { const at = t + (this.ch.get(tr.id).late || 0); g.setTargetAtTime(1 - tr.duck, at, .004); g.setTargetAtTime(1, at + .06, .07); } } }
  pad(tr, i, t, vel) {
    const p = tr.pads[i], b = p && srcBuffer(p.src), c = this.ch.get(tr.id); if (!b || !c) return;
    const s = this.ctx.createBufferSource(), g = this.G(vel ** 1.4 * p.vol); s.buffer = b; s.playbackRate.value = 2 ** ((p.semi || 0) / 12); s.connect(g).connect(c.in);
    if (p.choke) { const k = tr.id + ':' + p.choke; this.choke[k]?.gain.setTargetAtTime(0, t, .006); this.choke[k] = g; }
    if (p.dur) { const d = p.dur / s.playbackRate.value; g.gain.setTargetAtTime(0, t + Math.max(0, d - .004), .002); s.start(t, p.off, p.dur); } else s.start(t, p.off || 0);
    if (i === 0) this.duckAll(t); return this.keep([s], [s, g]);
  }
  /* A melodic note. Returns a handle whose release(t) ends it early (used for live playing). */
  note(tr, midi, t, dur, vel) {
    const c = this.ch.get(tr.id); if (!c) return; const x = this.ctx, y = tr.syn || {}; if (tr.inst === 'vst') return VST.hear(this, tr, midi, t, dur, vel); midi += (y.tr || 0); if (tr.inst === 'sf') { const f = samples.get(tr.smp)?.font; return f && sfNote(this, tr, f, midi, t, dur, vel); }
    const smp = tr.inst === 'sampler', I = smp ? { r: .03, g: .9 } : INST[tr.inst] || INST.piano, rel = (I.r || .1) + (y.r || 0), amp = this.G(0), out = this.G(1), end = t + Math.max(.02, dur), pk = I.g * (.25 + .75 * vel) * vel ** .5;
    const nodes = [amp, out], srcs = []; amp.connect(out).connect(c.in); const a = Math.min((I.a || .001) + (y.a || 0), Math.max(.001, dur * .9));
    const stopAt = end + rel * 1.6 + .05;
    if (I.mono) { const m = this.mono[tr.id]; if (m && m.end > t - .005) m.out.gain.setTargetAtTime(0, t, .006); }
    amp.gain.setValueAtTime(0, t); amp.gain.linearRampToValueAtTime(pk, t + a);
    if (smp || I.gen) {
      const b = smp ? srcBuffer(tr.smp) : genNote(I.gen, clamp(midi, 21, 108)); if (!b) return; const s = x.createBufferSource(); s.buffer = b; if (smp) s.playbackRate.value = 2 ** ((midi - (tr.root || 60)) / 12);
      let f = null; if (y.cut) { f = x.createBiquadFilter(); f.frequency.value = clamp(5000 * 2 ** y.cut, 80, 19000); s.connect(f).connect(amp); nodes.push(f); } else s.connect(amp);
      const one = smp && tr.one; if (!one) { amp.gain.setTargetAtTime(0, end, rel / 4); s.start(t); s.stop(stopAt); } else s.start(t); srcs.push(s); nodes.push(s);
    } else {
      amp.gain.setTargetAtTime(pk * I.s, t + a, I.d / 2.5); amp.gain.setTargetAtTime(0, end, rel / 4);
      const f = x.createBiquadFilter(), base = clamp(I.fc * 2 ** ((midi - 60) / 36 + (y.cut || 0)), 60, 19000); f.type = 'lowpass'; f.Q.value = I.q || .5; nodes.push(f);
      if (I.fe) { f.frequency.setValueAtTime(clamp(base * 2 ** (I.fe * (.5 + vel / 2)), 60, 19000), t); f.frequency.setTargetAtTime(base, t, I.fd); } else f.frequency.value = base;
      let last = f; if (I.sat) { const w = x.createWaveShaper(); w.curve = satCurve(I.sat); last.connect(w); last = w; nodes.push(w); }
      if (I.form) { const sum = this.G(1); for (const [ff, q, g] of [[640, 7, 1], [1150, 9, .6], [2700, 10, .35]]) { const b = x.createBiquadFilter(), gg = this.G(g); b.type = 'bandpass'; b.frequency.value = ff; b.Q.value = q; last.connect(b).connect(gg).connect(sum); nodes.push(b, gg); } last = sum; nodes.push(sum); }
      last.connect(amp); let lfo = null;
      if (I.vib) { lfo = x.createOscillator(); lfo.frequency.value = 5.2; const lg = this.G(0); lg.gain.setValueAtTime(0, t + .15); lg.gain.linearRampToValueAtTime(I.vib, t + .5); lfo.connect(lg); nodes.push(lfo, lg); lfo.start(t); lfo.stop(stopAt); srcs.push(lfo); lfo = lg; }
      const pf = I.glide && this.mono[tr.id]?.end > t + .001 ? this.mono[tr.id].f : 0;
      I.osc.forEach(([type, semi, det, g], i) => {
        const o = x.createOscillator(), og = this.G(g), fr = mtof(midi + semi); o.type = type; o.detune.value = det;
        if (I.punch && !pf) { o.frequency.setValueAtTime(fr * 2.6, t); o.frequency.setTargetAtTime(fr, t, .012); } else if (pf) { o.frequency.setValueAtTime(pf * 2 ** (semi / 12), t); o.frequency.exponentialRampToValueAtTime(fr, t + I.glide); } else o.frequency.value = fr;
        if (lfo) lfo.connect(o.detune);
        if (I.fm) for (const [ratio, idx, dec] of I.fm) { const m = x.createOscillator(), mg = this.G(0), top = idx * fr * (.4 + .6 * vel); m.frequency.value = fr * ratio; mg.gain.setValueAtTime(top, t); mg.gain.setTargetAtTime(top * .08, t, dec / 2); m.connect(mg).connect(o.frequency); m.start(t); m.stop(stopAt); nodes.push(m, mg); srcs.push(m); }
        if (I.wide) { const p = x.createStereoPanner(); p.pan.value = (i % 2 ? .6 : -.6) * (I.osc.length > 1 ? 1 : 0); o.connect(og).connect(p).connect(f); nodes.push(p); } else o.connect(og).connect(f);
        o.start(t); o.stop(stopAt); nodes.push(o, og); srcs.push(o);
      });
    }
    this.mono[tr.id] = { out, end, f: mtof(midi) }; const v = this.keep(srcs, nodes);
    v.release = tt => { out.gain.setTargetAtTime(0, tt, rel / 4); for (const s of srcs) try { s.stop(tt + rel * 1.6 + .05); } catch { } if (this.mono[tr.id]?.out === out) this.mono[tr.id].end = tt; };
    return v;
  }
  /* Part of an audio clip, from step `from` to step `to`, starting at time t. */
  clip(tr, c, from, to, t, sps) {
    if (this.onmiss && !clipReady(c, tr, this.proj)) return this.onmiss(c, tr); const b = clipBuffer(c, tr, this.proj), ch = this.ch.get(tr.id); if (!b || !ch) return;
    const r = 2 ** ((c.semi || 0) / 12), into = (from - c.start) * sps, len = c.len * sps, off = (c.off || 0) + into, dur = Math.min((to - from) * sps, b.duration / r - off); if (dur <= .001) return;
    const s = this.ctx.createBufferSource(), g = this.G(0), G = c.gain ?? 1, fi = Math.max(.003, c.fi || 0), fo = Math.max(.004, c.fo || 0), at = u => G * Math.min(1, u / fi, Math.max(0, len - u) / fo);
    s.buffer = b; s.playbackRate.value = r; s.connect(g).connect(ch.in); const pts = [into, into + dur]; for (const p of [fi, len - fo, into + .003]) if (p > into && p < into + dur) pts.push(p); pts.sort((a, b) => a - b);
    g.gain.setValueAtTime(0, t); pts.forEach((u, i) => g.gain.linearRampToValueAtTime(i === 0 ? (into < .003 ? 0 : .0001) : at(u), t + u - into)); g.gain.linearRampToValueAtTime(0, t + dur + .004);
    s.start(t, off * r, (dur + .004) * r); return this.keep([s], [s, g], this.audio);
  }
  /* Takes a track's channel out of the mixer while a finished copy plays instead, so its effects cost nothing. */
  park(ids, on) { for (const [id, c] of this.ch) { const p = ids.has(id) && on; if (!!c.parked === p) continue; c.parked = p; c.pan.disconnect(); if (!p) { c.pan.connect(c.post); c.pan.connect(c.an); } } }
  stopSet(set, t) { for (const v of [...set]) { const g = v.nodes.find(n => n instanceof GainNode); for (const s of v.src) try { s.stop(t + .03); } catch { } if (g) { try { g.gain.cancelAndHoldAtTime ? g.gain.cancelAndHoldAtTime(t) : g.gain.cancelScheduledValues(t); } catch { } g.gain.setTargetAtTime(0, t, .006); } } }
  stopAll() { const t = this.ctx.currentTime; this.stopSet(this.live, t); this.stopSet(this.audio, t); this.mono = {}; this.choke = {}; for (const c of this.ch.values()) { c.duck.gain.cancelScheduledValues(t); c.duck.gain.setTargetAtTime(1, t, .01); } }
}
const swingAt = (proj, s) => Math.floor(s + 1e-6) % 2 ? proj.swing * .5 : 0;
/* Schedule everything that starts in steps [a, b); step a sounds at time t. `fresh` also picks up audio clips already under way. */
function schedule(g, proj, clips, a, b, t, stop, fresh) {
  const sps = 15 / proj.bpm, by = new Map(proj.tracks.map(x => [x.id, x])); for (const c of g.ch.values()) c.chain?.anchor(t - a * sps + (c.inl || 0), t); g.rk?.anchor(t - a * sps + (g.flowing ? g.base : 0), t);
  for (const c of clips) {
    const tr = by.get(c.track); if (!tr || c.mute || c.track === g.skip || g.vst?.has(c.track) || c.start >= b || c.start + c.len <= a) continue;
    if (tr.type === 'audio') { if (c.start >= a || fresh) { const f = Math.max(a, c.start); g.clip(tr, c, f, Math.min(c.start + c.len, stop), t + (f - a) * sps, sps); } continue; }
    const p = proj.pats[c.pat]; if (!p) continue; const L = p.len, off = c.off || 0, r0 = Math.max(a, c.start) - c.start + off, r1 = Math.min(b, c.start + c.len) - c.start + off, endR = c.len + off;
    for (let k = Math.floor(r0 / L); k * L < r1; k++) for (const n of p.notes) {
      const s = k * L + n.s; if (n.s >= L || s < r0 || s >= r1) continue; const abs = c.start + s - off, tt = Math.max(0, t + (abs - a + swingAt(proj, abs)) * sps);
      if (tr.type === 'drum') g.pad(tr, n.p, tt, n.v); else g.note(tr, n.p, tt, Math.min(n.l, endR - s, stop - abs) * sps, n.v);
    }
  }
}
const songEnd = proj => proj.clips.reduce((m, c) => Math.max(m, c.start + c.len), 0);

/* ---------- export ---------- */
const LATENCY = .012;
async function render(proj, from, to, tail, onProgress) {
  /* The mixer needs a moment to settle and its limiters delay the sound by 12 ms, so render a silent lead-in and trim both off. */
  await prepAll(proj); const PRE = .3, sps = 15 / proj.bpm, dur = (to - from) * sps + tail, size = Math.ceil((dur + PRE + .02 + (proj.links?.length || 0) * .006) * SR), vs = await VST.printAll(proj, from, to, tail), steps = VST.steps(proj), done = new Map(), all = steps.length + 1; let late = 0;
  /* Installed plugins in the middle of a chain: mix as far as each one, run that through the plugin, and carry on from there. */
  const pass = async (taps, at) => {
    const ctx = new OfflineAudioContext(taps ? taps.length * 2 : 2, size, SR); if (proj.master?.on || proj.rack?.length || [...proj.tracks, ...proj.links || []].some(t => t.chain?.length)) await fxLoad(ctx); let dest = ctx.destination;
    if (taps) { dest = ctx.createGain(); const m = ctx.createChannelMerger(taps.length * 2); m.connect(ctx.destination); ctx.taps = new Map(taps.map((k, i) => [k, n => { const s = ctx.createChannelSplitter(2); n.connect(s); s.connect(m, 0, i * 2); s.connect(m, 1, i * 2 + 1); }])); } ctx.done = done;
    const g = new Graph(ctx, proj, dest); g.vst = vs; for (const [id, b] of vs) { const s = ctx.createBufferSource(); s.buffer = b; s.connect(g.ch.get(id).in); s.start(PRE); }
    const chunk = 8, n = Math.ceil((to - from) / chunk), part = i => schedule(g, proj, proj.clips, from + i * chunk, Math.min(to, from + (i + 1) * chunk), PRE + i * chunk * sps, to, i === 0); part(0);
    for (let i = 1; i < n; i++) { if (ctx.suspend) ctx.suspend(PRE + i * chunk * sps - .06).then(() => { part(i); onProgress?.((at + i / n) / all); ctx.resume(); }); else part(i); } late = g.lat; return ctx.startRendering();
  };
  for (const [at, list] of steps.entries()) for (let i = 0; i < list.length; i += 12) { const some = list.slice(i, i + 12), b = await pass(some.map(s => s.key), at); for (const [j, s] of some.entries()) done.set(s.key, await VST.through(s, [b.getChannelData(j * 2), b.getChannelData(j * 2 + 1)], proj, from - PRE / sps)); }
  const raw = await pass(null, all - 1), cut = Math.round((PRE + LATENCY + late) * SR), len = Math.ceil(dur * SR), out = new AudioBuffer({ length: len, numberOfChannels: 2, sampleRate: SR });
  for (let c = 0; c < 2; c++) out.copyToChannel(raw.getChannelData(c).subarray(cut, cut + len), c); return out;
}
function wavBytes(b) {
  const n = b.length, ch = [b.getChannelData(0), b.getChannelData(b.numberOfChannels > 1 ? 1 : 0)], v = new DataView(new ArrayBuffer(44 + n * 4)), w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, b.sampleRate, true); v.setUint32(28, b.sampleRate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 4, true);
  for (let i = 0, o = 44; i < n; i++) for (let c = 0; c < 2; c++, o += 2) v.setInt16(o, clamp(ch[c][i], -1, 1) * 32767, true);
  return new Uint8Array(v.buffer);
}
function zipBlob(files) { /* stored, no compression */
  const T = zipBlob.t || (zipBlob.t = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n >>> 0; }));
  const parts = [], dir = []; let off = 0;
  for (const { name, data } of files) {
    let c = ~0; for (let i = 0; i < data.length; i++) c = T[(c ^ data[i]) & 255] ^ c >>> 8; c = ~c >>> 0; const nm = new TextEncoder().encode(name);
    const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(12, 33, true); h.setUint32(14, c, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nm.length, true); parts.push(h.buffer, nm, data);
    const d = new DataView(new ArrayBuffer(46)); d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); d.setUint16(6, 20, true); d.setUint16(8, 0x800, true); d.setUint16(14, 33, true); d.setUint32(16, c, true); d.setUint32(20, data.length, true); d.setUint32(24, data.length, true); d.setUint16(28, nm.length, true); d.setUint32(42, off, true); dir.push(d.buffer, nm); off += 30 + nm.length + data.length;
  }
  const size = dir.reduce((s, x) => s + x.byteLength, 0), e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...dir, e.buffer], { type: 'application/zip' });
}
async function mp3Blob(b, kbps, onProgress) {
  const enc = new lamejs.Mp3Encoder(2, b.sampleRate, kbps), L = b.getChannelData(0), R = b.getChannelData(1), out = [], N = 1152, to16 = (x, i) => { const n = Math.min(N, x.length - i), r = new Int16Array(n); for (let k = 0; k < n; k++) r[k] = clamp(x[i + k], -1, 1) * 32767; return r; };
  for (let i = 0, k = 0; i < L.length; i += N, k++) { const m = enc.encodeBuffer(to16(L, i), to16(R, i)); if (m.length) out.push(m); if (k % 150 === 0) { onProgress?.(i / L.length); await new Promise(r => setTimeout(r)); } }
  const m = enc.flush(); if (m.length) out.push(m); return new Blob(out, { type: 'audio/mpeg' });
}
