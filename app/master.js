'use strict';
/* Mastering: a chain on the whole song, plus the measuring that sets how loud it ends up.
   Loudness follows ITU-R BS.1770 (K-weighting, 400 ms blocks, both gates). True peak is read from a 4x oversampled signal. */
const MSTYLES = {
  balanced: ['Balanced', 'Even tone, light control', { eq: [0, 0, -.8, -.5, 0, .6, .8, 1.2], glue: 40, multi: 26, sat: 8, wide: 106 }],
  clarity: ['Clarity', 'Open top, clear vocals', { eq: [0, -.5, -1.8, -1, .4, 1.6, 2, 2.6], glue: 30, multi: 24, sat: 4, wide: 110 }],
  warmth: ['Warmth', 'Full lows, smooth highs', { eq: [1.2, 1.6, .8, 0, -.4, -.8, -.8, -1], glue: 45, multi: 22, sat: 26, wide: 102 }],
  punch: ['Punch', 'Tight lows, strong drums', { eq: [1.8, .6, -1.8, -.8, .4, 1.4, 1, .6], glue: 62, multi: 34, sat: 12, wide: 104 }],
  dense: ['Dense', 'Heavy, forward, loud', { eq: [1, .4, -1, .2, 1, 1.4, 1, .8], glue: 70, multi: 58, sat: 24, wide: 104 }],
  wide: ['Wide', 'Spacious stereo field', { eq: [0, 0, -1, -.6, 0, .8, 1.4, 2], glue: 34, multi: 24, sat: 8, wide: 134 }],
};
const MTARGETS = [[-14, 'Streaming', '−14 LUFS'], [-11, 'Loud', '−11 LUFS'], [-9, 'Club', '−9 LUFS']];
/* Curves cover four times full scale, so a hot mix is rounded off instead of being chopped at 0 dB. Oversampled to keep the added harmonics clean. */
const mCurve = f => { const n = 16385, c = new Float32Array(n); for (let i = 0; i < n; i++) c[i] = f((i / (n - 1) * 2 - 1) * 4) / 4; return c; };
const mShape = (x, k) => { const i = k.G(.25), w = x.createWaveShaper(), o = k.G(4); w.oversample = '4x'; i.connect(w).connect(o); return { i, w, o }; };
const CLIPC = mCurve(x => { const a = Math.abs(x), t = .78; return Math.sign(x) * (a < t ? a : t + (1 - t) * Math.tanh((a - t) / (1 - t))); });
const MASTERFX = {
  msat: { build: (x, k) => { const { i, w, o } = mShape(x, k); let was = -1; return { in: i, out: o, set: p => { const a = Math.round(p.a); if (a !== was) { was = a; const d = .25 + a / 100 * 1.6; w.curve = mCurve(v => Math.tanh(v * d) / d); } } }; } },
  /* Two stages share the work: a clipper rounds off the tallest drum hits, then the limiter holds the rest. That gets loud without the song ducking on every kick. */
  mlim: { build: (x, k) => { const g = k.G(), s = mShape(x, k), l = k.wk('mlim', p => [0, p.c, p.r]); g.connect(s.i); s.o.connect(l.in); s.w.curve = CLIPC; const post = k.G(); s.o.disconnect(); s.o.connect(post).connect(l.in); return { in: g, out: l.out, set: (p, t, n, bt) => { const top = 10 ** ((p.c + 2.5) / 20); t(g.gain, 10 ** (p.g / 20) / top); t(post.gain, top); l.set(p, t, n, bt); }, end: l.end }; } },
};
/* What a finished record measures like, octave by octave. The master moves the mix part of the way there. */
const MTILT = [0, -2, -4.5, -6.5, -8.5, -10.5, -13.5, -17];
const autoEq = b => { const d = MTILT.map((t, i) => t - b[i]), w = [.7, 1, 1, 1, 1, 1, 1, .7], m = d.reduce((a, v, i) => a + v * w[i], 0) / w.reduce((a, v) => a + v); return d.map((v, i) => +Math.min(i > 5 ? 3 : 2.5, Math.max(-3, (v - m) * .45)).toFixed(2)); };
const masterNew = () => ({ on: true, style: 'balanced', amt: 50, target: -9, lo: 0, mi: 0, hi: 0, glue: 0, sat: 0, wide: 0, ceil: -1, gain: 0, inl: -16, mar: .3 });
/* Anything missing or out of range goes back to a safe value, so a shared or old song can't blast the speakers. */
const fixMaster = p => { const m = p.master; if (!m || typeof m !== 'object') { delete p.master; return p; } const d = masterNew(), n = (k, a, b) => Number.isFinite(m[k]) ? Math.min(b, Math.max(a, m[k])) : d[k]; p.master = { on: !!m.on, style: Object.hasOwn(MSTYLES, m.style) ? m.style : 'balanced', amt: n('amt', 0, 100), target: n('target', -20, -6), lo: n('lo', -6, 6), mi: n('mi', -6, 6), hi: n('hi', -6, 6), glue: n('glue', -50, 50), sat: n('sat', -50, 50), wide: n('wide', -50, 50), ceil: n('ceil', -3, -.1), gain: n('gain', -20, 30), inl: n('inl', -60, 0), mar: n('mar', 0, 4), aeq: Array.isArray(m.aeq) && m.aeq.length === 8 && m.aeq.every(v => Number.isFinite(v) && Math.abs(v) <= 4) ? m.aeq : null, auto: !!m.auto, sig: typeof m.sig === 'string' ? m.sig : '', was: m.was && Number.isFinite(m.was.lufs) ? m.was : null, now: m.now && Number.isFinite(m.now.lufs) ? m.now : null }; return p; };
function masterList(m, gain = m?.gain, part) { /* part 1 is everything before the final level, part 2 is the final level */
  if (!m?.on) return []; if (part === 2) return [{ k: 'mlim', on: true, p: { g: gain, c: m.ceil - m.mar, r: 70 } }]; const s = MSTYLES[m.style][2], a = m.amt / 50, c = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), it = (k, p) => ({ k, on: true, p }), F = [80, 160, 320, 640, 1250, 2500, 5000, 10000], gl = c(s.glue * a + m.glue, 0, 100), sat = c(s.sat * a + m.sat * .7, 0, 100), mu = s.multi * a;
  return [it('filt', { lo: 26, hi: 20000, q: 0 }), it('eq8', Object.fromEntries(F.map((f, i) => ['b' + f, s.eq[i] * a + (m.aeq?.[i] || 0) * Math.min(1.3, a)]))), it('eq3', { lo: m.lo, mi: m.mi, hi: m.hi, mf: 1000 }),
    gl > 1 && it('comp', { at: 25, re: 160, th: c(m.inl + 9 - gl * .13, -50, 0), ra: 1.3 + gl / 100 * 1.7, kn: 12, mk: 0 }), mu > 1 && it('multi', { f1: 140, f2: 3800, al: c(mu, 0, 100), am: c(mu * .8, 0, 100), ah: c(mu * .8, 0, 100), out: 0 }), it('msat', { a: sat }),
    it('wide', { w: c(100 + (s.wide - 100) * a + m.wide, 40, 200), f: 140 }), part !== 1 && it('mlim', { g: gain, c: m.ceil - m.mar, r: 70 })].filter(Boolean);
}
/* ---- measuring ---- */
function kWeight(d, sr) { /* the two filters of BS.1770, worked out for this sample rate */
  const o = new Float32Array(d.length), f = (fc, Q, vh, vb, vl, src, out) => { const K = Math.tan(Math.PI * fc / sr), a0 = 1 + K / Q + K * K, b0 = (vh + vb * K / Q + vl * K * K) / a0, b1 = 2 * (vl * K * K - vh) / a0, b2 = (vh - vb * K / Q + vl * K * K) / a0, a1 = 2 * (K * K - 1) / a0, a2 = (1 - K / Q + K * K) / a0; let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < src.length; i++) { const x = src[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; out[i] = y; } };
  const vh = 10 ** (3.999843853973347 / 20); f(1681.974450955533, .7071752369554196, vh, vh ** .4996667741545416, 1, d, o);
  const K = Math.tan(Math.PI * 38.13547087602444 / sr), Q = .5003270373238773, a0 = 1 + K / Q + K * K, a1 = 2 * (K * K - 1) / a0, a2 = (1 - K / Q + K * K) / a0; let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < o.length; i++) { const x = o[i], y = x - 2 * x1 + x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; o[i] = y; } return o;
}
function loudness(b) {
  const sr = b.sampleRate, h = Math.round(sr * .1), n = Math.floor(b.length / h), e = new Float64Array(n); for (let c = 0; c < b.numberOfChannels; c++) { const k = kWeight(b.getChannelData(c), sr); for (let i = 0; i < n; i++) { let s = 0; for (let j = i * h; j < (i + 1) * h; j++) s += k[j] * k[j]; e[i] += s / h; } }
  const z = []; for (let i = 0; i + 4 <= n; i++) z.push((e[i] + e[i + 1] + e[i + 2] + e[i + 3]) / 4); const L = v => -.691 + 10 * Math.log10(v + 1e-12), av = a => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length), one = z.filter(v => L(v) > -70); if (!one.length) return -70; const g = L(av(one)) - 10; return L(av(one.filter(v => L(v) > g)));
}
const TPF = (() => { const T = 12, o = []; for (let p = 1; p < 4; p++) o.push(Array.from({ length: T * 2 }, (_, i) => { const x = i - T + 1 - p / 4; return Math.sin(Math.PI * x) / (Math.PI * x) * (.5 + .5 * Math.cos(Math.PI * x / T)); })); return o; })();
function truePeak(b) { let pk = 1e-9; for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); let m = 0; for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > m) m = v; } if (m > pk) pk = m; const th = m * .7; for (let i = 12; i < d.length - 13; i++) if (Math.abs(d[i]) > th || Math.abs(d[i + 1]) > th) for (const f of TPF) { let s = 0; for (let k = 0; k < 24; k++) s += d[i - 11 + k] * f[k]; s = Math.abs(s); if (s > pk) pk = s; } } return 20 * Math.log10(pk); }
const waveOf = (b, n = 240) => { const a = b.getChannelData(0), r = b.getChannelData(b.numberOfChannels - 1), w = b.length / n; return Array.from({ length: n }, (_, i) => { let m = 0; for (let j = Math.floor(i * w); j < (i + 1) * w; j += 4) m = Math.max(m, Math.abs(a[j]), Math.abs(r[j])); return +m.toFixed(3); }); };
const measured = b => ({ lufs: +loudness(b).toFixed(1), tp: +truePeak(b).toFixed(1), wave: waveOf(b) });
/* What the mix sounds like depends on everything except the mastering itself and a few things that only matter on screen. */
const mixSig = p => { const s = JSON.stringify({ ...p, master: 0, loop: 0, name: 0, lyrics: 0, id: 0, tracks: p.tracks.map(t => ({ ...t, name: 0, color: 0 })) }); let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36) + s.length; };
/* Loudness per octave from 80 Hz to 10 kHz, loud moments only. */
function bandsOf(b) {
  const N = 4096, sr = b.sampleRate, l = b.getChannelData(0), r = b.getChannelData(b.numberOfChannels - 1), n = Math.min(260, Math.floor(b.length / N)), st = b.length / Math.max(1, n), fr = [];
  for (let f = 0; f < n; f++) { const at = Math.floor(f * st), re = new Float32Array(N), im = new Float32Array(N), e = Array(8).fill(1e-12); if (at + N > b.length) break; for (let i = 0; i < N; i++) re[i] = (l[at + i] + r[at + i]) * (.5 - .5 * Math.cos(2 * Math.PI * i / N)); fft(re, im); for (let k = 5; k < N / 2; k++) { const o = Math.floor(Math.log2(k * sr / N / 56.6)); if (o >= 0 && o < 8) e[o] += re[k] * re[k] + im[k] * im[k]; } fr.push(e); }
  const t = fr.map(e => e.reduce((a, v) => a + v)), top = Math.max(...t, 1e-9), o = Array(8).fill(1e-9); fr.forEach((e, i) => { if (t[i] > top * .02) e.forEach((v, k) => o[k] += v); }); return o.map(v => 10 * Math.log10(v));
}
/* ---- heavy work, away from the screen ----
   Pitch correction, stretching and measuring run in a worker, so taps and scrolling never wait for them. */
const JOB = (() => {
  let w, n = 0; const wait = new Map(), local = { tune, gate, stretch, pitchTrack, loudness, truePeak, waveOf, bandsOf, keyScan };
  const src = () => `'use strict';class AudioBuffer{constructor(o){this.length=o.length;this.numberOfChannels=o.numberOfChannels;this.sampleRate=o.sampleRate;this.duration=o.length/o.sampleRate;this.d=o.d||Array.from({length:o.numberOfChannels},()=>new Float32Array(o.length))}getChannelData(c){return this.d[c]}copyToChannel(s,c){this.d[c].set(s)}}
const TPF=${JSON.stringify(TPF)};${[gate, pitchTrack, tuneRatio, tune, stretch, kWeight, loudness, truePeak, FXVIEW.fft, bandsOf, framePeaks, keyScan].join('\n')}
const waveOf=${waveOf};const F={gate,tune,stretch,pitchTrack,loudness,truePeak,waveOf,bandsOf,keyScan};
onmessage=({data:m})=>{try{const b=new AudioBuffer({length:m.d[0].length,numberOfChannels:m.d.length,sampleRate:m.sr,d:m.d}),r=F[m.f](m.f==='pitchTrack'?m.d[0]:b,...m.a);if(r instanceof AudioBuffer){const d=r.d.map(x=>x.length===x.buffer.byteLength/4?x:x.slice());postMessage({id:m.id,d,sr:r.sampleRate},d.map(x=>x.buffer))}else postMessage({id:m.id,v:r})}catch(e){postMessage({id:m.id,e:String(e)})}}`;
  const here = (f, b, a) => local[f](f === 'pitchTrack' ? b.getChannelData(0) : b, ...a);
  return (f, b, ...a) => {
    if (w === undefined) { try { w = new Worker(URL.createObjectURL(new Blob([src()], { type: 'text/javascript' }))); w.onmessage = ({ data: m }) => { const p = wait.get(m.id); wait.delete(m.id); if (!p) return; if (m.e) return p.no(Error(m.e)); if (!m.d) return p.ok(m.v); const o = new AudioBuffer({ length: m.d[0].length, numberOfChannels: m.d.length, sampleRate: m.sr }); m.d.forEach((x, c) => o.copyToChannel(x, c)); p.ok(o); }; w.onerror = () => { w = null; for (const p of wait.values()) try { p.ok(here(...p.q)); } catch (e) { p.no(e); } wait.clear(); }; } catch { w = null; } }
    if (!w) return new Promise(r => setTimeout(r)).then(() => here(f, b, a));
    return new Promise((ok, no) => { const id = ++n, d = Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c).slice()); wait.set(id, { ok, no, q: [f, b, a] }); w.postMessage({ id, f, a, sr: b.sampleRate, d }, d.map(x => x.buffer)); });
  };
})();
const measure = async b => ({ lufs: +(await JOB('loudness', b)).toFixed(1), tp: +(await JOB('truePeak', b)).toFixed(1), wave: await JOB('waveOf', b) });
/* Runs a list of effects over a finished mix, away from the speakers. */
async function chainRun(buf, list) { const PRE = .3, sr = buf.sampleRate, x = new OfflineAudioContext(2, buf.length + Math.ceil(PRE * sr) + 200, sr); await fxLoad(x); const c = new Chain(x, (v = 1) => { const g = x.createGain(); g.gain.value = v; return g; }), s = x.createBufferSource(); s.buffer = buf; c.sync(list, 1, 120, true); s.connect(c.in); c.out.connect(x.destination); s.start(PRE); const r = await x.startRendering(), cut = Math.round((PRE + .002) * sr), o = new AudioBuffer({ length: buf.length, numberOfChannels: 2, sampleRate: sr }); for (let i = 0; i < 2; i++) o.copyToChannel(r.getChannelData(i).subarray(cut, cut + buf.length), i); return o; }
const masterRun = (buf, m, gain) => chainRun(buf, masterList(m, gain));
/* The mix as it sounds with mastering off, through the plain safety limiter. */
async function plainRun(buf) { const x = new OfflineAudioContext(2, buf.length, buf.sampleRate), s = x.createBufferSource(), l = x.createDynamicsCompressor(), c = x.createWaveShaper(); l.threshold.value = -4; l.knee.value = 3; l.ratio.value = 14; l.attack.value = .003; l.release.value = .12; c.curve = ceiling; s.buffer = buf; s.connect(l).connect(c).connect(x.destination); s.start(); return x.startRendering(); }
let mixBuf = { sig: '', buf: null, was: null, bands: null };
/* Listens to the mix, evens out its tone, then finds the level. The tone stage runs once and only the last stage is repeated. */
async function masterSong(p, say, getMix) {
  const m = p.master, sig = mixSig(p); if (mixBuf.sig !== sig) { say?.('Listening to your song'); const q = JSON.parse(JSON.stringify(p)); q.raw = true; const buf = await getMix?.() || await render(q, 0, songEnd(p), 1.5), was = await measure(buf); if (was.lufs < -60) throw Error('silent'); was.heard = +(await JOB('loudness', await plainRun(buf))).toFixed(1); mixBuf = { sig, buf, was, bands: await JOB('bandsOf', buf) }; }
  const was = mixBuf.was; m.inl = was.lufs; m.aeq = autoEq(mixBuf.bands); if (m.auto) m.target = Math.min(-7.5, Math.max(-9, +(was.heard + 1.5).toFixed(1)));
  say?.('Balancing the tone'); const pre = await chainRun(mixBuf.buf, masterList(m, 0, 1)); m.mar = .2; let g = Math.min(28, Math.max(-20, m.target - await JOB('loudness', pre))), out, l;
  for (let i = 0; i < 8; i++) { say?.('Setting the level'); out = await chainRun(pre, masterList(m, g, 2)); l = await JOB('loudness', out); const d = m.target - l, over = await JOB('truePeak', out) - m.ceil, off = over > .05, low = Math.abs(d) >= .15; if (i === 7 || !off && !low) break; if (off) m.mar = Math.min(3, m.mar + over + .04); if (low) g = Math.min(30, Math.max(-20, g + d * (d > 0 ? 1.4 : 1))); }
  m.gain = +g.toFixed(2); m.was = was; m.now = await measure(out); m.sig = sig; return m;
}
/* ---- key detection ---- */
const KEYP = { major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17] };
function keyRank(ch) { const cor = (a, b) => { const ma = a.reduce((x, y) => x + y) / 12, mb = b.reduce((x, y) => x + y) / 12; let n = 0, p = 0, q = 0; for (let i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); p += (a[i] - ma) ** 2; q += (b[i] - mb) ** 2; } return n / Math.sqrt(p * q + 1e-12); }; const r = []; for (const s in KEYP) for (let k = 0; k < 12; k++) r.push({ key: k, scale: s, r: cor(ch.map((_, i) => ch[(i + k) % 12]), KEYP[s]) }); r.sort((a, b) => b.r - a.r); return r; }
const keyOf = ch => { const r = keyRank(ch); return { ...r[0], sure: r[0].r - r[1].r }; };
/* The clearest notes in a third of a second of sound, as pairs of pitch and strength. x is 8192 samples at about 22 kHz. */
function framePeaks(x, sr) {
  const N = 8192, re = new Float32Array(N), im = new Float32Array(N), o = []; for (let i = 0; i < N; i++) re[i] = x[i] * (.5 - .5 * Math.cos(2 * Math.PI * i / N)); fft(re, im); const M = new Float32Array(N / 2); for (let i = 0; i < N / 2; i++) M[i] = Math.hypot(re[i], im[i]);
  for (let k = 21; k < 2000 / sr * N; k++) if (M[k] > M[k - 1] && M[k] >= M[k + 1]) { const a = M[k - 1], b = M[k], c = M[k + 1]; o.push(69 + 12 * Math.log2((k + .5 * (a - c) / (a - 2 * b + c || 1)) * sr / N / 440), Math.sqrt(b)); } return o;
}
function keyScan(b) {
  const N = 8192, l = b.getChannelData(0), r = b.getChannelData(b.numberOfChannels - 1), len = Math.floor(b.length / 2), max = 90 * b.sampleRate / 2, from = len > max ? Math.floor((len - max) / 2) : 0, to = Math.min(len, from + max), out = [], x = new Float32Array(N), e = [];
  for (let at = from; at + N <= to; at += N) { let s = 0; for (let i = 0; i < N; i++) { const j = (at + i) * 2; x[i] = (l[j] + r[j] + l[j + 1] + r[j + 1]) / 4; s += x[i] * x[i]; } e.push(s); out.push(framePeaks(x, b.sampleRate / 2)); } const top = Math.max(0, ...e); return out.filter((_, i) => e[i] > top * .002 && e[i] > 1e-4);
}
/* Works out how far the recording is from standard tuning first, so a pitched-up or slowed beat still lands on real notes. */
function keyRead(fr) {
  let c = 0, s = 0, w = 0; for (const f of fr) for (let i = 0; i < f.length; i += 2) { const a = 2 * Math.PI * f[i], v = f[i + 1]; c += Math.cos(a) * v; s += Math.sin(a) * v; w += v; } const off = w && Math.hypot(c, s) / w > .06 ? Math.atan2(s, c) / 2 / Math.PI : 0, ch = Array(12).fill(0);
  /* Overtones of a note can look like other notes, so whatever a lower note explains is taken off first. */
  const open = Array(12).fill(0); fr.forEach((f, q) => { const o = Array(12).fill(0), at = new Float32Array(140); let t = 1e-9, lv = 0, lk = 0; for (let i = 0; i < f.length; i += 2) { const n = f[i] - off, k = Math.round(n); if (Math.abs(n - k) <= .35 && k > 0 && k < 140) at[k] = Math.max(at[k], f[i + 1]); } for (let k = 20; k < 140; k++) { let v = at[k]; if (!v) continue; for (const [d, a] of [[19, .27], [28, .24], [31, .21], [34, .18], [38, .15]]) if (k >= d) v -= a * at[k - d]; if (v > 0) { o[k % 12] += v; t += v; } } if (q < 7) { for (let k = 20; k < 55; k++) if (at[k] > lv) { lv = at[k]; lk = k; } if (lv) open[lk % 12]++; } o.forEach((v, i) => ch[i] += v / t); });
  if (!ch.some(Boolean)) return { ch, cents: 0, rank: null };
  /* Then: how well the notes match each key, how many of them belong to it, and which note the bass opens on. The last one tells a major key from the minor key that shares its notes. */
  const T = ch.reduce((a, b) => a + b), top = Math.max(1, ...open), SC = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] }, rank = keyRank(ch).map(k => { const c = i => ch[(i + k.key) % 12], m = k.scale === 'minor'; return { ...k, r: k.r + 4 * (SC[k.scale].reduce((a, i) => a + c(i), 0) + (m ? c(11) * .4 : 0)) / T + .2 * open[k.key] / top + (m ? .08 : 0) }; }).sort((x, y) => y.r - x.r);
  return { ch, cents: Math.round(off * 100), rank };
}
/* How much of each note a recording holds: spectrum peaks between 55 Hz and 2 kHz, folded into one octave. */
function chromaOf(b, secs = 60) {
  const N = 8192, sr = b.sampleRate, q = 2, a = b.getChannelData(0), r = b.getChannelData(b.numberOfChannels - 1), len = Math.floor(b.length / q), from = len > secs * sr / q ? Math.floor((len - secs * sr / q) / 2) : 0, to = Math.min(len, from + secs * sr / q), out = Array(12).fill(0), re = new Float32Array(N), im = new Float32Array(N);
  for (let at = from; at + N < to; at += N) {
    for (let i = 0; i < N; i++) { const j = (at + i) * q; re[i] = (a[j] + r[j] + a[j + 1] + r[j + 1]) * (.5 - .5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; } FXVIEW.fft(re, im); const M = re.map((v, i) => i < N / 2 ? Math.hypot(v, im[i]) : 0), fr = Array(12).fill(0); let t = 1e-9;
    for (let k = 21; k < 2000 / (sr / q) * N; k++) if (M[k] > M[k - 1] && M[k] >= M[k + 1]) { const al = M[k - 1], be = M[k], ga = M[k + 1], d = .5 * (al - ga) / (al - 2 * be + ga || 1), n = 69 + 12 * Math.log2((k + d) * sr / q / N / 440), c = Math.round(n); if (Math.abs(n - c) > .35) continue; const w = Math.sqrt(be); fr[((c % 12) + 12) % 12] += w; t += w; }
    fr.forEach((v, i) => out[i] += v / t);
  } return out;
}

globalThis.fft ||= FXVIEW.fft;
