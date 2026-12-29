/* The effects that need sample-by-sample maths. One processor, picked by `kind`.
   Settings arrive as parameters p0 to p7; t0 is the moment bar 1 started, so rhythmic effects stay on the beat. */
const dB = x => 20 * Math.log10(x + 1e-9), lin = d => 10 ** (d / 20), TAU = Math.PI * 2;
const NAMES = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];
class CatoFx extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [...NAMES, 't0'].map(name => ({ name, defaultValue: 0, automationRate: 'k-rate' })); }
  constructor(o) { super(); this.kind = o.processorOptions.kind; this.s = {}; this.alive = true; this.port.onmessage = () => { this.alive = false; }; }
  process(inputs, outputs, P) {
    this.key = inputs[1]; const [L, R] = outputs[0], i = inputs[0], a = i[0], b = i[1] || a, p = NAMES.map(k => P[k][0]);
    if (a) this.quiet = 0; else if ((this.quiet = (this.quiet || 0) + 1) * 128 > sampleRate * 10) { L.fill(0); R.fill(0); return this.alive; } /* nothing in for ten seconds: rest */
    if (!a) { this.zero ??= new Float32Array(128); this[this.kind](this.zero, this.zero, L, R, p, P.t0[0]); } else this[this.kind](a, b, L, R, p, P.t0[0]);
    if (!Number.isFinite(L[127] + R[127])) { this.s = {}; L.fill(0); R.fill(0); } /* never let one bad number silence the song */
    return this.alive;
  }
  co(ms) { return 1 - Math.exp(-1 / (Math.max(.05, ms) / 1000 * sampleRate)); }
  /* attack ms, release ms, threshold dB, ratio, knee dB, make-up dB */
  comp(a, b, L, R, [at, re, th, ra, kn, mk]) {
    const s = this.s, A = this.co(at), B = this.co(re), k = 1 - 1 / Math.max(1, ra); let g = s.g || 0;
    for (let i = 0; i < L.length; i++) { const o = dB(Math.max(Math.abs(a[i]), Math.abs(b[i]))) - th, t = o <= -kn / 2 ? 0 : o >= kn / 2 ? k * o : k * (o + kn / 2) ** 2 / (2 * kn || 1); g += (t - g) * (t > g ? A : B); const v = lin(mk - g); L[i] = a[i] * v; R[i] = b[i] * v; }
    s.g = g;
  }
  /* attack ms, release ms, threshold dB, how far down it closes in dB */
  gate(a, b, L, R, [at, re, th, rg]) {
    const s = this.s, A = this.co(at), B = this.co(re), E = this.co(12), fl = lin(-rg); let g = s.g ?? fl, e = s.e || 0, h = s.h || 0, on = s.on || false;
    for (let i = 0; i < L.length; i++) { const x = Math.max(Math.abs(a[i]), Math.abs(b[i])); e = x > e ? x : e + (x - e) * E; const d = dB(e); if (d > th) { on = true; h = .04 * sampleRate; } else if (d < th - 4 && h-- <= 0) on = false; g += ((on ? 1 : fl) - g) * (on ? A : B); L[i] = a[i] * g; R[i] = b[i] * g; }
    s.g = g; s.e = e; s.h = h; s.on = on;
  }
  /* high-pass state for one channel: 12 dB per octave */
  hp(st, x, c) { const y = c.b0 * x + c.b1 * st[0] + c.b2 * st[1] - c.a1 * st[2] - c.a2 * st[3]; st[1] = st[0]; st[0] = x; st[3] = st[2]; st[2] = y; return y; }
  coef(type, f) { const w = TAU * Math.min(f, sampleRate * .47) / sampleRate, c = Math.cos(w), al = Math.sin(w) / 1.4142, n = 1 + al, k = type === 'hp' ? (1 + c) / 2 : (1 - c) / 2; return { b0: k / n, b1: (type === 'hp' ? -2 : 2) * k / n, b2: k / n, a1: -2 * c / n, a2: (1 - al) / n }; }
  /* A split into lows and highs that adds back up evenly: two 12 dB filters each way. `st` holds eight numbers per side. */
  split(q, x, c) { q.lo = this.hp(q.d, this.hp(q.c, x, c.l), c.l); q.hi = this.hp(q.b, this.hp(q.a, x, c.h), c.h); }
  side() { return { a: [0, 0, 0, 0], b: [0, 0, 0, 0], c: [0, 0, 0, 0], d: [0, 0, 0, 0], lo: 0, hi: 0 }; }
  /* frequency, threshold dB, most it may turn down in dB */
  deess(a, b, L, R, [f, th, mx]) {
    const s = this.s; if (s.f !== f) { s.f = f; s.c = { h: this.coef('hp', f), l: this.coef('lp', f) }; s.l ??= this.side(); s.r ??= this.side(); } const A = this.co(1), B = this.co(45); let g = s.g || 0;
    for (let i = 0; i < L.length; i++) { this.split(s.l, a[i], s.c); this.split(s.r, b[i], s.c); const o = dB(Math.max(Math.abs(s.l.hi), Math.abs(s.r.hi))) - th, t = Math.min(mx, Math.max(0, o) * .85); g += (t - g) * (t > g ? A : B); const v = lin(-g); L[i] = s.l.lo + s.l.hi * v; R[i] = s.r.lo + s.r.hi * v; }
    s.g = g;
  }
  /* input gain dB, ceiling dB, release ms */
  /* The mastering limiter. It looks 2 ms ahead, so the level is already down when a peak arrives instead of being chopped off. input gain dB, ceiling dB, release ms */
  mlim(a, b, L, R, [gi, ce, re]) {
    const s = this.s, N = s.N ??= Math.round(sampleRate * .002), G = lin(gi), C = lin(ce), B = this.co(re), A = 1 - Math.exp(-5 / N), Z = this.co(700); if (!s.x) { s.x = new Float32Array(N); s.y = new Float32Array(N); s.w = new Float32Array(N).fill(1); s.p = 0; s.g = 1; s.min = 1; s.e = 1; s.sl = 1; s.h = new Float32Array(12); }
    for (let i = 0; i < L.length; i++) {
      const x = a[i] * G, y = b[i] * G, h = s.h, m = Math.max(Math.abs(x), Math.abs(y), this.mid(h, 0, x), this.mid(h, 6, y)), need = m > C ? C / m : 1, p = s.p, ox = s.x[p], oy = s.y[p], gone = s.w[p]; s.x[p] = x; s.y[p] = y; s.w[p] = need; s.p = (p + 1) % N;
      if (need <= s.min) s.min = need; else if (gone <= s.min) { let q = 1; for (let k = 0; k < N; k++) if (s.w[k] < q) q = s.w[k]; s.min = q; }
      s.sl += (s.e - s.sl) * Z; s.e += (Math.min(1, s.sl + .12) - s.e) * B; if (s.min < s.e) s.e = s.min; /* lets go quickly after a single hit, slowly under a loud passage */ s.g += (s.e - s.g) * (s.e < s.g ? A : 1); let g = s.g; const o = Math.max(Math.abs(ox), Math.abs(oy)) * g; if (o > C) g *= C / o; L[i] = ox * g; R[i] = oy * g;
    }
  }
  /* The level halfway between two samples, where a peak can hide. h holds the last six samples per side. */
  mid(h, o, x) { h[o] = h[o + 1]; h[o + 1] = h[o + 2]; h[o + 2] = h[o + 3]; h[o + 3] = h[o + 4]; h[o + 4] = h[o + 5]; h[o + 5] = x; return Math.abs((h[o + 2] + h[o + 3]) * .6058 - (h[o + 1] + h[o + 4]) * .1284 + (h[o] + h[o + 5]) * .0226); }
  limit(a, b, L, R, [gi, ce, re]) { const s = this.s, G = lin(gi), C = lin(ce), B = this.co(re); let g = s.g ?? 1; for (let i = 0; i < L.length; i++) { const x = a[i] * G, y = b[i] * G, m = Math.max(Math.abs(x), Math.abs(y)); g += (1 - g) * B; if (m * g > C) g = C / m; L[i] = x * g; R[i] = y * g; } s.g = g; }
  /* low split, high split, amount for lows, mids, highs, output dB */
  multi(a, b, L, R, [f1, f2, al, am, ah, out]) {
    const s = this.s; s.q ??= [0, 0, 0, 0].map(() => this.side()); s.g ??= [0, 0, 0]; if (s.f1 !== f1) { s.f1 = f1; s.c1 = { h: this.coef('hp', f1), l: this.coef('lp', f1) }; } if (s.f2 !== f2) { s.f2 = f2; s.c2 = { h: this.coef('hp', f2), l: this.coef('lp', f2) }; }
    const am3 = [al, am, ah], A = this.co(6), B = this.co(90), O = lin(out), v = [0, 0, 0], m = [0, 0, 0], [p, q, x, y] = s.q;
    for (let i = 0; i < L.length; i++) { this.split(p, a[i], s.c1); this.split(q, b[i], s.c1); this.split(x, p.hi, s.c2); this.split(y, q.hi, s.c2); m[0] = Math.max(Math.abs(p.lo), Math.abs(q.lo)); m[1] = Math.max(Math.abs(x.lo), Math.abs(y.lo)); m[2] = Math.max(Math.abs(x.hi), Math.abs(y.hi));
      for (let k = 0; k < 3; k++) { const t = Math.max(0, dB(m[k]) + 14 + 20 * am3[k]) * .75 * am3[k]; s.g[k] += (t - s.g[k]) * (t > s.g[k] ? A : B); v[k] = lin(am3[k] * 9 - s.g[k]) * O; } L[i] = p.lo * v[0] + x.lo * v[1] + x.hi * v[2]; R[i] = q.lo * v[0] + y.lo * v[1] + y.hi * v[2]; }
  }
  /* attack dB, sustain dB */
  punch(a, b, L, R, [at, su]) { const s = this.s, F = this.co(1), S = this.co(25), D = this.co(60), Z = this.co(400); let f = s.f || 0, w = s.w || 0, d = s.d || 0, z = s.z || 0, g = s.g ?? 1; for (let i = 0; i < L.length; i++) { const x = Math.max(Math.abs(a[i]), Math.abs(b[i])); f = x > f ? f + (x - f) * F : f + (x - f) * D; w = x > w ? w + (x - w) * S : w + (x - w) * D; d += (x - d) * (x > d ? F : D); z += (x - z) * (x > z ? F : Z); const t = Math.min(1, Math.max(0, (dB(f) - dB(w)) / 9)), u = Math.min(1, Math.max(0, (dB(z) - dB(d)) / 12)), G = z < 1e-4 ? 1 : lin(at * t + su * u); g += (G - g) * .02; L[i] = a[i] * g; R[i] = b[i] * g; } Object.assign(s, { f, w, d, z, g }); }
  /* bits, sample rate Hz, mix */
  crush(a, b, L, R, [bits, sr, mix]) { const s = this.s, q = 2 ** (bits - 1), st = Math.min(1, sr / sampleRate); let n = s.n ?? 1, x = s.x || 0, y = s.y || 0; for (let i = 0; i < L.length; i++) { n += st; if (n >= 1) { n -= 1; x = Math.round(a[i] * q) / q; y = Math.round(b[i] * q) / q; } L[i] = a[i] + (x - a[i]) * mix; R[i] = b[i] + (y - b[i]) * mix; } s.n = n; s.x = x; s.y = y; }
  /* semitones, mix */
  pitch(a, b, L, R, [semi, mix]) {
    const s = this.s, N = 8192, W = .045 * sampleRate; s.a ??= new Float32Array(N); s.b ??= new Float32Array(N); let w = s.w || 0, ph = s.ph || 0; const inc = (1 - 2 ** (semi / 12)) / W;
    for (let i = 0; i < L.length; i++) { s.a[w] = a[i]; s.b[w] = b[i]; let x = 0, y = 0; if (Math.abs(semi) < .01) { x = a[i]; y = b[i]; } else for (let h = 0; h < 2; h++) { const q = (ph + h / 2) % 1, d = q * W + 1, r = w - d + N, j = Math.floor(r), f = r - j, g = Math.sin(Math.PI * q) ** 2, m = j & N - 1, n = j + 1 & N - 1; x += (s.a[m] + (s.a[n] - s.a[m]) * f) * g; y += (s.b[m] + (s.b[n] - s.b[m]) * f) * g; } ph = (ph + inc + 1) % 1; w = w + 1 & N - 1; L[i] = a[i] + (x - a[i]) * mix; R[i] = b[i] + (y - b[i]) * mix; }
    s.w = w; s.ph = ph;
  }
  /* width, keep lows centred below Hz */
  width(a, b, L, R, [wd, f]) { const s = this.s, k = 1 - Math.exp(-TAU * f / sampleRate); let l = s.l || 0; for (let i = 0; i < L.length; i++) { const m = (a[i] + b[i]) / 2, d = (a[i] - b[i]) / 2; l += (d - l) * k; const v = (d - l) * wd; L[i] = m + v; R[i] = m - v; } s.l = l; }
  /* Smooth compressor: squeeze, make-up dB, ratio. The more it is squeezed, the slower it lets go. */
  opto(a, b, L, R, [th, mk, ra]) { const s = this.s, A = this.co(10), k = 1 - 1 / ra, F = this.co(60), S = this.co(900); let g = s.g || 0, h = s.h || 0; for (let i = 0; i < L.length; i++) { const o = dB(Math.max(Math.abs(a[i]), Math.abs(b[i]))) - th, t = o <= -6 ? 0 : o >= 6 ? k * o : k * (o + 6) ** 2 / 24; h += (t - h) * (t > h ? this.sl ??= this.co(250) : S); g += t > g ? (t - g) * A : (Math.max(t, h * .5) - g) * F; const v = lin(mk - g); L[i] = a[i] * v; R[i] = b[i] * v; } s.g = g; s.h = h; }
  /* Vocal rider: follows the loudness of whole words, not peaks, and moves the volume toward the target. Holds still in the gaps so breaths and room noise stay down. target, range, speed */
  ride(a, b, L, R, [tg, rg, ms]) { const s = this.s, E = this.co(50), S = this.co(ms), D = this.co(8000), K = this.co(20); let e = s.e || 0, t = s.t || 0, g = s.g || 0, m = s.m ?? -90; for (let i = 0; i < L.length; i++) { e += ((a[i] * a[i] + b[i] * b[i]) / 2 - e) * E; if (i % 16 === 0) { const v = 10 * Math.log10(e + 1e-12); m = v > m ? v : m + (-60 - m) * D * 16; s.w = v > Math.max(-52, m - 26) ? Math.max(-rg, Math.min(rg, tg - v)) : null; } if (s.w != null) t += (s.w - t) * S; g += (t - g) * K; const q = lin(g); L[i] = a[i] * q; R[i] = b[i] * q; } s.e = e; s.t = t; s.g = g; s.m = m; }
  /* Feedback compressor: it listens to its own output, which makes it gentler. attack, release, threshold, ratio, make-up */
  fbcomp(a, b, L, R, [at, re, th, ra, mk]) { const s = this.s, A = this.co(at), B = this.co(re); let g = s.g || 0, y = s.y || 0; for (let i = 0; i < L.length; i++) { const t = Math.min(48, Math.max(0, dB(y) - th) * (ra - 1)); g += (t - g) * (t > g ? A / ra : B); const v = lin(-g), x = a[i] * v, z = b[i] * v, m = lin(mk); y = Math.max(Math.abs(x), Math.abs(z), y * .9995); L[i] = x * m; R[i] = z * m; } s.g = g; s.y = y; }
  /* Compander: compress above, expand below. thresholds, make-up, how hard */
  compand(a, b, L, R, [ct, et, mk, hard]) { const s = this.s, A = this.co(5), B = this.co(120), E = this.co(15); let g = s.g || 0, e = s.e || 0; for (let i = 0; i < L.length; i++) { const x = Math.max(Math.abs(a[i]), Math.abs(b[i])); e = x > e ? x : e + (x - e) * E; const d = dB(e), t = d > ct ? (d - ct) * (1 - 1 / (1 + 3 * hard)) : d < et ? Math.min(50, (et - d) * hard) : 0; g += (t - g) * (t > g ? A : B); const v = lin(mk - g); L[i] = a[i] * v; R[i] = b[i] * v; } s.g = g; s.e = e; }
  /* Feedback killer: a notch that hunts for one steady ringing tone, and only bites when it finds one. depth 0 to 1 */
  howl(a, b, L, R, [amt]) {
    const s = this.s, r = .97; s.m ??= [0, 0, 0, 0]; s.p ??= [0, 0, 0, 0]; s.q ??= [0, 0, 0, 0]; let c = s.c ?? -1.9, pi = s.pi || 1e-6, po = s.po || 1e-6, on = s.on || 0; const K = this.co(90), U = this.co(140), D = this.co(60);
    for (let i = 0; i < L.length; i++) { const x = (a[i] + b[i]) / 2, m = s.m, y = x + c * m[0] + m[1] - r * c * m[2] - r * r * m[3]; pi += (x * x - pi) * K; po += (y * y - po) * K; s.u = (s.u || 0) + (m[0] * (x + m[1]) - (s.u || 0)) * K; s.v = (s.v || 0) + (m[0] * m[0] - (s.v || 0)) * K; c += (Math.max(-1.9999, Math.min(1.9, -s.u / (s.v + 1e-9))) - c) * .002; m[1] = m[0]; m[0] = x; m[3] = m[2]; m[2] = y;
      const hit = pi > 1e-5 && po / pi < .06 ? 1 : 0; on += (hit - on) * (hit ? U : D); const n = (t, v) => { const w = v + c * t[0] + t[1] - r * c * t[2] - r * r * t[3]; t[1] = t[0]; t[0] = v; t[3] = t[2]; t[2] = w; return w; }, g = Math.min(1, on * 1.4) * amt; L[i] = a[i] + (n(s.p, a[i]) - a[i]) * g; R[i] = b[i] + (n(s.q, b[i]) - b[i]) * g; }
    s.c = c; s.pi = pi; s.po = po; s.on = on;
  }
  /* Several pitched copies from one buffer. dry, six levels, then which set of notes */
  stack(a, b, L, R, p) {
    const s = this.s, set = p[7] ? [-12, -24, 0, 0, 0, 0] : [12, 7, 5, -5, -7, -12], N = 8192, W = .045 * sampleRate; s.a ??= new Float32Array(N); s.b ??= new Float32Array(N); s.ph ??= [0, .1, .2, .3, .4, .5]; let w = s.w || 0; const inc = set.map(v => (1 - 2 ** (v / 12)) / W);
    for (let i = 0; i < L.length; i++) { s.a[w] = a[i]; s.b[w] = b[i]; let x = a[i] * p[0], y = b[i] * p[0]; for (let v = 0; v < 6; v++) { const lv = p[v + 1]; if (lv < .001) continue; const ph = s.ph[v]; for (let h = 0; h < 2; h++) { const q = (ph + h / 2) % 1, d = q * W * (set[v] < -12 ? 1.6 : 1) + 1, r = w - d + N, j = Math.floor(r), f = r - j, g = Math.sin(Math.PI * q) ** 2 * lv, m = j & N - 1, n = j + 1 & N - 1; x += (s.a[m] + (s.a[n] - s.a[m]) * f) * g; y += (s.b[m] + (s.b[n] - s.b[m]) * f) * g; } s.ph[v] = (ph + inc[v] / (set[v] < -12 ? 1.6 : 1) + 1) % 1; } w = w + 1 & N - 1; L[i] = x; R[i] = y; }
    s.w = w;
  }
  /* Filter that follows your voice and a wobble. centre Hz, edge, follow in octaves, wobble in octaves, seconds per wobble, 0 low 1 band 2 high, mix */
  envf(a, b, L, R, [f, q, sens, dep, per, mode, mix], t0) {
    const s = this.s, A = this.co(8), B = this.co(130); let e = s.e || 0, x1 = s.x1 || 0, x2 = s.x2 || 0, y1 = s.y1 || 0, y2 = s.y2 || 0; const k = 1 / Math.max(.4, q);
    for (let i = 0; i < L.length; i++) { const v = Math.max(Math.abs(a[i]), Math.abs(b[i])); e += (v - e) * (v > e ? A : B); const lfo = per > 0 ? Math.sin(TAU * (currentTime + i / sampleRate - t0) / per) : 0, fc = Math.min(16000, Math.max(40, f * 2 ** (Math.min(1, e * 3) * sens + lfo * dep))), g = Math.tan(Math.PI * fc / sampleRate), a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
      let v3 = a[i] - x2, m1 = a1 * x1 + a2 * v3, m2 = x2 + a2 * x1 + a3 * v3; x1 = 2 * m1 - x1; x2 = 2 * m2 - x2; const o = mode === 0 ? m2 : mode === 1 ? m1 * k * 1.6 : a[i] - k * m1 - m2; v3 = b[i] - y2; m1 = a1 * y1 + a2 * v3; m2 = y2 + a2 * y1 + a3 * v3; y1 = 2 * m1 - y1; y2 = 2 * m2 - y2; const u = mode === 0 ? m2 : mode === 1 ? m1 * k * 1.6 : b[i] - k * m1 - m2; L[i] = a[i] + (o - a[i]) * mix; R[i] = b[i] + (u - b[i]) * mix; }
    Object.assign(s, { e, x1, x2, y1, y2 });
  }
  /* Turns one signal down while another plays. amount dB */
  under(a, b, L, R, [amt]) { const s = this.s, k = this.key || [], c = k[0], A = this.co(8), B = this.co(260); let e = s.e || 0; for (let i = 0; i < L.length; i++) { const v = c ? Math.min(1, Math.abs(c[i]) * 6) : 0; e += (v - e) * (v > e ? A : B); const g = lin(-amt * e); L[i] = a[i] * g; R[i] = b[i] * g; } s.e = e; }
  /* seconds per cycle, depth, shape (0 smooth, 1 chop, 2 pump), 0 volume or 1 left-right, on part of the cycle, shift */
  mod(a, b, L, R, [per, dep, shape, pan, duty, off], t0) {
    if (!(per > 0)) { L.set(a); R.set(b); return; } const s = this.s; let g = s.g ?? 1, h = s.h ?? 1; const K = this.co(shape ? 2.5 : 1);
    for (let i = 0; i < L.length; i++) { let q = ((currentTime + i / sampleRate - t0) / per + (off || 0)) % 1; if (q < 0) q += 1; let x, y; if (pan) { const z = Math.sin(TAU * q) * dep, c = (z + 1) * Math.PI / 4; x = Math.cos(c) * Math.SQRT2; y = Math.sin(c) * Math.SQRT2; } else x = y = shape === 2 ? 1 - dep * Math.max(0, 1 - q / .7) ** 1.5 : shape ? q < duty ? 1 : 1 - dep : 1 - dep * (.5 - .5 * Math.cos(TAU * q)); g += (x - g) * K; h += (y - h) * K; L[i] = a[i] * g; R[i] = b[i] * h; }
    s.g = g; s.h = h;
  }
}
registerProcessor('cato-fx', CatoFx);
/* Sends the sound out to installed plugins and plays what comes back a fixed time later. While off, it lets the sound straight through. */
registerProcessor('cato-vst', class extends AudioWorkletProcessor {
  constructor() { super(); this.N = 1024; this.S = 1 << 19; this.l = new Float32Array(this.S); this.r = new Float32Array(this.S); this.on = 0; this.live = true;
    this.port.onmessage = ({ data: m }) => { if (m === 0) { this.live = false; return; } if (m.go) { this.run = m.go; this.D = m.D; this.n = 0; this.got = 0; this.on = 1; this.b = new Float32Array(this.N * 2); this.k = 0; this.t = 0; return; } if (m.off) { this.on = 0; return; }
      if (!this.on || m.run !== this.run) return; const L = m.b.length / 2; for (let i = 0, p = m.at; i < L; i++, p++) if (p >= 0) { this.l[p % this.S] = m.b[i]; this.r[p % this.S] = m.b[L + i]; } this.got = Math.max(this.got, m.at + L); }; }
  process([i], [o]) {
    const a = i[0], c = i[1] || a, x = o[0], y = o[1]; if (!this.on) { if (a) { x.set(a); y.set(c); } return this.live; }
    let miss = 0; for (let k = 0; k < 128; k++) { if (!this.k) this.t = currentTime + k / sampleRate; this.b[this.k] = a ? a[k] : 0; this.b[this.N + this.k] = a ? c[k] : 0; if (++this.k === this.N) { this.port.postMessage({ run: this.run, n: this.n + k + 1 - this.N, t: this.t, b: this.b }, [this.b.buffer]); this.b = new Float32Array(this.N * 2); this.k = 0; }
      const p = this.n + k - this.D; if (p >= 0) { if (p < this.got) { x[k] = this.l[p % this.S]; y[k] = this.r[p % this.S]; } else miss = 1; } }
    if (miss && !this.said) { this.said = 1; this.port.postMessage({ late: 1, run: this.run }); } if (!miss) this.said = 0; this.n += 128; return this.live;
  }
});
/* Copies the microphone out in small pieces while a take is recorded. The first message says when it started. */
registerProcessor('cato-tap', class extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Int16Array(4096); this.n = 0; this.on = true; this.port.onmessage = () => { this.on = false; if (this.n) this.port.postMessage(this.b.slice(0, this.n)); this.n = 0; }; }
  process([i]) { if (!this.on) return false; if (!this.said) { this.said = 1; this.port.postMessage({ t: currentTime }); } const a = i[0], c = i[1]; for (let k = 0; k < 128; k++) { const l = a ? a[k] : 0, r = c ? c[k] : l, v = Math.abs(l) > Math.abs(r) * 10 ? l : Math.abs(r) > Math.abs(l) * 10 ? r : (l + r) / 2; this.b[this.n++] = Math.max(-1, Math.min(1, v)) * 32767; if (this.n === 4096) { this.port.postMessage(this.b, [this.b.buffer]); this.b = new Int16Array(4096); this.n = 0; } } return true; }
});
