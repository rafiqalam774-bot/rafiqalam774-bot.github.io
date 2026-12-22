import { Engine, EngineError, DEFAULT_SPACE } from './engine.js';
import { decode, peaks, encode, loudness } from './audio.js';
import { allSongs, saveSong, audioOf, removeSong, pref } from './store.js';
import { session, token, signIn, signOut, finishSignIn, useKey } from './auth.js';
import { LANGS, writeLyrics } from './lyrics.js';
import { art } from './art.js';

const $ = id => document.getElementById(id), esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const RTL = /[\u0600-\u06FF]/;
const GENRES = { Pop: 'modern pop', Qawwali: 'qawwali, harmonium, tabla, handclaps, chorus response', Ghazal: 'ghazal, harmonium, sarangi, soft tabla', Bhangra: 'bhangra, dhol, tumbi, energetic dance groove', 'Sufi rock': 'sufi rock, electric guitar, powerful live drums', 'Lo-fi': 'lo-fi hip hop, dusty drums, warm keys', 'Hip-hop': 'hip-hop, trap drums, deep 808 bass', 'R&B': 'smooth contemporary R&B', Acoustic: 'acoustic folk, fingerpicked guitar', Rock: 'rock, electric guitars, live drums', EDM: 'EDM, synth lead, big drop', Cinematic: 'cinematic orchestral, strings, epic percussion', Jazz: 'jazz, upright bass, brushed drums, piano', Folk: 'south asian folk, rubab, dholak, flute' };
const MOODS = { Romantic: 'romantic, tender', Sad: 'sad, longing, emotional', Joyful: 'joyful, bright', Energetic: 'energetic, driving', Calm: 'calm, peaceful', Dark: 'dark, moody', Hopeful: 'hopeful, uplifting', Nostalgic: 'nostalgic, warm' };
const VOICES = [['', 'Let the song decide'], ['warm male vocal', 'Male, warm'], ['deep powerful male vocal', 'Male, powerful'], ['raspy soulful male vocal', 'Male, raspy'], ['soft female vocal', 'Female, soft'], ['powerful expressive female vocal', 'Female, powerful'], ['breathy intimate female vocal', 'Female, breathy'], ['male and female duet vocals', 'Duet'], ['choir, group vocals', 'Choir']];

let engine = new Engine(pref.get('space', DEFAULT_SPACE), async () => token());
let songs = [], job = null, lastRequest = null, srcFile = null, srcSeconds = 0;

/* ---------- form ---------- */
$('lang').innerHTML = LANGS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
$('voice').innerHTML = VOICES.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
const chips = (box, name, list, max) => {
  $(box).innerHTML = Object.keys(list).map(k => `<label><input type="checkbox" name="${name}" value="${esc(k)}"><span>${esc(k)}</span></label>`).join('');
  $(box).addEventListener('change', e => { const on = [...$(box).querySelectorAll(':checked')]; if (on.length > max) on.find(x => x !== e.target).checked = false; });
};
chips('genres', 'genre', GENRES, 2); chips('moods', 'mood', MOODS, 2);
const picked = n => [...document.querySelectorAll(`[name=${n}]:checked`)].map(x => x.value);
const mode = () => document.querySelector('[name=mode]:checked').value;

function sync() {
  const m = mode(), inst = $('instrumental').checked;
  document.querySelectorAll('[data-for]').forEach(e => e.hidden = !e.dataset.for.split(' ').includes(m));
  if (inst) $('lyricsField').hidden = true;
  $('lang').disabled = $('voice').disabled = inst;
  document.querySelectorAll('[data-remix]').forEach(e => e.hidden = e.dataset.remix !== $('remixKind').value);
  $('durWrap').hidden = m === 'remix';
  $('strengthOut').value = $('strength').value + '%'; $('durOut').value = mmss(+$('duration').value);
  $('lyrics').classList.toggle('nast', RTL.test($('lyrics').value));
  const note = { pa: 'Lyrics Taan writes for you in Punjabi use Gurmukhi script.' }[$('lang').value];
  $('langNote').hidden = !note || inst; $('langNote').textContent = note || '';
  $('quotaNote').textContent = session() ? 'Uses your free daily GPU time.' : 'Free. You sign in with Hugging Face before the first song.';
}
$('form').addEventListener('input', sync); $('form').addEventListener('change', sync);

async function setSource(file, name) {
  srcFile = null; $('drop').innerHTML = '<b>Reading the file…</b>';
  try {
    if (file.size > 60e6) throw new Error('That file is larger than 60 MB. Use a shorter or compressed file.');
    const b = await decode(file).catch(() => { throw new Error('This browser cannot read that audio file. Try MP3 or WAV.'); });
    if (b.duration > 300) throw new Error('That audio is longer than 5 minutes. Trim it and try again.');
    srcFile = file; srcSeconds = b.duration; $('to').value = Math.min(20, Math.floor(b.duration)); $('to').max = $('from').max = Math.floor(b.duration);
    $('drop').innerHTML = `<b dir="auto">${esc(name || file.name)}</b><small>${mmss(b.duration)} long. Tap to choose another.</small>`;
  } catch (e) { $('drop').innerHTML = `<b>Choose an audio file</b><small class="danger">${esc(e.message)}</small>`; }
}
$('file').addEventListener('change', e => e.target.files[0] && setSource(e.target.files[0]));

function readForm() {
  const m = mode(), inst = $('instrumental').checked, f = {
    mode: m, inst, topic: $('topic').value.trim(), lyrics: $('lyrics').value.trim(), lang: $('lang').value, voice: $('voice').value, genres: picked('genre'), moods: picked('mood'),
    style: $('style').value.trim(), title: $('title').value.trim(), duration: +$('duration').value, versions: +$('versions').value,
    remix: $('remixKind').value, strength: +$('strength').value / 100, from: +$('from').value, to: +$('to').value };
  const styled = f.genres.length || f.moods.length || f.style;
  const bad = m === 'describe' && !f.topic && !(inst && styled) ? ['topic', 'Say what the song is about first.']
    : m === 'lyrics' && !inst && !f.lyrics ? ['lyrics', 'Add your lyrics, or tap "Write lyrics for me".']
    : m === 'lyrics' && !styled ? ['style', 'Pick a genre or mood, or name some instruments.']
    : m === 'remix' && !srcFile ? ['file', 'Choose the audio you want to transform.']
    : m === 'remix' && !$('rights').checked ? ['rights', 'Confirm that you have permission to remix this audio.']
    : m === 'remix' && !styled ? ['style', 'Pick the new genre, mood or instruments.']
    : m === 'remix' && f.remix === 'repaint' && !(f.to > f.from && f.from < srcSeconds) ? ['to', `Choose a start and end inside the ${mmss(srcSeconds)} of audio.`] : null;
  $('formError').hidden = !bad;
  if (bad) { $('formError').textContent = bad[1]; $(bad[0]).focus(); return null; }
  if (m === 'remix') { f.srcFile = srcFile; f.srcSeconds = srcSeconds; }
  return f;
}
const caption = f => [f.genres.map(g => GENRES[g]).join(', '), f.moods.map(g => MOODS[g]).join(', '), f.style, f.inst ? 'instrumental, no vocals' : f.voice, f.inst && f.mode === 'describe' ? f.topic : ''].filter(Boolean).join(', ');

/* ---------- making a song ---------- */
const TILES = 6;
function showJob(text, frac, hint) {
  $('job').hidden = false; $('jobStage').textContent = text; if (hint != null) $('jobHint').textContent = hint;
  if (frac != null) job.frac = Math.max(job.frac, Math.min(1, frac));
  const n = Math.floor(job.frac * TILES + 1e-6);
  [...$('cloth').children].forEach((t, i) => { const c = i < n ? 'in' : i === n ? 'now' : ''; if (t.getAttribute('class') !== c) t.setAttribute('class', c); });
}
const statusText = (base, span) => s => {
  if (s.stage === 'queue') showJob(s.position > 1 ? `Number ${s.position} in the queue` : 'Waiting for a GPU', base, s.eta ? `About ${Math.max(5, Math.round(s.eta))} seconds` : '');
  else if (s.stage === 'upload') showJob('Sending your audio', base);
  else if (s.stage === 'start') showJob(job.label, base + span * .1);
  else if (s.stage === 'progress') showJob(job.label, s.value != null ? base + span * (.1 + .85 * s.value) : null, s.desc || '');
  else if (s.stage === 'log' && s.level === 'warning') $('jobHint').textContent = s.desc;
  else if (s.stage === 'download') showJob('Bringing the song to your phone', base + span);
};
let wake;
const holdScreen = async on => { try { if (on) wake = await navigator.wakeLock?.request('screen'); else { await wake?.release(); wake = null; } } catch {} };
document.addEventListener('visibilitychange', () => { if (job && !document.hidden) holdScreen(true); });

async function make(f) {
  if (job) return;
  lastRequest = f; const ctl = new AbortController(), seed = 'new' + Date.now();
  job = { ctl, frac: 0, label: 'Composing' }; $('make').disabled = true; $('jobFail').hidden = true;
  render(); $('cloth').innerHTML = art(seed).repeat(TILES); showJob('Starting', 0, 'Keep this page open while the song is made.');
  location.hash = 'library'; scrollTo(0, 0); holdScreen(true);
  try {
    let cap = caption(f), lyrics = f.lyrics, title = f.title, extra = {};
    if (f.mode === 'describe' && !f.inst) {
      job.label = 'Writing the lyrics'; showJob('Writing the lyrics', .02);
      const w = await compose({ topic: f.topic, lang: f.lang, style: cap, seconds: f.duration, signal: ctl.signal, onStatus: statusText(0, .25) });
      lyrics = w.lyrics; title ||= w.title; if (!cap || cap === f.voice) cap = [w.caption || f.topic, f.voice].filter(Boolean).join(', ');
      if (w.bpm && w.caption) extra = { bpm: +w.bpm || 0 };
    }
    job.label = f.mode === 'remix' ? 'Remixing' : 'Composing'; showJob('Waiting for a GPU', .25);
    const base = f.mode === 'describe' && !f.inst ? .25 : 0, remix = f.mode === 'remix';
    const v = { mode: remix ? f.remix : 'custom', task: remix ? f.remix : 'text2music', caption: cap, lyrics: f.inst ? '[Instrumental]' : lyrics || (remix ? '' : '[Instrumental]'), lang: f.inst ? 'unknown' : f.lang,
      duration: remix ? -1 : f.duration, batch: f.versions, think: !remix, steps: 8, bpm: 0, ...extra };
    if (remix) { v.srcFile = f.srcFile; v.coverStrength = f.remix === 'cover' ? f.strength : 1; if (f.remix === 'repaint') { v.repaintStart = f.from; v.repaintEnd = Math.min(f.to, f.srcSeconds); } }
    const out = await engine.generate(v, { signal: ctl.signal, onStatus: statusText(base, .95 - base) });
    let first;
    for (const [i, o] of out.slice(0, f.versions).entries()) {
      const buf = await decode(o.blob);
      if (loudness(buf) < 1e-4) throw new EngineError('engine', 'The engine returned silence for this one. Try again with a different style.');
      const { srcFile: _, ...params } = f, id = crypto.randomUUID();
      const s = { id, created: Date.now() - i, title: (title || guessTitle(f)) + (out.length > 1 && f.versions > 1 ? ` (${i + 1})` : ''), duration: buf.duration, peaks: peaks(buf), lyrics: f.inst ? '' : lyrics || o.meta.lyrics || '', caption: cap, params: { ...params, lyrics }, bpm: o.meta.bpm || o.meta.cot_bpm || '', key: o.meta.keyscale || o.meta.cot_keyscale || '', from: remix ? f.srcFile.name || 'uploaded audio' : '' };
      await saveSong(s, o.blob); songs.push(s); first ||= s;
    }
    navigator.storage?.persist?.(); songs.sort((a, b) => b.created - a.created);
    showJob('Finished', 1, ''); render(); load(first, false); toast(`“${first.title}” is ready`);
  } catch (e) {
    if (e.name !== 'AbortError') fail(e);
  } finally { job = null; $('job').hidden = true; render(); $('make').disabled = false; holdScreen(false); }
}
const guessTitle = f => (f.topic || f.lyrics.replace(/\[.*?\]/g, '').trim().split('\n')[0] || (f.mode === 'remix' ? 'Remix' : [...f.moods, ...f.genres].join(' ')) || 'Untitled').split(/\s+/).slice(0, 6).join(' ').slice(0, 60);
function fail(e) {
  console.error(e); $('jobFail').hidden = false;
  $('failText').textContent = e instanceof EngineError ? e.message : e.name === 'QuotaExceededError' ? 'This device is out of storage. Delete some songs and try again.' : `Something went wrong: ${e.message}`;
  $('failSign').hidden = !!session() || !['quota', 'auth'].includes(e.kind);
}
async function compose({ topic, lang, style, seconds, signal, onStatus }) {
  if (token()) { try { return await writeLyrics({ topic, lang, style, seconds, token: token(), signal }); } catch (e) { if (e.name === 'AbortError') throw e; console.warn(e.message); } }
  return engine.writeSong({ query: `${topic}${style ? `. Style: ${style}` : ''}`, lang }, { signal, onStatus });
}
$('form').addEventListener('submit', e => { e.preventDefault(); const f = readForm(); if (!f) return; if (!session() && engine.host.endsWith('.hf.space')) { saveDraft(); return openAccount(); } make(f); });
$('cancel').onclick = () => job?.ctl.abort();
$('retry').onclick = () => make(lastRequest); $('dismiss').onclick = () => $('jobFail').hidden = true; $('failSign').onclick = () => openAccount();

$('writeBtn').onclick = () => { $('writer').hidden = !$('writer').hidden; if (!$('writer').hidden) $('idea').focus(); };
$('idea').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('writeGo').click(); } });
$('writeGo').onclick = async () => {
  const topic = $('idea').value.trim(); if (!topic) return $('idea').focus();
  if ($('lyrics').value.trim() && !confirm('Replace the lyrics you have now?')) return;
  $('writeGo').disabled = true; $('writeNote').textContent = 'Writing…';
  try {
    const f = { genres: picked('genre'), moods: picked('mood'), style: $('style').value, voice: '' };
    const w = await compose({ topic, lang: $('lang').value, style: caption(f), seconds: +$('duration').value, onStatus: s => { $('writeNote').textContent = s.stage === 'queue' ? 'Waiting for a GPU…' : 'Writing…'; } });
    $('lyrics').value = w.lyrics; sync(); if (w.title && !$('title').value) $('title').value = w.title; $('writer').hidden = true; $('writeNote').textContent = '';
  } catch (e) { $('writeNote').textContent = e.message; } finally { $('writeGo').disabled = false; }
};

/* ---------- library ---------- */
const describe = s => [LANGS.find(l => l[0] === s.params.lang && !s.params.inst)?.[1] || (s.params.inst ? 'Instrumental' : ''), ...s.params.genres].filter(Boolean).join(', ');
function render() {
  const q = $('search').value.trim().toLowerCase(), list = songs.filter(s => !q || (s.title + s.caption + s.lyrics).toLowerCase().includes(q));
  $('empty').hidden = !!songs.length || !!job; $('search').hidden = songs.length < 6;
  $('songs').innerHTML = list.map(s => `<li data-id="${s.id}" class="${current?.id === s.id ? 'on' : ''}"><button type="button" class="cov" data-act="play" aria-label="Play ${esc(s.title)}">${art(s.id)}</button><button type="button" class="info" data-act="play"><b dir="auto">${esc(s.title)}</b><small>${mmss(s.duration)}, ${esc(describe(s))}</small></button><button type="button" class="more" data-act="more" aria-label="Details and downloads for ${esc(s.title)}"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="19" cy="12" r="2.2"/></svg></button></li>`).join('');
}
$('search').oninput = render;
$('songs').onclick = e => { const b = e.target.closest('[data-act]'); if (!b) return; const s = songs.find(x => x.id === b.closest('li').dataset.id); b.dataset.act === 'more' ? openDetail(s) : current?.id === s.id ? toggle() : load(s, true); };

function openDetail(s) {
  const nast = RTL.test(s.lyrics);
  $('detailBody').innerHTML = `<div class="dhead">${art(s.id)}<div><label for="dTitle">Title</label><input id="dTitle" dir="auto" maxlength="80" value="${esc(s.title)}"></div></div>
  <div class="dl"><button type="button" class="solid" data-dl="mp3">Download MP3</button><button type="button" class="solid" data-dl="wav">Download WAV</button><button type="button" class="solid alt" id="dRemix">Remix this</button><button type="button" class="solid alt" id="dReuse">Use these settings</button></div>
  <dl class="facts"><dt>Style</dt><dd>${esc(s.caption)}</dd>${s.bpm ? `<dt>Tempo</dt><dd>${esc(s.bpm)} BPM</dd>` : ''}${s.key ? `<dt>Key</dt><dd>${esc(s.key)}</dd>` : ''}${s.from ? `<dt>Made from</dt><dd>${esc(s.from)}</dd>` : ''}<dt>Made</dt><dd>${new Date(s.created).toLocaleString()}</dd></dl>
  ${s.lyrics ? `<div class="labelrow"><b>Lyrics</b><button type="button" class="link" id="dCopy">Copy</button></div><p class="lyr ${nast ? 'nast' : ''}" dir="auto">${esc(s.lyrics)}</p>` : ''}
  <button type="button" class="link danger" id="dDel">Delete song</button>`;
  $('detail').showModal();
  $('dTitle').onchange = async e => { s.title = e.target.value.trim() || s.title; await saveSong(s); render(); if (current?.id === s.id) $('pTitle').textContent = s.title; };
  $('detailBody').querySelectorAll('[data-dl]').forEach(b => b.onclick = () => download(s, b.dataset.dl, b));
  if ($('dCopy')) $('dCopy').onclick = () => navigator.clipboard.writeText(s.lyrics).then(() => toast('Lyrics copied'));
  $('dDel').onclick = async () => { if (!confirm(`Delete “${s.title}”? This cannot be undone.`)) return; await removeSong(s.id); songs = songs.filter(x => x !== s); if (current?.id === s.id) unload(); $('detail').close(); render(); };
  $('dReuse').onclick = () => { fill(s.params); $('detail').close(); location.hash = 'create'; };
  $('dRemix').onclick = async () => { const b = await audioOf(s.id); fill({ ...s.params, mode: 'remix' }); $('rights').checked = true; $('detail').close(); location.hash = 'create'; await setSource(new File([b], 'taan-song.flac', { type: 'audio/flac' }), s.title); sync(); };
}
function fill(p) {
  document.querySelector(`[name=mode][value=${p.mode}]`).checked = true;
  for (const [k, v] of Object.entries({ topic: p.topic, lyrics: p.lyrics, style: p.style, title: p.title, lang: p.lang, voice: p.voice, duration: p.duration, versions: p.versions })) $(k).value = v ?? '';
  $('instrumental').checked = p.inst;
  document.querySelectorAll('[name=genre]').forEach(x => x.checked = p.genres.includes(x.value)); document.querySelectorAll('[name=mood]').forEach(x => x.checked = p.moods.includes(x.value)); sync();
}
async function download(s, kind, btn) {
  const label = btn.textContent; btn.disabled = true; btn.textContent = `Preparing ${kind.toUpperCase()}…`;
  try {
    const b = await encode(await audioOf(s.id), kind), a = document.createElement('a');
    a.href = URL.createObjectURL(b); a.download = `${s.title.replace(/[\\/:*?"<>|]+/g, '').trim() || 'taan-song'}.${kind}`; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000); toast(`${kind.toUpperCase()} saved, ${(b.size / 1e6).toFixed(1)} MB`);
  } catch (e) { console.error(e); toast(`Could not make the ${kind.toUpperCase()}: ${e.message}`); } finally { btn.disabled = false; btn.textContent = label; }
}

/* ---------- player ---------- */
const audio = $('audio'), cv = $('wave'); let current = null, url;
async function load(s, autoplay) {
  const b = await audioOf(s.id); if (!b) return toast('The audio for this song is missing.');
  if (url) URL.revokeObjectURL(url); current = s; audio.src = url = URL.createObjectURL(b);
  $('player').hidden = false; $('pOpen').innerHTML = art(s.id); $('pTitle').textContent = s.title; $('pDur').textContent = mmss(s.duration); render(); draw();
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: s.title, artist: 'Taan' });
  if (autoplay) audio.play().catch(() => {});
}
function unload() { audio.pause(); audio.removeAttribute('src'); current = null; $('player').hidden = true; }
const toggle = () => audio.paused ? audio.play().catch(e => toast(`Could not play: ${e.message}`)) : audio.pause();
const step = d => { const i = songs.findIndex(s => s.id === current?.id), n = songs[(i + d + songs.length) % songs.length]; if (n) load(n, true); };
$('play').onclick = toggle; $('prev').onclick = () => audio.currentTime > 3 ? audio.currentTime = 0 : step(-1); $('next').onclick = () => step(1); $('pOpen').onclick = () => openDetail(current);
$('loop').onclick = () => { audio.loop = !audio.loop; $('loop').setAttribute('aria-pressed', audio.loop); };
audio.onplay = audio.onpause = () => { $('playIcon').setAttribute('d', audio.paused ? 'M7 4.5v15L20 12z' : 'M6 5h4v14H6zM14 5h4v14h-4z'); $('play').setAttribute('aria-label', audio.paused ? 'Play' : 'Pause'); if (!audio.paused) tick(); };
audio.onended = () => { if (songs.findIndex(s => s.id === current.id) < songs.length - 1) step(1); };
audio.onerror = () => { if (audio.getAttribute('src')) toast('This browser could not play the song. Download the MP3 instead.'); };
audio.ontimeupdate = audio.onseeked = () => draw();
function tick() { draw(); if (!audio.paused) requestAnimationFrame(tick); }
function draw() {
  if (!current) return; const w = cv.clientWidth, h = cv.clientHeight, r = Math.min(3, devicePixelRatio || 1); if (!w) return;
  if (cv.width !== Math.round(w * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
  const c = cv.getContext('2d'); c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, w, h);
  const n = Math.floor(w / 5), p = current.peaks, pos = audio.currentTime / current.duration;
  for (let i = 0; i < n; i++) { const v = p[Math.floor(i / n * p.length)], bh = Math.max(3, v * (h - 4)); c.fillStyle = i / n < pos ? '#E4574F' : '#7C8BC9'; c.fillRect(i * 5, (h - bh) / 2, 3, bh); }
  $('pNow').textContent = mmss(audio.currentTime); cv.setAttribute('aria-valuemax', Math.round(current.duration)); cv.setAttribute('aria-valuenow', Math.round(audio.currentTime)); cv.setAttribute('aria-valuetext', mmss(audio.currentTime));
}
const seek = e => { const b = cv.getBoundingClientRect(); audio.currentTime = Math.max(0, Math.min(.999, (e.clientX - b.left) / b.width)) * current.duration; draw(); };
cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); seek(e); }; cv.onpointermove = e => { if (cv.hasPointerCapture(e.pointerId)) seek(e); };
cv.onkeydown = e => { const d = { ArrowRight: 5, ArrowLeft: -5 }[e.key]; if (d) { e.preventDefault(); audio.currentTime = Math.max(0, audio.currentTime + d); } };
addEventListener('resize', draw);
if ('mediaSession' in navigator) for (const [a, f] of [['play', () => audio.play()], ['pause', () => audio.pause()], ['previoustrack', () => step(-1)], ['nexttrack', () => step(1)], ['seekto', d => audio.currentTime = d.seekTime]]) try { navigator.mediaSession.setActionHandler(a, f); } catch {}

/* ---------- account ---------- */
function paintAccount() { const s = session(); $('accountBtn').textContent = s ? s.name : 'Sign in'; $('acctOut').hidden = !!s; $('acctIn').hidden = !s; $('acctName').textContent = s ? `Signed in as ${s.name}` : ''; $('space').value = pref.get('space', DEFAULT_SPACE); sync(); }
const acctErr = m => { $('acctErr').hidden = !m; $('acctErr').textContent = m || ''; };
const openAccount = m => { acctErr(typeof m === 'string' ? m : ''); paintAccount(); if (!$('account').open) $('account').showModal(); };
$('accountBtn').onclick = openAccount; $('oauth').onclick = () => { saveDraft(); signIn().catch(e => acctErr(e.message)); }; $('signout').onclick = () => { signOut(); paintAccount(); };
$('saveKey').onclick = async () => { try { await useKey($('key').value.trim()); $('key').value = ''; $('account').close(); paintAccount(); toast('Signed in'); } catch (e) { acctErr(e.message); } };
$('saveSpace').onclick = () => { const v = $('space').value.trim() || DEFAULT_SPACE; pref.set('space', v === DEFAULT_SPACE ? null : v); engine = new Engine(v, async () => token()); toast('Engine address saved'); paintAccount(); };
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));

/* ---------- shell ---------- */
let tt; function toast(m) { $('toast').textContent = m; $('toast').hidden = false; clearTimeout(tt); tt = setTimeout(() => $('toast').hidden = true, 3500); }
function route() { const t = location.hash === '#library' ? 'library' : 'create'; document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.id === t)); document.querySelectorAll('[data-tab]').forEach(a => a.dataset.tab === t ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')); draw(); }
addEventListener('hashchange', () => { route(); scrollTo(0, 0); });
const DRAFT = ['topic', 'lyrics', 'style', 'title', 'lang', 'voice', 'duration', 'versions'];
const saveDraft = () => pref.set('draft', { ...Object.fromEntries(DRAFT.map(k => [k, $(k).value])), mode: mode(), inst: $('instrumental').checked, genres: picked('genre'), moods: picked('mood') });
$('form').addEventListener('change', saveDraft);
(async () => {
  $('emptyart').innerHTML = Array.from({ length: 9 }, () => art('taan')).join('');
  const d = pref.get('draft'); if (d) try { fill(d); } catch {}
  route(); sync();
  let err; try { if (await finishSignIn()) toast('Signed in'); } catch (e) { err = e.message; }
  paintAccount(); if (err) openAccount(err);
  try { songs = await allSongs(); } catch { toast('This browser is blocking storage, so songs cannot be saved.'); }
  render(); if (songs[0]) load(songs[0], false);
})();
