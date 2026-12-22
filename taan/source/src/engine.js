// Talks to the ACE-Step 1.5 GPU engine (a Gradio app on Hugging Face ZeroGPU).
// Public copies of the same ACE-Step 1.5 XL engine, tried in this order. The official one is last:
// on 22 Dec 2026 it was online but had failed to load its model.
export const DEFAULT_SPACE = 'Blursed/Ace-Step-v1.5, timmy2433/Ace-Step-v1.5, Kansasfan/ace-step-music-studio, Kansasfan/Ace-Step-v1.5, ACE-Music/Ace-Step-v1.5';

export const spaceHost = s => /^https?:\/\//.test(s) ? s.replace(/\/+$/, '')
  : 'https://' + s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.hf.space';

// Input order of the engine's `generation_wrapper` endpoint.
const GEN = ['model', 'mode', 'query', 'queryLang', 'caption', 'lyrics', 'bpm', 'key', 'timeSig', 'lang', 'steps',
  'guidance', 'randomSeed', 'seed', 'refAudio', 'duration', 'batch', 'srcAudio', 'codes', 'repaintStart', 'repaintEnd',
  'instruction', 'coverStrength', 'task', 'adg', 'cfgStart', 'cfgEnd', 'shift', 'infer', 'timesteps', 'format',
  'temp', 'think', 'lmCfg', 'topK', 'topP', 'negative', 'cotMetas', 'cotCaption', 'cotLang', 'isFormatted', 'debug',
  'lmBatch', 'autoScore', 'autoLrc', 'scoreScale', 'lmChunk', 'track', 'classes', 'autogen', 'curBatch', 'totalBatch',
  'queue', 'params'];
const SAMPLE = ['query', 'instrumental', 'lang', 'temp', 'topK', 'topP', 'debug'];

export class EngineError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

export function explain(raw, signedIn) {
  const m = String(raw || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (/quota|runs limit|zerogpu.*exceed|exceed.*gpu/i.test(m)) {
    const wait = m.match(/(\d+:\d{2}:\d{2})/);
    return new EngineError('quota', signedIn
      ? `Today's free GPU time is used up.${wait ? ` It frees up in ${wait[1]}.` : ' It resets 24 hours after your first song.'}`
      : 'The engine only works for signed-in people. Sign in with a free Hugging Face account and try again.');
  }
  if (/queue.*full|too many/i.test(m)) return new EngineError('busy', 'The engine queue is full. Try again in a minute.');
  if (/no gpu|gpu.*(not )?available|time limit|gpu task aborted|timeout/i.test(m)) return new EngineError('busy', 'No GPU was free in time. Try again, or choose a shorter length.');
  if (/401|403|token|unauthori/i.test(m)) return new EngineError('auth', 'Your sign-in was not accepted. Sign out, then sign in again.');
  return new EngineError('engine', m ? `The engine reported: ${m.slice(0, 220)}` : 'The engine stopped without giving a reason. Try again.');
}

// The engine reports a failed song as ordinary output: no audio, and the reason in its status box.
function failure(status) {
  const m = String(status || '').split(/Traceback/)[0].replace(/[❌✅⚠️]/gu, '').replace(/\s+/g, ' ').trim();
  if (/not (fully )?initialized/i.test(m)) return new EngineError('down', 'The music engine is online but its model is not loaded.');
  if (/out of memory|OOM/i.test(m)) return new EngineError('memory', 'This one was too big for the free GPU. Use shorter audio, or make 1 song instead of 2 versions.');
  return new EngineError('engine', m ? `The engine could not make this song. Its reason: ${m.slice(0, 260)}` : 'The engine ended without a song and gave no reason. Try again.');
}
// The engine recognises remixes by these exact sentences.
const INSTRUCTION = { text2music: 'Fill the audio semantic mask based on the given conditions:', cover: 'Generate audio semantic tokens based on the given conditions:', repaint: 'Repaint the mask area based on the given conditions:' };

function edit(target, path, action, value) {
  if (!path.length) return action === 'append' ? target + value : value;
  let cur = target;
  for (let i = 0; i < path.length - 1; i++) cur = cur[path[i]];
  const k = path[path.length - 1];
  if (action === 'replace') cur[k] = value;
  else if (action === 'append') cur[k] += value;
  else if (action === 'add') Array.isArray(cur) ? cur.splice(+k, 0, value) : cur[k] = value;
  else if (action === 'delete') Array.isArray(cur) ? cur.splice(+k, 1) : delete cur[k];
  return target;
}

const findFiles = (v, re, out = []) => {
  if (!v || typeof v !== 'object') return out;
  if (typeof v.path === 'string' && re.test(v.path)) { out.push({ path: v.path }); return out; } // copy: later updates rewrite v in place
  for (const x of Object.values(v)) findFiles(x, re, out);
  return out;
};
const val = v => v && typeof v === 'object' && v.__type__ === 'update' ? v.value : v;

export class Engine {
  constructor(space, getToken) { this.hosts = space.split(',').map(s => s.trim()).filter(Boolean).map(spaceHost); this.host = this.hosts[0]; this.getToken = getToken; this.cfg = null; this.bad = new Set(); }

  async headers(extra = {}) {
    const t = await this.getToken();
    return t ? { ...extra, 'X-HF-Authorization': `Bearer ${t}` } : extra;
  }

  async request(path, init = {}) {
    let r;
    try { r = await fetch(this.host + path, init); }
    catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new EngineError('network', navigator.onLine === false ? 'You are offline. Connect to the internet and try again.'
        : 'Could not reach the music engine. It may be restarting; try again in a minute.');
    }
    if (!r.ok) {
      const body = await r.text().catch(() => '');
      if (r.status === 503 || r.status === 502 || r.status === 404) throw new EngineError('down', 'The music engine is asleep or restarting. Try again in a couple of minutes.');
      let d = body; try { d = JSON.parse(body); d = d.detail || d.error || body; } catch {}
      throw explain(typeof d === 'string' ? d : JSON.stringify(d), !!(await this.getToken()));
    }
    return r;
  }

  // Pick the first engine that is reachable and says its model is loaded.
  async config() {
    if (this.cfg) return this.cfg;
    let last;
    for (const host of this.hosts.filter(h => !this.bad.has(h))) {
      this.host = host;
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 25000);
      try {
        const c = await (await this.request('/config', { headers: await this.headers(), signal: ctl.signal })).json();
        const says = c.components.map(x => x.props?.value).filter(v => typeof v === 'string').join('\n');
        if (/Error initializing model/i.test(says) && !/Model initialized successfully/i.test(says)) throw new EngineError('down', 'The music engine is online but its model is not loaded.');
        this.prefix = c.api_prefix ?? '/gradio_api';
        this.comps = new Map(c.components.map(x => [x.id, x]));
        return this.cfg = c;
      } catch (e) { last = e; this.bad.add(host); } finally { clearTimeout(timer); }
    }
    this.bad.clear(); this.host = this.hosts[0];
    if (navigator.onLine === false) throw new EngineError('network', 'You are offline. Connect to the internet and try again.');
    if (last instanceof EngineError && last.kind === 'auth') throw last;
    throw new EngineError('down', 'None of the free music engines is working right now. This is on their side, not yours. Try again later.');
  }

  // Run a job; if this engine turns out to be broken, move to the next one. Used-up GPU time never moves on.
  async withEngine(job) {
    for (;;) {
      await this.config();
      try { return await job(); }
      catch (e) {
        if (e.kind !== 'down') throw e;
        this.bad.add(this.host); this.cfg = null;
      }
    }
  }

  // Start from the engine's own defaults, then apply ours by position.
  async payload(api, names, values) {
    const c = await this.config();
    const dep = c.dependencies.find(d => d.api_name === api);
    if (!dep) throw new EngineError('engine', 'This engine does not offer that function. Check the engine address in Account.');
    if (dep.inputs.length !== names.length) throw new EngineError('engine', 'The engine was updated and no longer matches this app. Taan needs an update.');
    const data = dep.inputs.map((id, i) => {
      if (names[i] in values) return values[names[i]];
      const comp = this.comps.get(id);
      return comp.type === 'state' ? null : comp.props?.value ?? null;
    });
    return { fn: dep.id ?? c.dependencies.indexOf(dep), data };
  }

  async run({ fn, data }, { onStatus = () => {}, signal, onData = () => {} }) {
    const session_hash = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const signedIn = !!(await this.getToken());
    const join = await (await this.request(`${this.prefix}/queue/join`, {
      method: 'POST', signal, headers: await this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ data, fn_index: fn, session_hash, event_data: null, trigger_id: null }),
    })).json();
    const event_id = join.event_id;
    const cancel = async () => fetch(`${this.host}${this.prefix}/cancel`, {
      method: 'POST', headers: await this.headers({ 'Content-Type': 'application/json' }), body: JSON.stringify({ session_hash, fn_index: fn, event_id }),
    }).catch(() => {});
    signal?.addEventListener('abort', cancel, { once: true });
    const res = await this.request(`${this.prefix}/queue/data?session_hash=${session_hash}`, { headers: await this.headers({ Accept: 'text/event-stream' }), signal });
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '', acc = null;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let i;
        while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i).replace(/^\r?\n\r?\n/, '');
          const line = block.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5)).join('\n').trim();
          if (!line) continue;
          const m = JSON.parse(line);
          if (m.event_id && m.event_id !== event_id) continue;
          switch (m.msg) {
            case 'estimation': onStatus({ stage: 'queue', position: (m.rank ?? 0) + 1, size: m.queue_size, eta: m.rank_eta }); break;
            case 'process_starts': onStatus({ stage: 'start', eta: m.eta }); break;
            case 'progress': {
              const p = m.progress_data?.[m.progress_data.length - 1];
              if (p) onStatus({ stage: 'progress', desc: p.desc, value: p.progress ?? (p.length ? p.index / p.length : null) });
              break;
            }
            case 'log': if (m.log) onStatus({ stage: 'log', desc: m.log, level: m.level }); break;
            case 'process_generating':
              if (m.success === false) throw explain(m.output?.error, signedIn);
              if (!acc) acc = m.output.data;
              else acc = acc.map((old, k) => Array.isArray(m.output.data[k]) ? m.output.data[k].reduce((o, [a, p, v]) => edit(o, p, a, v), old) : old);
              onData(acc);
              break;
            case 'process_completed':
              if (m.success === false || m.output?.error) throw explain(m.output?.error || m.title, signedIn);
              onData(m.output.data || []);
              return m.output.data?.length ? m.output.data : acc;
            case 'queue_full': throw explain('queue full', signedIn);
            case 'unexpected_error': throw explain(m.message, signedIn);
          }
        }
      }
    } catch (e) {
      if (e.name === 'AbortError' || e instanceof EngineError) throw e;
      throw new EngineError('network', 'The connection dropped while the song was being made. Keep this page open and the screen on, then try again.');
    } finally { signal?.removeEventListener('abort', cancel); }
    throw new EngineError('network', 'The connection closed before the song was finished. Try again.');
  }

  async upload(file, signal) {
    const fd = new FormData();
    fd.append('files', file, file.name || 'audio.wav');
    const [path] = await (await this.request(`${this.prefix}/upload`, { method: 'POST', body: fd, signal, headers: await this.headers() })).json();
    return { path, orig_name: file.name || 'audio.wav', size: file.size, mime_type: file.type || null, meta: { _type: 'gradio.FileData' } };
  }

  async fetchFile(f, signal) {
    const url = `${this.host}${this.prefix}/file=${f.path}`;
    // The GPU time is already spent, so a dropped download is retried rather than losing the song.
    for (let n = 1; ; n++) {
      try { return await (await this.request(url.slice(this.host.length), { headers: await this.headers(), signal })).blob(); }
      catch (e) { if (e.name === 'AbortError' || n === 4) throw e.name === 'AbortError' ? e : new EngineError('network', 'The song was made but could not be downloaded. Check your connection and try again.'); await new Promise(r => setTimeout(r, n * 1500)); }
    }
  }

  // Returns [{blob, meta}] — real audio files produced by the model.
  generate(values, opts) { return this.withEngine(() => this.generateHere(values, opts)); }
  async generateHere(values, opts) {
    const audio = new Map(), json = new Map(), AUDIO = /\.(flac|mp3|wav|m4a|ogg)$/i; let list = [], status = '';
    const collect = d => {
      (d || []).slice(0, 8).forEach((v, i) => { const f = findFiles(v, AUDIO)[0]; if (f) audio.set(i, f); });
      const files = findFiles((d || [])[8], AUDIO); if (files.length) list = files;
      const s = val((d || [])[10]); if (typeof s === 'string' && s) status = s;
      findFiles((d || [])[8], /\.json$/i).forEach(f => json.set(f.path.split('/').pop().replace(/\.json$/i, ''), f));
    };
    if (values.srcFile) {
      opts.onStatus?.({ stage: 'upload' });
      values = { ...values, srcAudio: await this.upload(values.srcFile, opts.signal) };
    }
    const { srcFile, ...rest } = values;
    const p = await this.payload('generation_wrapper', GEN, { format: 'flac', autogen: false, codes: '', query: '', instruction: INSTRUCTION[values.task] || INSTRUCTION.text2music, ...rest });
    await this.run(p, { ...opts, onData: collect });
    if (!audio.size) list.forEach((f, i) => audio.set(i, f));
    if (!audio.size) throw failure(status);
    opts.onStatus?.({ stage: 'download' });
    const out = [];
    for (const f of [...audio.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1])) {
      const key = f.path.split('/').pop().replace(/\.\w+$/, '');
      let meta = {};
      if (json.has(key)) { try { meta = JSON.parse(await (await this.fetchFile(json.get(key), opts.signal)).text()); } catch {} }
      out.push({ blob: await this.fetchFile(f, opts.signal), meta });
    }
    return out;
  }

  // The engine's own 1.7B language model writes a style and lyrics.
  writeSong(o, opts) { return this.withEngine(() => this.writeSongHere(o, opts)); }
  async writeSongHere({ query, lang, instrumental = false }, opts) {
    const p = await this.payload('handle_create_sample_wrapper', SAMPLE, { query, instrumental, lang });
    const d = await this.run(p, opts);
    const [caption, lyrics, bpm, duration, key] = d.map(val);
    if (!lyrics && /not initialized/i.test(JSON.stringify(d.slice(-3)))) throw new EngineError('down', 'The music engine is online but its model is not loaded.');
    if (!lyrics) throw new EngineError('engine', 'The engine could not write lyrics for that. Add a little more detail and try again.');
    return { caption, lyrics, bpm, duration, key };
  }
}
