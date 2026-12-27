'use strict';
/* ================= plugins installed on the computer (VST3) =================
   Only in the desktop app, where window.CatoHost talks to a helper program that runs them.
   A track's plugins run before Cato's own effects: t.vi is an instrument plugin, t.vst is a list of effect plugins.
   While a song plays, sound goes to the helper and back in small pieces a moment ahead of time. Exports use separate copies. */
const VST = (() => {
  const H = window.CatoHost, N = 2048, inst = new Map(), streams = new Map(), states = new Map(), prints = new Map(), dries = new Map(); let ahead = .24, api, plugins = [], fails = [], folders = [], scanning = null, died = [], paused = false, nid = 1;
  const items = t => [...(t.inst === 'vst' && t.vi ? [t.vi] : []), ...(t.type === 'audio' || t.inst === 'vst' ? t.vst || [] : []).filter(i => i.on !== false)], known = u => plugins.find(p => p.uid === u), key = (t, i) => t.id + ':' + i.id;
  const active = t => !!H && !paused && items(t).some(i => known(i.uid)) && !(t.inst === 'vst' && !known(t.vi?.uid)), live = t => items(t).filter(i => known(i.uid));
  const call = async (q, bin) => { const r = await H.call(q, bin); if (r.error) throw Error(r.error); return r; };
  const hash = s => { let a = 0x811c9dc5, b = 5381; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b, 33) + c | 0; } return 'v' + (a >>> 0).toString(36) + (b >>> 0).toString(36) + s.length.toString(36); };
  const state = async id => { if (!id) return ''; if (!states.has(id)) states.set(id, await api.get('meta', 'vst:' + id).catch(() => '') || ''); return states.get(id); };
  async function keep(s) { const id = hash(s); if (!states.has(id)) { states.set(id, s); await api.put('meta', 'vst:' + id, s).catch(() => { }); } return id; }
  /* ---- the copy of each plugin you hear and see ---- */
  function load(t, i, tag = '') {
    const k = key(t, i) + tag; let x = inst.get(k); if (x && x.uid === i.uid) return x.ready; if (x) drop(k);
    x = { k, uid: i.uid, t: t.id, i: i.id, tag, h: 0, latency: 0, st: i.st || '' }; inst.set(k, x); let said = 0; const slow = setTimeout(() => { said = 1; api.toast(`Loading ${i.name}…`, 60000); }, 700);
    x.ready = (async () => { const r = await call({ cmd: 'load', uid: i.uid, sr: SR, on: t.name, state: await state(x.st) }); if (inst.get(k) !== x) { call({ cmd: 'unload', h: r.h }).catch(() => { }); throw Error('gone'); } Object.assign(x, { h: r.h, latency: r.latency, editor: r.editor }); if (!x.st && !tag) x.init = await keep((await call({ cmd: 'get', h: x.h })).state); return x; })().catch(e => { if (inst.get(k) === x) { x.err = e.message; if (e.message !== 'gone' && e.message !== 'died') api.toast(`${i.name} couldn’t load: ${e.message}.`, 6000); } throw e; }).finally(() => { clearTimeout(slow); if (said) api.toast(x.err ? `${i.name} couldn’t load: ${x.err}.` : `${i.name} is ready`, x.err ? 6000 : 1500); });
    return x.ready;
  }
  function drop(k) { const x = inst.get(k); if (!x) return; inst.delete(k); if (x.h) call({ cmd: 'unload', h: x.h }).catch(() => { }); }
  const loaded = t => live(t).map(i => inst.get(key(t, i))).filter(x => x?.h && !x.err);
  /* Every change to the song: load what is new, let go of what was removed, and put back settings after an undo. */
  function sync() {
    if (!H) return; const P = api.P(), want = new Set(); for (const t of P.tracks) for (const i of [...(t.inst === 'vst' && t.vi ? [t.vi] : []), ...t.vst || []]) { const k = key(t, i); want.add(k); want.add(k + '~'); for (const x of [inst.get(k), inst.get(k + '~')]) if (x?.h && (i.st || '') !== x.st) { x.st = i.st || ''; const to = x.st || x.init; if (to) state(to).then(s => s && x.st === (i.st || '') && call({ cmd: 'set', h: x.h, state: s })).then(r => { if (r) x.latency = r.latency; }).catch(() => { }); } }
    for (const k of [...inst.keys()]) if (!want.has(k)) drop(k); for (const [id, s] of streams) { const t = P.tracks.find(t => t.id === id); if (!t || !active(t)) end(s, 0); else if (s.sig !== sigOf(t)) s.stale = true; }
  }
  const changed = async x => { try { const { state: s } = await call({ cmd: 'get', h: x.h }), id = await keep(s), t = api.P().tracks.find(t => t.id === x.t), i = t && [t.vi, ...t.vst || []].find(i => i?.id === x.i); if (!i || inst.get(x.k) !== x || i.st === id) return; x.st = i.st = id; api.commit(true); } catch { } };
  H?.on(e => { if (e.ev === 'died') return onDied(); if (e.ev === 'scan') { scanning = e.n ? e : null; return api?.draw(); } const x = [...inst.values()].find(x => x.h === e.h); if (!x || x.tag) return; if (e.ev === 'changed') { clearTimeout(x.q); x.q = setTimeout(() => changed(x), 500); } else if (e.ev === 'latency') { x.latency = e.latency; const s = streams.get(x.t); if (s) s.stale = true; } });
  function onDied() { const names = [...new Set([...inst.values()].map(x => known(x.uid)?.name))]; inst.clear(); streams.forEach(s => end(s, 0)); streams.clear(); const now = Date.now(); died = [...died.filter(t => now - t < 60000), now]; if (died.length > 1) { paused = true; api.toast(`${names.length === 1 ? names[0] : 'A plugin'} keeps crashing, so installed plugins are paused. Your song is safe.`, 9000); } else api.toast(`${names.length === 1 ? names[0] : 'A plugin'} crashed. Your song is safe, and Cato is loading it again.`, 6000); api.draw(); }
  /* ---- a track's sound before any plugin ---- */
  const clipsOf = t => api.clips().filter(c => c.track === t.id && !c.mute), sigOf = t => { const P = api.P(), cs = clipsOf(t); return JSON.stringify([P.bpm, cs.map(c => ({ ...c, name: 0 })), live(t).map(i => i.id + i.uid), t.inst === 'vst' ? [P.swing, t.syn?.tr, [...new Set(cs.map(c => c.pat))].map(p => P.pats[p])] : [P.key, P.scale, chainTune(t), t.chain?.filter(i => i.k === 'tune')]]); };
  async function dry(proj, t, clips, end) {
    clips = clips.filter(c => c.track === t.id && c.smp && !c.mute); const sig = JSON.stringify([t.id, end, proj.bpm, proj.key, proj.scale, clips.map(c => ({ ...c, name: 0 })), t.chain?.filter(i => i.k === 'tune')]); if (dries.has(sig)) return dries.get(sig);
    const go = (async () => { await Promise.all(clips.map(c => prepClip(c, t, proj))); const x = new OfflineAudioContext(2, Math.max(1, Math.ceil(end * 15 / proj.bpm * SR)), SR), f = Object.create(Graph.prototype); Object.assign(f, { ctx: x, proj, live: new Set(), audio: new Set(), ch: new Map([[t.id, { in: x.destination }]]), G: (v = 1) => { const g = x.createGain(); g.gain.value = v; return g; } }); schedule(f, proj, clips, 0, end, 0, end, true); const b = await x.startRendering(); return [b.getChannelData(0), b.getChannelData(1)]; })();
    dries.set(sig, go); while (dries.size > 3) dries.delete(dries.keys().next().value); go.catch(() => dries.delete(sig)); return go;
  }
  const endOf = cs => cs.reduce((m, c) => Math.max(m, c.start + c.len), 0);
  /* Notes that start in steps [a, b), as on and off events. n0 is the sample where step a falls. */
  function notes(proj, t, clips, a, b, n0, stop, into) { const f = { ch: new Map(), note: (tr, m, tt, dur, vel) => { const p = Math.min(127, Math.max(0, m + (tr.syn?.tr || 0))), id = nid++ % 1e6, on = n0 + tt * SR; into.push([on, p, Math.max(.01, vel), id], [on + Math.max(.02, dur) * SR - 1, p, 0, id]); }, pad() { } }; schedule(f, proj, clips.filter(c => c.pat), a, b, 0, stop, false); }
  const take = (ev, a, b) => { const o = [], rest = []; for (const e of ev) (e[0] < b ? o : rest).push(e); ev.length = 0; ev.push(...rest); return o.sort((x, y) => x[0] - y[0] || x[2] - y[2]).map(e => [Math.max(0, Math.round(e[0] - a)), e[1], e[2], e[3]]); };
  /* ---- playing ---- */
  function start(t, t0, pos) { const g = api.g(), ctx = g.ctx, xs = loaded(t), P = api.P(); t0 = Math.round(t0 * ctx.sampleRate) / ctx.sampleRate;
    const s = { t: t.id, sig: sigOf(t), t0, sps: 15 / P.bpm, hs: xs.map(x => x.h), L: xs.reduce((a, x) => a + x.latency, 0), n: 0, out: 0, skip: 0, segs: [{ n: 0, pos }], ev: [], on: new Set(), src: new Set(), clips: clipsOf(t), dry: null }; s.skip = s.L; streams.set(t.id, s); if (t.type === 'audio') dry(P, t, s.clips, endOf(s.clips)).then(d => { s.dry = d; pump(s); }).catch(() => end(s, 0)); else s.dry = 1; return s; }
  function end(s, at) { if (streams.get(s.t) === s) streams.delete(s.t); s.dead = at || 1; const c = api.g()?.ctx, t = Math.max(at || 0, c.currentTime); for (const v of s.src) try { v.g.gain.setValueAtTime(1, t); v.g.gain.linearRampToValueAtTime(0, t + .006); v.s.stop(t + .008); } catch { } if (s.on.size) call({ cmd: 'run', chain: s.hs, n: 256, bpm: 120, ppq: 0, notes: [...s.on].map(k => { const [p, id] = k.split('/'); return [0, +p, 0, +id]; }) }, new ArrayBuffer(2048)).catch(() => { }); }
  const posAt = (s, n) => { let a = s.segs[0]; for (const x of s.segs) if (x.n <= n + .5) a = x; return a.pos + (n - a.n) / SR / s.sps; };
  function pump(s) {
    if (s.dead || !s.dry) return; const g = api.g(), ctx = g.ctx, P = api.P(), t = P.tracks.find(t => t.id === s.t); if (!t) return;
    while (s.t0 + (s.n - s.L) / SR < ctx.currentTime + (document.hidden ? 1.4 : ahead) && !s.dead) {
      const b = api.bounds(), stop = b ? b[1] : Infinity, per = s.sps * SR, buf = new Float32Array(N * 2), p0 = posAt(s, s.n); let k = 0;
      while (k < N) { const seg = s.segs.at(-1), n = s.n + k; let pos = seg.pos + (n - seg.n) / per; if (b && pos >= stop - 1e-6) { const at = seg.n + (stop - seg.pos) * per; s.segs.push({ n: at, pos: b[0] }); if (s.segs.length > 60) s.segs.splice(0, 20); continue; }
        const m = Math.min(N - k, b ? Math.max(1, Math.ceil(seg.n + (stop - seg.pos) * per - n)) : N); if (t.type === 'audio') { const i = Math.round(pos * per); for (let c = 0; c < 2; c++) if (i < s.dry[c].length) buf.set(s.dry[c].subarray(i, Math.min(s.dry[c].length, i + m)), c * N + k); } else notes(P, t, s.clips, pos, Math.min(stop, pos + m / per), n, stop, s.ev); k += m; }
      const ev = take(s.ev, s.n, s.n + N); for (const e of ev) e[2] ? s.on.add(e[1] + '/' + e[3]) : s.on.delete(e[1] + '/' + e[3]); const first = s.n === 0; s.n += N;
      call({ cmd: 'run', chain: s.hs, n: N, reset: first, bpm: P.bpm, ppq: p0 / 4, notes: ev }, buf.buffer).then(r => got(s, new Float32Array(r.bin.buffer, r.bin.byteOffset, N * 2))).catch(() => { if (!s.dead) end(s, 0); });
    }
  }
  function got(s, d) {
    const g = api.g(), ctx = g.ctx, ch = g.ch.get(s.t); if (!ch || s.dead === 1) return; let a = 0; if (s.skip) { a = Math.min(N, s.skip); s.skip -= a; if (a === N) return; } const len = N - a, b = ctx.createBuffer(2, len, SR); b.copyToChannel(d.subarray(a, N), 0); b.copyToChannel(d.subarray(N + a, N * 2), 1);
    const at = s.t0 + s.out / SR; s.out += len; if (s.dead && at >= s.dead) return; const late = ctx.currentTime + .003 - at; if (late > len / SR) { slip(); return; } const src = ctx.createBufferSource(), v = ctx.createGain(), w = Math.max(at, at + late); src.buffer = b; src.connect(v).connect(ch.in); if (at === s.t0 || late > 0) { v.gain.setValueAtTime(0, w); v.gain.linearRampToValueAtTime(1, w + .004); } if (late > 0) slip();
    src.start(w, Math.max(0, late)); const e = { s: src, g: v }; s.src.add(e); src.onended = () => { s.src.delete(e); v.disconnect(); }; if (s.dead) { v.gain.setValueAtTime(1, s.dead); v.gain.linearRampToValueAtTime(0, s.dead + .006); src.stop(s.dead + .008); }
  }
  /* Sound came back too late: work further ahead from now on. */
  const slip = () => { VST.late++; ahead = Math.min(.6, ahead + .06); };
  /* Called with each stretch of song the player schedules: step `pos` sounds at time `t`. */
  function at(t, pos, sps) {
    if (!H) return; const P = api.P(), g = api.g(), now = g.ctx.currentTime, b = api.bounds(); g.vst = new Set();
    for (const tr of P.tracks) { if (!active(tr)) continue; const lv = live(tr); if (lv.some(i => inst.get(key(tr, i))?.err)) { if (tr.inst === 'vst') g.vst.add(tr.id); if (!loaded(tr).length) continue; } g.vst.add(tr.id); let s = streams.get(tr.id); if (P.tracks.some(x => x.solo) ? !tr.solo : tr.mute) { if (s) end(s, 0); continue; }
      if (g.skip === tr.id) { if (s) end(s, 0); continue; }
      const wait = lv.filter(i => { const x = inst.get(key(tr, i)); return !x || !x.h && !x.err; }); if (wait.length) { for (const i of wait) load(tr, i).catch(() => { }); continue; }
      const off = s && (s.stale || s.sps !== sps || (t - s.t0) * SR < s.n - s.L && Math.abs(posAt(s, (t - s.t0) * SR) - pos) > .01 && !(b && Math.abs(posAt(s, (t - s.t0) * SR) - pos) > b[1] - b[0] - .02)); if (s && !off) { pump(s); continue; }
      let t0 = t, p = pos; if (t < now + .1) { t0 = now + ahead * .85; p = pos + (t0 - t) / sps; if (b && p >= b[1]) p = b[0] + (p - b[1]) % (b[1] - b[0]); } if (s) end(s, t0); pump(start(tr, t0, p)); }
  }
  async function ready() { if (!H) return; const P = api.P(), on = P.tracks.filter(active); await Promise.all(on.flatMap(t => [...live(t).map(i => load(t, i).catch(() => { })), t.type === 'audio' ? dry(P, t, clipsOf(t), endOf(clipsOf(t))).catch(() => { }) : 0])); return on.length > 0; }
  const halt = () => { for (const s of [...streams.values()]) end(s, 0); };
  /* ---- one note, for the keyboard and for clicking notes ---- */
  function hear(g, tr, midi, t, dur, vel) {
    if (!H || !tr.vi || !known(tr.vi.uid) || paused) return; const c = g.ch.get(tr.id), x = g.ctx, out = x.createGain(), len = Math.round(SR * Math.min(6, dur + 1.2)), off = Math.round(SR * Math.min(5, dur)), id = nid++ % 1e6; let rel = null, src = null; out.connect(c.in);
    load(tr, tr.vi, '~').then(p => call({ cmd: 'run', chain: [p.h], n: len, reset: true, bpm: api.P().bpm, ppq: 0, notes: [[0, Math.min(127, Math.max(0, midi + (tr.syn?.tr || 0))), vel, id], [off, midi + (tr.syn?.tr || 0), 0, id]] }, new ArrayBuffer(len * 8)).then(r => { const d = new Float32Array(r.bin.buffer, r.bin.byteOffset, len * 2), b = x.createBuffer(2, len, SR), L = Math.min(len - 1, p.latency); b.copyToChannel(d.subarray(L, len), 0); b.copyToChannel(d.subarray(len + L, len * 2), 1); src = x.createBufferSource(); src.buffer = b; src.connect(out); src.start(Math.max(t, x.currentTime)); src.onended = () => out.disconnect(); if (rel != null) fade(rel); })).catch(() => { });
    const fade = tt => { tt = Math.max(tt, x.currentTime + (src ? 0 : .05)); out.gain.setTargetAtTime(0, tt, .08); try { src?.stop(tt + .6); } catch { } }; return { release: tt => { rel = tt; if (src) fade(tt); } };
  }
  /* ---- exports ---- */
  async function print(proj, t, from, to, tail) {
    const lv = live(t), cs = proj.clips.filter(c => c.track === t.id && !c.mute), sig = JSON.stringify([from, to, tail, proj.bpm, proj.swing, proj.key, proj.scale, t.id, t.syn?.tr, cs.map(c => ({ ...c, name: 0 })), lv, [...new Set(cs.map(c => c.pat).filter(Boolean))].map(p => proj.pats[p]), t.chain?.filter(i => i.k === 'tune')]); if (prints.has(sig)) return prints.get(sig);
    const hs = []; let L = 0; try {
      for (const i of lv) { try { const r = await call({ cmd: 'load', uid: i.uid, sr: SR, offline: true, state: await state(i.st) }); hs.push(r.h); L += r.latency; } catch (e) { api.toast(`${i.name} couldn’t load, so it was left out.`, 6000); if (i === t.vi) return null; } } if (!hs.length) return null;
      const sps = 15 / proj.bpm, total = Math.ceil(((to - from) * sps + tail) * SR), out = [new Float32Array(total), new Float32Array(total)], M = 16384, d = t.type === 'audio' ? await dry(proj, t, cs, endOf(cs)) : null, ev = [], body = Math.round((to - from) * sps * SR), i0 = Math.round(from * sps * SR); if (!d) notes(proj, t, cs, from, to, 0, to, ev);
      for (let n = 0; n < total + L; n += M) { const buf = new Float32Array(M * 2); if (d) for (let c = 0; c < 2; c++) { const a = Math.min(d[c].length, i0 + n), b = Math.min(d[c].length, i0 + Math.min(n + M, body)); if (b > a) buf.set(d[c].subarray(a, b), c * M); }
        const r = await call({ cmd: 'run', slow: true, chain: hs, n: M, reset: n === 0, bpm: proj.bpm, ppq: (from + n / SR / sps) / 4, notes: take(ev, n, n + M) }, buf.buffer), o = new Float32Array(r.bin.buffer, r.bin.byteOffset, M * 2); for (let c = 0; c < 2; c++) { const a = Math.max(0, L - n), w = n + a - L, k = Math.min(M - a, total - w); if (k > 0) out[c].set(o.subarray(c * M + a, c * M + a + k), w); } }
      const b = new AudioBuffer({ length: total, numberOfChannels: 2, sampleRate: SR }); out.forEach((x, c) => b.copyToChannel(x, c)); prints.set(sig, b); while (prints.size > 4) prints.delete(prints.keys().next().value); return b;
    } finally { for (const h of hs) call({ cmd: 'unload', h }).catch(() => { }); }
  }
  async function printAll(proj, from, to, tail) { const m = new Map(); if (!H) return m; const solo = proj.tracks.some(t => t.solo); for (const t of proj.tracks) if (active(t) && !t.mute && (!solo || t.solo) && proj.clips.some(c => c.track === t.id && !c.mute)) { const b = await print(proj, t, from, to, tail); if (b) m.set(t.id, b); } return m; }
  /* ---- the plugin list ---- */
  async function init(a) { api = a; if (!H) return; const r = await H.list(); ({ list: plugins, fails, folders } = r); api.draw(); H.rescan(false).then(take2); clean(); }
  const take2 = r => { ({ list: plugins, fails, folders } = r); scanning = null; api.draw(); sync(); return r; };
  /* Settings no saved song uses any more. */
  async function clean() { try { const js = (await api.all('songs')).map(s => s.json).join(' ') + JSON.stringify(api.P()); for (const k of await api.keys('meta')) if (String(k).startsWith('vst:') && !js.includes(k.slice(4))) await api.rm('meta', k); } catch { } }
  const mk = p => ({ id: Math.random().toString(36).slice(2, 10), uid: p.uid, name: p.name, vendor: p.vendor, on: true });
  async function open(t, i, quiet) { if (paused) { paused = false; died = []; } if (!known(i.uid)) return api.toast(`${i.name} isn’t installed on this computer.`, 5000); try { const x = await load(t, i); if (quiet && !x.editor) return; await call({ cmd: 'open', h: x.h }); } catch (e) { if (e.message !== 'died') api.toast(`${i.name} couldn’t open: ${e.message}.`, 5000); } }
  const used = p => new Set(p.tracks.flatMap(t => [t.vi, ...t.vst || []]).map(i => i?.st).filter(Boolean));
  const fix = p => { const ok = i => i && typeof i.uid === 'string' && /^[0-9A-F]{32}$/i.test(i.uid) ? { id: /^\w{1,16}$/.test(i.id) ? i.id : mk(i).id, uid: i.uid, name: String(i.name || 'Plugin').slice(0, 60), vendor: String(i.vendor || '').slice(0, 60), on: i.on !== false, ...(/^v\w{4,40}$/.test(i.st) ? { st: i.st } : {}) } : null; for (const t of p.tracks) { if (t.vst) { t.vst = (Array.isArray(t.vst) ? t.vst : []).map(ok).filter(Boolean).slice(0, 12); if (!t.vst.length) delete t.vst; } if (t.vi && !(t.vi = ok(t.vi))) delete t.vi; } };
  return { host: !!H, late: 0, init, sync, at, ready, halt, hear, printAll, print, open, mk, fix, used, state, known, inst, streams, sigOf, active, putState: (id, s) => { if (/^v\w{4,40}$/.test(id) && typeof s === 'string') { states.set(id, s); return api.put('meta', 'vst:' + id, s); } }, load, get lead() { return ahead; }, get list() { return plugins; }, get fails() { return fails; }, get folders() { return folders; }, get scanning() { return scanning; }, get paused() { return paused; }, resume() { paused = false; died = []; }, rescan: all => H.rescan(all).then(take2), addFolder: () => H.addFolder().then(r => r && take2(r)), dropFolder: f => H.dropFolder(f).then(take2) };
})();
