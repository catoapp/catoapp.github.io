'use strict';
/* ================= MIDI =================
   Files in, files out, and live keyboards. Notes are kept in sixteenth notes, like everything else in Cato. */
const MIDI = (() => {
  const B = bench, { el, btn, modal, dlg, toast, S, T } = B, cl = (v, a, b) => Math.min(b, Math.max(a, v)), CHUNK = 128, clean = s => String(s || '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  /* General MIDI drum notes to Cato's ten pads, and back */
  const G2P = { 35: 0, 36: 0, 38: 1, 40: 1, 39: 2, 37: 3, 31: 3, 42: 4, 44: 4, 46: 5, 26: 5, 69: 6, 70: 6, 54: 6, 82: 6, 41: 7, 43: 7, 45: 7, 47: 7, 48: 7, 50: 7, 56: 8, 49: 9, 57: 9, 51: 9, 52: 9, 53: 9, 55: 9, 59: 9 }, P2G = [36, 38, 39, 37, 42, 46, 70, 45, 56, 49];
  /* The 128 standard instruments, eight at a time, to the closest Cato sound */
  const FAM = [['piano', 'piano', 'piano', 'piano', 'epiano', 'epiano', 'pluck', 'epiano'], ['bells', 'bells', 'musicbox', 'bells', 'bells', 'bells', 'bells', 'pluck'], 'organ', 'guitar', ['fbass', 'fbass', 'fbass', 'fbass', 'fbass', 'fbass', 'acid', 'sub'], ['strings', 'strings', 'strings', 'strings', 'strings', 'pizz', 'pluck', 'b808'], ['strings', 'strings', 'strings', 'strings', 'vox', 'vox', 'vox', 'supersaw'], 'supersaw', 'lead', 'whistle', ['lead', 'supersaw', 'whistle', 'lead', 'lead', 'vox', 'supersaw', 'reese'], ['pad', 'pad', 'supersaw', 'vox', 'pad', 'airy', 'airy', 'pad'], 'airy', 'pluck', ['bells', 'cowlead', 'bells', 'pluck', 'b808', 'b808', 'b808', 'airy'], 'airy'];
  const instOf = (pg, avg) => { if (pg == null) return avg < 45 ? 'fbass' : 'piano'; const f = FAM[pg >> 3], k = Array.isArray(f) ? f[pg & 7] : f; return Object.hasOwn(INST, k) ? k : 'piano'; }, PROG = { piano: 0, epiano: 4, organ: 16, bells: 9, musicbox: 10, guitar: 24, strings: 48, pizz: 45, b808: 38, sub: 39, reese: 38, acid: 38, fbass: 33, pluck: 87, supersaw: 81, lead: 80, whistle: 78, chip: 80, cowlead: 80, pad: 89, vox: 52, airy: 88 };

  /* ---- reading a file ---- */
  function parse(ab) {
    let v = new DataView(ab), at = 0; if (ab.byteLength > 20 && v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x524d4944) at = 20; /* .rmi keeps the file inside a wrapper */
    if (ab.byteLength < at + 14 || v.getUint32(at) !== 0x4d546864) throw Error('not midi'); const hl = v.getUint32(at + 4), div = v.getUint16(at + 12), smpte = div & 0x8000, map = new Map(), tempos = []; let q = at + 8 + hl, bpm = 0, left = 400000;
    const per = smpte ? (256 - (div >> 8)) * (div & 255) * .5 : div || 480; /* files timed in seconds are read as 120 BPM */
    for (let k = 0; k < 256 && q + 8 <= v.byteLength; k++) {
      const len = v.getUint32(q + 4), isT = v.getUint32(q) === 0x4d54726b, end = Math.min(v.byteLength, q + 8 + len); let p = q + 8; q = q + 8 + len; if (!isT) continue; let t = 0, st = 0, name = ''; const on = {}, held = {}, pedal = {}, prog = {}, vol = {}, pan = {}, exp = {};
      const vl = () => { let n = 0, b, i = 0; do { b = v.getUint8(p++); n = n * 128 + (b & 127); } while (b & 128 && ++i < 4); return n; }, tk = ch => { const id = k + ':' + ch; if (!map.has(id)) map.set(id, { ch, name: '', notes: [] }); return map.get(id); };
      const off = (ch, d1, x, tt) => { tk(ch).notes.push({ p: d1, s: x[0] * 4 / per, l: Math.max(.125, (tt - x[0]) * 4 / per), v: x[1] / 127 }); };
      try {
        while (p < end && left-- > 0) {
          t += vl(); let b = v.getUint8(p); if (b & 128) { p++; if (b < 0xf0) st = b; } else b = st; if (!b) break;
          if (b === 0xff) { const ty = v.getUint8(p++), l = vl(); if (ty === 0x51 && l === 3) { const x = 6e7 / ((v.getUint8(p) << 16 | v.getUint16(p + 1)) || 5e5); tempos.push(x); if (!bpm) bpm = x; } if ((ty === 3 || ty === 4 && !name) && l) name = clean(new TextDecoder().decode(new Uint8Array(ab, p, Math.min(l, 200)))); p += l; if (ty === 0x2f) break; continue; }
          if (b >= 0xf0) { p += vl(); continue; }
          const c = b >> 4, ch = b & 15, d1 = v.getUint8(p++), d2 = c === 12 || c === 13 ? 0 : v.getUint8(p++), key = ch * 128 + d1;
          if (c === 9 && d2) { if (held[key]) { for (const x of held[key]) off(ch, d1, x, t); delete held[key]; } (on[key] ||= []).push([t, d2]); }
          else if ((c === 8 || c === 9) && on[key]?.length) { const x = on[key].shift(); if (pedal[ch] && ch !== 9) (held[key] ||= []).push(x); else off(ch, d1, x, t); }
          else if (c === 12) prog[ch] ??= d1; else if (c === 11) { if (d1 === 7) vol[ch] ??= d2; else if (d1 === 10) pan[ch] ??= d2; else if (d1 === 11) exp[ch] ??= d2; else if (d1 === 64) { pedal[ch] = d2 >= 64; if (!pedal[ch]) for (const n in held) if (n >> 7 === ch) { for (const x of held[n]) off(ch, n & 127, x, t); delete held[n]; } } }
        }
      } catch (e) { if (!(e instanceof RangeError)) throw e; } /* cut short: keep what was readable */
      for (const o of [on, held]) for (const n in o) for (const x of o[n]) off(n >> 7, n & 127, x, Math.max(t, x[0] + per / 4));
      for (const [id, x] of map) if (id.startsWith(k + ':')) Object.assign(x, { name, prog: prog[x.ch], vol: vol[x.ch] == null ? null : vol[x.ch] * (exp[x.ch] ?? 127) / 127, pan: pan[x.ch] });
    }
    /* program and volume are sometimes set in a different track from the notes */
    const list = [...map.values()].filter(x => x.notes.length); for (const x of list) { const o = [...map.values()].find(y => y !== x && y.ch === x.ch && y.prog != null); if (x.prog == null && o) x.prog = o.prog; } return { bpm: cl(bpm || 120, 20, 400), changes: new Set(tempos.map(x => Math.round(x))).size > 1, tracks: list };
  }
  /* ---- putting it in the song ---- */
  function put(m, name, at = 0) {
    const p = B.P, base = clean(name.replace(/\.\w+$/, '')) || 'MIDI', out = []; for (const x of m.tracks.slice(0, 40)) {
      const d = x.ch === 9, ns = x.notes.sort((a, b) => a.s - b.s), avg = ns.reduce((a, n) => a + n.p, 0) / ns.length, inst = instOf(x.prog, avg), nm = (x.name || (d ? 'Drums' : m.tracks.length > 1 ? INST[inst].name : base)).slice(0, 24), t = B.mkTrack(d ? 'drum' : 'synth', { name: nm, ...(d ? {} : { inst }) }); if (x.vol != null) t.vol = +cl(.8 * (x.vol / 100) ** .8, .05, 1).toFixed(2); if (x.pan != null) t.pan = +cl((x.pan - 64) / 63, -1, 1).toFixed(2); if (inst === 'strings' || inst === 'pad') t.rev = .25; p.tracks.push(t); out.push(t);
      /* Long parts are cut into 8-bar clips so they stay easy to edit, and repeats share one pattern. */
      const end = Math.ceil(Math.max(...ns.map(n => n.s + n.l)) / 16 - .02) * 16 || 16, seen = new Map(); let i = 0; for (let a = 0; a < end; a += CHUNK) {
        const L = Math.min(CHUNK, end - a), part = []; for (const n of ns) { const s = n.s - a, e = s + n.l; if (s >= L - 1e-6 || e <= 1e-6 || d && s < -1e-6) continue; if (s < -1e-6) continue; const pp = d ? G2P[n.p] ?? 6 : n.p; part.push([pp, +Math.max(0, s).toFixed(4), +Math.min(n.l, 4096).toFixed(4), +n.v.toFixed(3)]); } if (!part.length) continue;
        /* a note held past the end of its clip carries on into the next one */
        const key = L + JSON.stringify(part); let id = seen.get(key); if (!id) { id = B.mkPat(p, end > CHUNK ? `${nm} ${++i}` : nm, L, part); seen.set(key, id); } p.clips.push(B.mkClip(t.id, at + a, L, { pat: id }));
      }
    } return out;
  }
  function splitLong(m) { for (const x of m.tracks) { const o = []; for (const n of x.notes) { let { s, l } = n; while (x.ch !== 9 && Math.floor(s / CHUNK) !== Math.floor((s + l - .01) / CHUNK)) { const cut = (Math.floor(s / CHUNK) + 1) * CHUNK; o.push({ ...n, s, l: cut - s }); l -= cut - s; s = cut; } o.push({ ...n, s, l }); } x.notes = o; } }
  function bring(ab, name, at) {
    const m = parse(ab); if (!m.tracks.length) throw Error('empty'); splitLong(m); const p = B.P, was = p.clips.length > 0, bpm = Math.round(cl(m.bpm, 40, 240) * 10) / 10; if (!was) p.bpm = bpm; const ts = put(m, name, was ? at ?? 0 : 0); S.track = ts[0].id; S.clips.clear(); S.pat = p.clips.find(c => c.track === ts[0].id)?.pat || null;
    if (!SETEASY()) { S.parts = true; S.open = true; S.tab = 'edit'; } B.commit(); const n = m.tracks.length, say = `${n > 1 ? n + ' tracks' : '1 track'} from ${name}${m.changes ? '. Its tempo changes partway, so Cato uses the first one' : ''}`;
    if (was && Math.abs(bpm - p.bpm) > .5) modal('Use the file’s tempo?', el('p', {}, `${name} was made at ${bpm} BPM. Your song is at ${p.bpm}.`), btn(`Keep ${p.bpm} BPM`, () => { dlg.close(); toast(say); }, { className: 'b go' }), btn(`Change to ${bpm} BPM`, () => { dlg.close(); B.setBpm(bpm); toast(say); })); else toast(say, 5000); return ts;
  }
  const SETEASY = () => B.SET.v.easy;
  const pick = (at) => { const f = el('input', { type: 'file', multiple: true, accept: '.mid,.midi,.rmi,audio/midi,audio/x-midi' }); f.onchange = async () => { for (const x of f.files) try { bring(await x.arrayBuffer(), x.name, at); } catch (e) { toast(why(e, x.name), 6000); } }; f.click(); }, why = (e, n) => e?.message === 'empty' ? `${n} has no notes in it.` : `${n} isn’t a MIDI file Cato can read.`;

  /* ---- writing a file: one track for each instrument, ready for FL Studio, Ableton, Logic and the rest ---- */
  function build(p = B.P, only) {
    const D = 480, st = D / 4, enc = new TextEncoder(), vl = n => { n = Math.max(0, Math.round(n)); const o = [n & 127]; while (n > 127) { n = Math.floor(n / 128); o.unshift(n & 127 | 128); } return o; }, u32 = n => [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255], str = (ty, s) => { const b = [...enc.encode(s.slice(0, 100))]; return [0xff, ty, ...vl(b.length), ...b]; };
    const chunk = ev => { ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]); let last = 0; const o = []; for (const [t, , b] of ev) { const r = Math.max(0, Math.round(t)); o.push(...vl(r - last)); last = r; for (const x of b) o.push(x); } o.push(0, 0xff, 0x2f, 0); return [0x4d, 0x54, 0x72, 0x6b, ...u32(o.length), ...o]; };
    const us = Math.round(6e7 / p.bpm), head = chunk([[0, 0, str(3, p.name || 'Cato song')], [0, 1, [0xff, 0x51, 3, us >> 16 & 255, us >> 8 & 255, us & 255]], [0, 2, [0xff, 0x58, 4, 4, 2, 24, 8]]]), parts = []; let ch = 0;
    for (const t of p.tracks) {
      if (t.type === 'audio' || only && t.id !== only) continue; const drum = t.type === 'drum', c = drum ? 9 : (ch === 9 && ch++, ch++ % 16), ev = [[0, 0, str(3, t.name)]]; if (!drum) ev.push([0, 1, [0xc0 | c, PROG[t.inst] ?? 0]]); ev.push([0, 2, [0xb0 | c, 7, Math.round(cl((t.vol / .8) ** 1.25 * 100, 0, 127))]], [0, 3, [0xb0 | c, 10, Math.round(cl(t.pan * 63 + 64, 0, 127))]]); let n = 0; const raw = [];
      for (const k of p.clips) { const a = p.pats[k.pat]; if (k.track !== t.id || k.mute || !a) continue; const off = k.off || 0, z = k.len + off; for (let r = Math.floor(off / a.len); r * a.len < z; r++) for (const x of a.notes) { const s = r * a.len + x.s; if (x.s >= a.len || s < off || s >= z) continue; const abs = k.start + s - off, sw = swingAt(p, abs), key = drum ? P2G[x.p] ?? 36 : Math.round(x.p + (t.syn?.tr || 0)); if (key < 0 || key > 127) continue; raw.push([(abs + sw) * st, (abs + sw + (drum ? Math.min(1, x.l) : Math.min(x.l, z - s))) * st, key, cl(Math.round(x.v * 127), 1, 127)]); n++; } }
      raw.sort((a, b) => a[0] - b[0]); const lastOf = {}; for (const r of raw) { const o = lastOf[r[2]]; if (o && o[1] > r[0]) o[1] = Math.max(o[0] + 1, r[0]); lastOf[r[2]] = r; } for (const [a, b, k, v] of raw) ev.push([a, 6, [0x90 | c, k, v]], [Math.max(a + 1, b), 5, [0x80 | c, k, 0]]); if (n) parts.push(chunk(ev));
    } if (!parts.length) return null; return new Blob([new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, parts.length + 1, D >> 8, D & 255]), new Uint8Array(head), ...parts.map(x => new Uint8Array(x))], { type: 'audio/midi' });
  }
  const has = () => B.P.tracks.some(t => t.type !== 'audio' && B.P.clips.some(c => c.track === t.id && !c.mute && B.P.pats[c.pat]?.notes.length));
  const save = only => { const b = build(B.P, only); if (!b) return toast('There are no notes to save. Vocals and audio files can’t be turned into MIDI.', 5000); const t = only && B.track(only), n = (B.P.name + (t ? ' ' + t.name : '')).replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'song'; return B.save(n + '.mid', b); };

  /* ---- keyboards and pads, live ---- */
  let acc = null, state = 'none', seen = 0, last = ''; const held = new Map(), sus = new Set(); let pedal = false, told = 0; const can = () => !!navigator.requestMIDIAccess, ins = () => acc ? [...acc.inputs.values()].filter(i => i.state !== 'disconnected') : [], tell = () => dispatchEvent(new Event('cato-midi'));
  /* A keyboard plays the chosen instrument. With a vocal chosen it plays the last instrument used, so nobody presses keys and hears nothing. */
  let prev = null; const aim = () => { const t = B.track(S.track); if (t && t.type !== 'audio') return prev = t.id, t; return B.track(prev) || B.P.tracks.find(t => t.type === 'synth') || B.P.tracks.find(t => t.type === 'drum'); };
  async function noteOn(n, v, src) {
    const t = aim(); if (!t) { if (Date.now() - told > 6000) { told = Date.now(); toast('Add an instrument first, then your keyboard will play it.', 4000); } return; } const d = t.type === 'drum', p = d ? (G2P[n] ?? ((n - 36) % 10 + 10) % 10) : n, key = src + n; if (held.has(key)) noteOff(n, src, true); const h = { p, t: t.id }; held.set(key, h); sus.delete(key); if (d && !t.pads[p]) return; if (!B.ctx || B.ctx.state !== 'running') try { await B.wake(); } catch { return; } if (held.get(key) !== h) return;
    const vel = cl(.12 + v / 127 * .88, .1, 1), now = B.ctx.currentTime; h.v = d ? B.g.pad(t, p, now, vel) : B.g.note(t, p, now, 30, vel); const r = T.rec; if (r?.kind === 'keys' && r.track === t.id && now > r.t0 - .12) { const x = { id: B.uid(), p, s: B.posNow(), l: d ? 1 : 0, v: +vel.toFixed(3) }; r.notes.push(x); if (!d) { r.held[key] = x; h.r = r; } }
  }
  function noteOff(n, src, now) { const key = src + n, h = held.get(key); if (!h) return; if (pedal && !now) { sus.add(key); return; } held.delete(key); sus.delete(key); h.v?.release?.(B.ctx.currentTime); const x = h.r && T.rec === h.r && h.r.held[key]; if (x) { x.l = B.posNow() - x.s; if (x.l <= 0) x.l = 1; delete h.r.held[key]; } }
  const allOff = () => { pedal = false; for (const k of [...held.keys()]) { const h = held.get(k); held.delete(k); h.v?.release?.(B.ctx.currentTime); } sus.clear(); };
  function msg(e) { const [a, d1, d2] = e.data || []; if (!(a >= 0x80) || a >= 0xf0) return; const c = a >> 4, src = (e.target?.id || '') + ':' + (a & 15) + ':'; if (location.hash !== '#studio' && !/^#settings/.test(location.hash)) return; seen = Date.now(); if (c === 9 && d2) { last = B.NOTE[d1 % 12] + (Math.floor(d1 / 12) - 1); noteOn(d1, d2, src).catch(x => console.warn('midi', x)); tell(); } else if (c === 8 || c === 9) noteOff(d1, src); else if (c === 11) { if (d1 === 64) { pedal = d2 >= 64; if (!pedal) for (const k of [...sus]) { const i = k.lastIndexOf(':') + 1; noteOff(+k.slice(i), k.slice(0, i), true); } } else if (d1 === 123 || d1 === 120) allOff(); } }
  const hook = () => { for (const i of ins()) i.onmidimessage = msg; };
  async function connect(quiet) {
    if (!can()) { state = 'no'; return false; } if (acc) return true; try { acc = await navigator.requestMIDIAccess({ sysex: false }); } catch (e) { state = 'blocked'; if (!quiet) tell(); return false; } state = 'on'; hook(); let n = ins().length; if (!quiet && n) toast(`${ins()[0].name || 'MIDI keyboard'} is connected.`); acc.onstatechange = e => { hook(); const m = ins().length; if (e.port?.type === 'input') { if (m > n) toast(`${e.port.name || 'MIDI keyboard'} is connected. Pick an instrument and play.`); else if (m < n) { allOff(); toast(`${e.port.name || 'MIDI keyboard'} was unplugged.`); } } n = m; tell(); }; tell(); return true;
  }
  /* if it was allowed before, it's ready as soon as the studio opens */
  (async () => { try { if (can() && (await navigator.permissions.query({ name: 'midi' })).state === 'granted') connect(true); } catch { } })(); addEventListener('blur', allOff); addEventListener('hashchange', allOff);
  const app = () => window.Capacitor?.isNativePlatform?.() || location.protocol === 'cato:';
  const NOPE = () => app() ? 'The Cato app can’t use MIDI keyboards yet. Open Cato in Chrome on this device instead.' : /iPhone|iPad|iPod/.test(navigator.userAgent) || /Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1 ? 'iPhones and iPads don’t let websites use MIDI keyboards. It works on a computer, or in Chrome on Android.' : /Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent) ? 'Safari doesn’t support MIDI keyboards. Open Cato in Chrome, Edge or Firefox.' : 'This browser doesn’t support MIDI keyboards. Try Chrome or Edge.';
  const say = () => !can() ? NOPE() : state === 'blocked' ? app() ? NOPE() : 'Blocked. Click the icon beside the web address, allow MIDI devices, then try again.' : !acc ? 'Plug in a MIDI keyboard or pads to play and record.' : !ins().length ? 'Nothing plugged in yet. Cato will spot it when you do.' : `${ins().map(i => i.name || 'MIDI device').join(', ')}. ${last ? 'Last note: ' + last : 'Press a key to test it.'}`;
  function open() { const p = el('p', { role: 'status' }, say()), f = () => { p.textContent = say(); }; modal('MIDI', big('Open a MIDI file', 'Adds each part as its own track.', () => { dlg.close(); pick(Math.round(T.pos / 16) * 16); }), big('Save this song as MIDI', 'The notes only, for FL Studio, Ableton, Logic and others.', () => { dlg.close(); save(); }), el('h3', {}, 'Keyboard'), p, can() && !acc ? btn('Connect a keyboard', async e => { await connect(); e.target.hidden = !!acc; f(); }, { className: 'b go' }) : '', btn('Close', () => dlg.close())); addEventListener('cato-midi', f); dlg.addEventListener('close', () => removeEventListener('cato-midi', f), { once: true }); }
  const big = B.big; return { parse, bring, build, save, has, pick, why, connect, open, say, can, get on() { return !!acc; }, get inputs() { return ins(); } };
})();
window.MIDI = MIDI;
