'use strict';
/* ================= presets from BandLab =================
   Paste a preset's share link and Cato reads its list of effects and knob settings, then rebuilds it with its own effects.
   Nothing but that one link is asked for, and only when someone presses the button. */
const BANDLAB = (() => {
  const { el, btn, modal, dlg, toast } = bench, cl = (v, a, b) => Math.min(b, Math.max(a, v)), num = (v, d) => Number.isFinite(+v) && v !== null && v !== '' ? +v : d, r1 = v => Math.round(v * 10) / 10, ms = (s, d) => r1(num(s, d) * 1000), pc = (v, d) => Math.round(num(v, d) * 100);
  /* BandLab names note lengths; Cato counts them in beats. */
  const BEAT = { whole: 4, half: 2, quarter: 1, eighth: .5, sixteenth: .25, thirtySecond: .125 }, NN = NOTES.slice(1).map(n => n[0]), near = b => NN.reduce((a, v) => Math.abs(Math.log(v / b)) < Math.abs(Math.log(a / b)) ? v : a);
  const beats = s => { const m = /^(whole|half|quarter|eighth|sixteenth|thirtySecond)Note(Dotted|Triplet)?/i.exec(String(s || '')) || /^(dotted|triplet)?(whole|half|quarter|eighth|sixteenth|thirtySecond)/i.exec(String(s || '')); if (!m) return null; const all = m[0].toLowerCase(), k = Object.keys(BEAT).find(k => all.includes(k.toLowerCase())); return near(BEAT[k] * (all.includes('dotted') ? 1.5 : all.includes('triplet') ? 2 / 3 : 1)); };
  const hz = (v, lo, hi) => { v = num(v, .3); return +(v <= 1 ? lo * (hi / lo) ** v : cl(v, lo, hi)).toFixed(2); }, bpm = () => bench.P?.bpm || 120, beatOf = f => { const b = bpm() / 60 / f, all = NOTES.map(n => n[0]); return all.reduce((a, v) => Math.abs(Math.log(v / b)) < Math.abs(Math.log(a / b)) ? v : a); };
  /* Which kind of room a reverb's name sounds like. */
  const room = s => { s = String(s || ''); return /plate/i.test(s) ? ['plate', 1.8] : /spring/i.test(s) ? ['spring', 2] : /church|cathedral|abbey|chapel|dome/i.test(s) ? ['hall', 4.5] : /hall|institute|theat|arena|stadium|gym/i.test(s) ? ['hall', 2.6] : /stair|tunnel|garage|warehouse|pool/i.test(s) ? ['hall', 2] : /booth|closet|car|phone/i.test(s) ? ['room', .4] : /room|studio|chamber|kitchen|bath/i.test(s) ? ['room', .9] : ['plate', 1.6]; };
  const eqz = p => { /* one Cato band reaches 15 dB, so a deeper cut is stacked */ const g = num(p.peakGain, 0), n = cl(Math.ceil(Math.abs(g) / 15), 1, 3); return Array.from({ length: n }, (_, i) => ['eqz', { lo: i ? 20 : num(p.hpfFreq, 20), hi: i ? 20000 : num(p.lpfFreq, 20000), f: num(p.peakFreq, 1000), g: r1(g / n), w: num(p.peakQ, 1) }]); };
  const delay = (k, p, sync, sec) => { const n = sync ? beats(sync) : null; return [k, { n: n ?? 0, ms: cl(ms(sec, .35), 20, 1500), fb: cl(pc(p.feedback, .3), 0, 95), to: cl(num(p.cutoff, 4500), 500, 16000), mix: pc(p.dryWetMix, .2) }]; };
  const FXCAB = s => /twin/i.test(s) ? 'twin' : /ac30|vox|chime/i.test(s) ? 'chime' : /mesa|rect/i.test(s) ? 'tight' : /green|v30|vintage/i.test(s) ? 'round' : /bass|ampeg|8x10/i.test(s) ? 'bass' : /short|1x12/i.test(s) ? 'small' : 'stack';
  /* slug: [how close it is, settings → Cato effects]. 1 means the same controls in the same units; 2 means the same effect, set by ear. */
  const MAP = {
    expGate: [1, p => [['gate', { at: ms(p.attack, .003), re: ms(p.release, .15), th: num(p.threshold, -42) }]]],
    deEsser: [1, p => [['deess', { f: num(p.frequency, 6500), th: num(p.threshold, -30) }]]],
    bossGE7: [1, p => [['eqg', { ...Object.fromEntries([100, 200, 400, 800, 1600, 3200, 6400].map(f => ['b' + f, num(p[`gainAt${f}Hz`], 0)])), lv: num(p.level, 0) }]]],
    threeBandEq: [1, p => [['eq3', { lo: num(p.lowGain, 0), mi: num(p.midGain, 0), hi: num(p.highGain, 0), mf: num(p.midFreq, 1200) }]]],
    threeBandEq2: [1, eqz],
    filter: [1, p => { const m = String(p.filterType || 'lowpass').toLowerCase(), ok = ['lowpass', 'highpass', 'bandpass', 'notch', 'peaking', 'lowshelf', 'highshelf']; return [['mfilt', { m: ok.includes(m) ? m : 'peaking', f: num(p.frequency, 1000), q: num(p.q, 1), g: num(p.gain, 0) }]]; }],
    /* This one lifts the level by itself the harder it works, so the same lift is worked out here. */
    compressor: [1, p => { const th = num(p.threshold, -24), ra = num(p.ratio, 4); return [['comp', { at: ms(p.attack, .003), re: ms(p.release, .25), th, ra, kn: num(p.knee, 6), mk: r1(cl(-th * (1 - 1 / Math.max(1, ra)) * .6, 0, 24)) }]]; }],
    compr1176: [2, p => { const r = parseFloat(p.ratio), all = !Number.isFinite(r), gi = num(p.gain, 0); return [['comp', { at: cl(num(p.attack, .4), .1, 5), re: cl(Math.round(50 * 22 ** (cl(num(p.release, 5), 0, 10) / 10)), 50, 1100), th: r1(cl(-14 - gi, -60, 0)), ra: all ? 20 : r, kn: 3, mk: r1(cl(gi + num(p.makeup, 0) + 4, 0, 24)) }]]; }],
    la2aCompr: [2, p => [['opto', { g: r1(cl(num(p.makeupGain, 6) / 24 * 100, 0, 100)), sq: cl(num(p.threshold, 40), 0, 100), m: p.mode === 'limit' ? 'l' : 'c' }]]],
    backCompr: [2, p => [['fbk', { at: ms(p.attack, .02), re: ms(p.release, .3), th: r1(cl(num(p.threshold, 50), 0, 100) / 10), ra: num(p.ratio, 3), g: r1(num(p.makeupGain, 5) - 5) }]]],
    masteringLimiter: [2, p => [['limit', { gi: r1(cl(num(p.gain, 0) + num(p.enhance, 0) / 4, 0, 24)), ce: -1, re: cl(ms(p.release, .08), 10, 500) }]]],
    simpleStudioReverb: [2, p => [['studio', { mix: r1(num(p.mix, 2) * 10), to: r1(num(p.color, 5) * 10), s: r1(num(p.size, 3) * 10) }]]],
    univerb: [2, p => { const [t, s] = room(p.irType); return [['reverb', { t, s, pd: 10, to: 9000, lc: 150, mix: pc(p.dryWetMix, .2) }]]; }],
    springReverb2: [2, p => [['spring', { s: /long|large/i.test(p.mode) ? 3 : /short|small/i.test(p.mode) ? 1.2 : 2, mix: num(p.intensity, 30) }]]],
    ddelay: [1, p => [['delay', { n: 0, ms: ms(p.time, .3), fb: num(p.regen, 20), lc: num(p.hpf, 100), to: num(p.lpf, 8000), dr: num(p.dry, 100), we: num(p.wet, 20), v: num(p.level, 0) }]]],
    pingpongDelay: [1, p => [delay('ping', p, p.delayUnitSelection === 'delayTimeSec' ? null : p.delayTimeBeats, p.delayTimeSec)]],
    beatSyncDelay2: [1, p => [delay('echo', p, p.delayUnitSelection === 'delayTime' ? null : p.syncDelay, p.delayTime)]],
    tremolo: [2, p => { const n = beatOf(hz(p.rate, .1, 20)), dp = pc(p.depth, .6); return [[num(p.spread, 0) > 90 ? 'apan' : 'trem', { n, dp }]]; }],
    vocalDoubler: [2, p => [['double', { a: pc(p.depth, .5), w: pc(p.spread, 1) }]]],
    chorus: [2, p => [['chorus', { r: hz(p.rate, .05, 8), dp: pc(p.depth, .45) }]]],
    dimensionD: [2, p => [['dim', { m: cl(parseInt(p.preset, 10) || 2, 1, 4) }]]],
    mxrPhase90: [2, p => [['ph70', { r: +(.05 * 120 ** (cl(num(p.speed, 4), 0, 10) / 10)).toFixed(2) }]]],
    enhancer: [2, p => [['enh', { mix: pc(p.dryWetMix, .4), m: /warm|deep/i.test(p.mode) ? 'warm' : /bright|air|crisp/i.test(p.mode) ? 'bright' : /close|prox|intim/i.test(p.mode) ? 'close' : 'clear' }]]],
    bossBD2: [2, p => [['od', { a: num(p.drive, 4), to: num(p.tone, num(p.mid, .5) <= 1 ? 3 + num(p.mid, .5) * 4 : num(p.mid, 5)), v: num(p.level, 5) }]]],
    guitarAmp: [2, p => [['gamp', { dr: num(p.drive, 5), ba: num(p.bass, 5), mi: num(p.mid, 5), tr: num(p.treble, 5), pr: num(p.presence, 5), vo: num(p.master, 5), cab: FXCAB(p.irType || '') }]]]
  };
  /* Effects we haven't seen in a preset yet: go by the name, and say so. */
  const GUESS = [[/pitch.*(corr|auto)|auto.?(pitch|tune)|tune/i, 'tune'], [/octav/i, 'oct'], [/harmon/i, 'harm'], [/pitch|transpos/i, 'pitch', p => ({ semi: Math.round(num(p.semitones ?? p.pitch ?? p.shift, 0)) })], [/de.?ess/i, 'deess'], [/gate/i, 'gate'], [/multi.?band/i, 'multi'], [/limit/i, 'limit'], [/transient/i, 'punch'], [/la2a|opto|level/i, 'opto'], [/sustain/i, 'pedal'], [/compand/i, 'compand'], [/comp/i, 'comp'], [/graphic|ge7|10band|8band/i, 'eqg'], [/eq/i, 'eq3'], [/auto.?wah|wah/i, 'awah'], [/auto.?filter/i, 'afilt'], [/filter|pass/i, 'filt'], [/excit|air/i, 'air'], [/enhanc/i, 'enh'], [/bass.*amp|ampeg/i, 'bamp'], [/bass/i, 'bass'], [/cab/i, 'gcab'], [/amp/i, 'gamp'], [/radio|telephone|megaphone/i, 'radio'], [/bit|crush|lo.?fi/i, 'crush'], [/fuzz|muff/i, 'fuzz'], [/overdrive|screamer|tube|drive|bd2|ds1/i, 'od'], [/satur|tape(?!.*delay)|warm/i, 'warm'], [/dist/i, 'dist'], [/ring/i, 'ring'], [/revers.*verb/i, 'swell'], [/shimmer/i, 'shim'], [/gat.*verb/i, 'gated'], [/spring/i, 'spring'], [/plate/i, 'plate'], [/hall/i, 'hall'], [/verb|room/i, 'studio'], [/ping/i, 'ping'], [/slap/i, 'slap'], [/tape.*delay/i, 'tape'], [/delay|echo/i, 'echo'], [/doubl/i, 'double'], [/wide|stereo|imag/i, 'wide'], [/pan/i, 'apan'], [/chorus|ensemble|ce1/i, 'chorus'], [/flang/i, 'flange'], [/phas/i, 'phase'], [/vibr/i, 'vib'], [/trem/i, 'trem'], [/rot|leslie/i, 'rot'], [/gain|volume/i, 'gain', p => ({ g: num(p.gain ?? p.level, 0) })]];
  const NAME = { expGate: 'Noise Gate', deEsser: 'De-Esser', bossGE7: 'Graphic EQ', threeBandEq: '3-Band EQ', threeBandEq2: 'Parametric EQ', filter: 'Filter', compressor: 'Compressor', compr1176: 'Studio Compressor', la2aCompr: 'Leveling Compressor', backCompr: 'Vintage Compressor', masteringLimiter: 'Limiter', simpleStudioReverb: 'Studio Reverb', univerb: 'Room Reverb', springReverb2: 'Spring Reverb', ddelay: 'Digital Delay', pingpongDelay: 'Ping-Pong Delay', beatSyncDelay2: 'Synced Delay', tremolo: 'Tremolo', vocalDoubler: 'Vocal Doubler', chorus: 'Chorus', dimensionD: 'Dimension Chorus', mxrPhase90: 'Phaser', enhancer: 'Enhancer', bossBD2: 'Overdrive', guitarAmp: 'Guitar Amp' }, nice = s => NAME[s] || String(s).replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/^./, c => c.toUpperCase()).slice(0, 40);
  function convert(list) {
    const chain = [], rows = []; for (const e of (Array.isArray(list) ? list : []).slice(0, 24)) {
      const slug = String(e?.slug || ''), p = e?.params && typeof e.params === 'object' ? e.params : {}, on = e.bypass !== true; let how = 0, made = []; const known = Object.hasOwn(MAP, slug) && MAP[slug];
      if (known) { how = known[0]; made = known[1](p); } else { const q = GUESS.find(g => g[0].test(slug)); if (q) { how = 3; made = [[q[1], q[2]?.(p) || {}]]; } }
      for (const [k, v] of made) chain.push(fx(k, v, on)); rows.push({ from: nice(slug), to: made.length ? FXTYPES[made[0][0]].n : '', how, on });
    } return { chain: fxClean(chain), rows };
  }
  const token = s => /effect-presets\/([0-9a-f]{16,}(?:-[0-9a-f]{16,})*(?:-user)?)/i.exec(s)?.[1] || /^\s*([0-9a-f]{32}(?:-[0-9a-f]{32}){1,3}(?:-user)?)\s*$/i.exec(s)?.[1];
  async function read(link) {
    const t = token(link); if (!t) throw Error(/bandlab\.(com|app)|bnd\.la/i.test(link) ? 'That’s a BandLab link, but not to a preset. Open the preset itself, press Share, then Copy link.' : 'Paste the preset’s share link. It looks like bandlab.com/effect-presets/ and then a long code.');
    let r; const stop = new AbortController(), tm = setTimeout(() => stop.abort(), 15000); try { r = await fetch('https://www.bandlab.com/api/v1.3/effect-presets/' + t, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: stop.signal }); } catch { throw Error(navigator.onLine === false ? 'You’re offline. Connect, then try again.' : 'BandLab didn’t answer. Try again in a minute.'); } finally { clearTimeout(tm); }
    if (!r.ok) throw Error([400, 401, 403, 404, 410].includes(r.status) ? 'BandLab says that preset isn’t there or isn’t shared. In BandLab, open it, press Share, and copy a new link.' : 'BandLab isn’t answering right now. Try again in a minute.');
    const j = await r.json().catch(() => null); if (!Array.isArray(j?.effects) || !j.effects.length) throw Error('That preset has no effects in it.'); return { name: String(j.displayName || 'BandLab preset').replace(/\s+/g, ' ').trim().slice(0, 30) || 'BandLab preset', ...convert(j.effects) };
  }
  const HOW = { 0: ['No match', 'x'], 1: ['Same settings', 'a'], 2: ['Close match', 'b'], 3: ['Closest effect, default settings', 'c'] };
  function show(m) {
    const n = el('input', { type: 'text', value: m.name, maxLength: 30, ariaLabel: 'Preset name' }), tuned = m.chain.some(i => i.k === 'tune'), tune = el('input', { type: 'checkbox' }), add = use => () => { const name = n.value.trim() || m.name, own = bench.ownVox(); let nm = name, k = 2; while (own.some(o => o.name.toLowerCase() === nm.toLowerCase())) nm = `${name.slice(0, 26)} ${k++}`; const chain = tune.checked && !tuned ? [fx('tune', { amt: 100, spd: 80 }), ...m.chain] : m.chain, v = { id: bench.uid(), type: 'audio', name: nm, chain: fxClean(chain), blend: 1, pic: '' }; bench.mine.push(v); bench.savePresets(); dlg.close(); dispatchEvent(new Event('cato-presets')); if (use) { const t = bench.toVox(); bench.usePreset(t, bench.findVox(v.id)); if (location.hash !== '#studio') location.hash = '#studio'; } toast(use ? `${nm} is on your vocal, and saved in your presets.` : `${nm} saved in your presets.`, 4500); };
    if (!m.chain.length) return modal('Nothing matched', el('p', {}, 'Cato doesn’t have a match for the effects in that preset yet.'), btn('Close', () => dlg.close()));
    modal('Your preset is ready', n, el('ul', { className: 'blr' }, ...m.rows.map(r => el('li', { className: 'h' + HOW[r.how][1] }, el('b', {}, r.from), el('span', {}, (r.how ? HOW[r.how][0] : 'Cato doesn’t have this one') + (r.on ? '' : '. It’s switched off'))))),
      tuned ? '' : el('label', { className: 'chk' }, tune, el('span', {}, 'Add autotune too. This preset doesn’t include any.')), el('p', { className: 'note' }, 'Rebuilt with Cato’s own effects, so it will sound close but not identical. Nudge the knobs until it feels right.'), btn('Use it on my vocal', add(true), { className: 'b go' }), btn('Just save it', add(false)), btn('Cancel', () => dlg.close()));
  }
  function open(link = '') {
    const i = el('input', { type: 'url', value: link, placeholder: 'bandlab.com/effect-presets/…', ariaLabel: 'BandLab preset link', autocomplete: 'off', spellcheck: false }), er = el('p', { className: 'er', role: 'alert' }), b = btn('Bring it over', go, { className: 'b go' }); async function go() { er.textContent = ''; b.disabled = true; b.textContent = 'Reading the preset…'; try { const m = await read(i.value); if (dlg.open) show(m); } catch (e) { er.textContent = e.message; b.disabled = false; b.textContent = 'Bring it over'; } } i.onkeydown = e => { if (e.key === 'Enter') go(); };
    modal('Bring a preset from BandLab', el('ol', { className: 'mhs' }, el('li', {}, 'In BandLab, open the preset you want.'), el('li', {}, 'Press Share, then Copy link.'), el('li', {}, 'Paste the link here.')), i, er, b, navigator.clipboard?.readText ? btn('Paste', async () => { try { i.value = (await navigator.clipboard.readText()).trim().slice(0, 500); if (token(i.value)) go(); } catch { i.focus(); } }) : '', btn('Cancel', () => dlg.close()));
  }
  return { open, read, convert, token };
})();
window.BANDLAB = BANDLAB;
