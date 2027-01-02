'use strict';
/* What each version of Cato needs from the device it runs on. */
window.CATO_STUDIO = true; window.CATO_VERSION = '1.5.1'; window.BB_LAME = 'lame.min.js';
/* Where accounts live. The key is meant to be public: the server's own rules decide who can see what. */
window.CATO_CLOUD = { url: 'https://bvimdexvnpdpztkelnbf.supabase.co', key: 'sb_publishable_pHR64zkIGX3Hx1zoyt6B2w_lm5KDlgC', files: 'https://cato-files.catoapp.workers.dev' };
{
  /* iPhones play web audio through the ringer switch unless the app says it is a music app. */
  const ses = navigator.audioSession, md = navigator.mediaDevices; if (ses) { try { ses.type = 'playback'; } catch { } if (md?.getUserMedia) { const real = md.getUserMedia.bind(md), live = new Set(), rest = () => setTimeout(() => { for (const t of live) if (t.readyState === 'ended') live.delete(t); if (!live.size) try { ses.type = 'playback'; } catch { } }, 400);
      /* Once the mic is let go, sound goes back to the loud speaker and full quality. */
      window.CATO_MIC = st => { for (const t of st.getAudioTracks()) { if (live.has(t)) continue; live.add(t); const s = t.stop.bind(t); t.stop = () => { s(); rest(); }; t.addEventListener('ended', rest); } return st; };
      md.getUserMedia = async c => { try { ses.type = 'play-and-record'; } catch { } try { return window.CATO_MIC(await real(c)); } catch (e) { rest(); throw e; } }; } }
  const cap = window.Capacitor; if (cap?.isNativePlatform?.()) {
    /* Phones have no download folder a web view can write to, so files go through the share sheet: Files, Messages, Drive and so on. */
    const b64 = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(b); });
    window.CATO_SAVE = async (name, blob) => { const { Filesystem: F, Share } = cap.Plugins, path = 'export/' + name.replace(/[/\\:*?"<>|]/g, ''), STEP = 3 * 512 * 1024; await F.rmdir({ path: 'export', directory: 'CACHE', recursive: true }).catch(() => { }); await F.writeFile({ path, directory: 'CACHE', data: await b64(blob.slice(0, STEP)), recursive: true }); for (let i = STEP; i < blob.size; i += STEP) await F.appendFile({ path, directory: 'CACHE', data: await b64(blob.slice(i, i + STEP)) }); const { uri } = await F.getUri({ path, directory: 'CACHE' }); try { await Share.share({ title: name, files: [uri], dialogTitle: 'Save or send' }); return true; } catch (e) { if (/cancel/i.test(e?.message || '')) return false; throw e; } };
  } else if (/^https?:$/.test(location.protocol)) { if (/\/app\/(index\.html)?$/.test(location.pathname)) window.CATO_GET = '../#get'; /* Ask the browser not to clear songs when space runs low. Firefox would show a question, so it is left out. */ if (!/Firefox/.test(navigator.userAgent)) addEventListener('pointerup', () => navigator.storage?.persist?.().catch(() => { }), { once: true }); if ('serviceWorker' in navigator && location.protocol === 'https:') {
    /* The page opens from the copy kept on the device, so a new version is only fetched behind it. Once it's ready, Cato switches over by itself: straight away if nothing has been touched yet,
       otherwise the next time someone moves between pages. Never in the studio, while anything plays, or in a live session. */
    const sw = navigator.serviceWorker, had = !!sw.controller, plain = () => !location.search && /^(#(home|discover|library|create|studio)?)?$/.test(location.hash), first = plain(); let used = false, ready = false, going = false, asked = Date.now();
    for (const k of ['pointerdown', 'keydown', 'drop']) addEventListener(k, () => { used = true; }, { capture: true, once: true });
    const swap = async page => { const b = window.bench; if (!ready || going || !b || b.T.on || b.T.rec || window.JAM?.on || document.querySelector('dialog[open]') || document.querySelector('#sp:not([hidden])') || !plain() || !(page ? location.hash !== '#studio' : first && !used)) return; going = true; try { await b.saveNow(); location.reload(); } catch { going = false; } };
    sw.addEventListener('controllerchange', () => { if (had) { ready = true; swap(false); } }); addEventListener('hashchange', () => setTimeout(() => swap(true), 0));
    addEventListener('load', () => sw.register('sw.js', { updateViaCache: 'none' }).then(r => addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - asked > 600000) { asked = Date.now(); r.update().catch(() => { }); } })).catch(() => { }));
  } }
}
