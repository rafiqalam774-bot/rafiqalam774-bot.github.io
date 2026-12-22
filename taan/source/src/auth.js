// "Sign in with Hugging Face" (OAuth + PKCE, no server and no secret).
import { pref } from './store.js';
const HF = 'https://huggingface.co', b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const home = () => location.origin + location.pathname.replace(/index\.html$/, '');
const clientId = () => home() + 'oauth-client.json';
export const session = () => { const s = pref.get('auth'); if (s?.expires && s.expires < Date.now() + 60000) { pref.set('auth', null); return null; } return s; };
export const token = () => session()?.token || null;
export const signOut = () => pref.set('auth', null);
export async function signIn() {
  const verifier = b64(crypto.getRandomValues(new Uint8Array(48))), state = b64(crypto.getRandomValues(new Uint8Array(12)));
  pref.set('pkce', { verifier, state });
  const challenge = b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  location.href = `${HF}/oauth/authorize?` + new URLSearchParams({ client_id: clientId(), redirect_uri: home(), response_type: 'code', scope: 'openid profile inference-api', state, code_challenge: challenge, code_challenge_method: 'S256' });
}
async function who(t) {
  const r = await fetch(`${HF}/oauth/userinfo`, { headers: { Authorization: `Bearer ${t}` } });
  if (r.ok) { const j = await r.json(); return j.preferred_username || j.name; }
  const w = await fetch(`${HF}/api/whoami-v2`, { headers: { Authorization: `Bearer ${t}` } });
  if (!w.ok) throw new Error('Hugging Face did not accept that key.');
  return (await w.json()).name;
}
export async function finishSignIn() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return null;
  const p = pref.get('pkce'); pref.set('pkce', null);
  history.replaceState(null, '', home());
  if (q.has('error')) throw new Error(q.get('error_description') || 'Sign-in was cancelled.');
  if (!p || p.state !== q.get('state')) throw new Error('That sign-in link has expired. Try again.');
  const r = await fetch(`${HF}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId(), code: q.get('code'), redirect_uri: home(), code_verifier: p.verifier }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || 'Hugging Face did not finish the sign-in. Try again.');
  pref.set('auth', { token: j.access_token, expires: j.expires_in ? Date.now() + j.expires_in * 1000 : null, name: await who(j.access_token).catch(() => 'Signed in') });
  return session();
}
export async function useKey(t) { const name = await who(t); pref.set('auth', { token: t, name }); return session(); }
