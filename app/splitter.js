/* Splits a song into vocals and beat, on this device. Runs in a Web Worker.
   Model: Spleeter 2 stems by Deezer (MIT licence), run with ONNX Runtime Web (MIT licence). */
importScripts('ort.wasm.min.js');
const N = 4096, HOP = 1024, BINS = 1024, T = 512, EDGE = 24, STEP = T - EDGE * 2;
const win = Float32Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / N)), cos = new Float32Array(N / 2), sin = new Float32Array(N / 2), rev = new Uint16Array(N);
for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = Math.sin(2 * Math.PI * i / N); }
for (let i = 0, b = Math.log2(N); i < N; i++) { let r = 0; for (let k = 0; k < b; k++) r |= (i >> k & 1) << (b - 1 - k); rev[i] = r; }
function fft(re, im) { for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } } for (let s = 2; s <= N; s <<= 1) { const h = s >> 1, q = N / s; for (let i = 0; i < N; i += s) for (let k = 0, w = 0; k < h; k++, w += q) { const a = i + k, b = a + h, c = cos[w], d = -sin[w], x = re[b] * c - im[b] * d, y = re[b] * d + im[b] * c; re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y; } } }
let sessions;
async function load(say) {
  if (sessions) return sessions; ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = new URL('./', self.location.href).href; const files = ['split-vocals.onnx', 'split-beat.onnx'], got = [0, 0], SIZE = 19681000;
  const bytes = await Promise.all(files.map(async (f, i) => { const r = await fetch(f); if (!r.ok) throw Error('model'); const rd = r.body.getReader(), parts = []; for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got[i] += value.length; say('load', Math.min(1, (got[0] + got[1]) / (2 * SIZE))); } const o = new Uint8Array(got[i]); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; }));
  const o = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }; return sessions = [await ort.InferenceSession.create(bytes[0], o), await ort.InferenceSession.create(bytes[1], o)];
}
async function split(L, R, say) {
  const [sv, sb] = await load(say), n = L.length, pad = N, frames = Math.ceil((n + pad) / HOP) + 1, len = frames * HOP + N, out = [0, 1, 2, 3].map(() => new Float32Array(len)), norm = new Float32Array(len), re = new Float32Array(N), im = new Float32Array(N), at = (x, i) => i >= 0 && i < n ? x[i] : 0;
  const ar = new Float32Array(N), ai = new Float32Array(N), chunks = Math.ceil(frames / STEP);
  for (let c = 0; c < chunks; c++) {
    const f0 = c * STEP - EDGE, x = new Float32Array(2 * T * BINS), spec = [];
    for (let t = 0; t < T; t++) { const o = (f0 + t) * HOP - pad + HOP; for (let i = 0; i < N; i++) { re[i] = at(L, o + i) * win[i]; im[i] = at(R, o + i) * win[i]; } fft(re, im); spec.push([re.slice(), im.slice()]);
      for (let k = 0; k < BINS; k++) { const m = k ? N - k : 0, lr = (re[k] + re[m]) / 2, li = (im[k] - im[m]) / 2, rr = (im[k] + im[m]) / 2, ri = (re[m] - re[k]) / 2; x[t * BINS + k] = Math.hypot(lr, li); x[(T + t) * BINS + k] = Math.hypot(rr, ri); } }
    const X = new ort.Tensor('float32', x, [2, 1, T, BINS]), v = (await sv.run({ x: X })).y.data; say('split', (c + .5) / chunks); const b = (await sb.run({ x: X })).y.data;
    for (let t = EDGE; t < T - EDGE; t++) {
      const fr = f0 + t; if (fr >= frames) break; const [sr, si] = spec[t], g = [0, 1].map(ch => { const m = new Float32Array(N / 2 + 1), q = (ch * T + t) * BINS; let hi = 0; for (let k = 0; k < BINS; k++) { const a = v[q + k] ** 2, d = b[q + k] ** 2; m[k] = (a + 5e-11) / (a + d + 1e-10); if (k >= BINS - 128) hi += m[k] / 128; } m.fill(hi, BINS); return m; });
      for (let st = 0; st < 2; st++) { /* 0 vocals, 1 beat. Left and right travel together as one complex signal. */
        for (let k = 0; k <= N / 2; k++) { const m = k && k < N / 2 ? N - k : k, gl = st ? 1 - g[0][k] : g[0][k], gr = st ? 1 - g[1][k] : g[1][k], lr = (sr[k] + sr[m]) / 2 * gl, li = (si[k] - si[m]) / 2 * gl, rr = (si[k] + si[m]) / 2 * gr, ri = (sr[m] - sr[k]) / 2 * gr; ar[k] = lr - ri; ai[k] = -(li + rr); if (m !== k) { ar[m] = lr + ri; ai[m] = -(-li + rr); } }
        fft(ar, ai); const o = fr * HOP; for (let i = 0; i < N; i++) { const w = win[i] / N; out[st * 2][o + i] += ar[i] * w; out[st * 2 + 1][o + i] -= ai[i] * w; if (!st) norm[o + i] += win[i] * win[i]; }
      }
    }
    say('split', (c + 1) / chunks);
  }
  const s = pad - HOP; return out.map(o => { const r = new Float32Array(n); for (let i = 0; i < n; i++) r[i] = o[i + s] / Math.max(1e-3, norm[i + s]); return r; });
}
onmessage = async e => { try { const o = await split(e.data.L, e.data.R, (stage, p) => postMessage({ stage, p })); postMessage({ out: o }, o.map(x => x.buffer)); } catch (x) { postMessage({ error: String(x?.message || x) }); } };
