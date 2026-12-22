// Lyrics from a large open model through Hugging Face Inference Providers (signed-in users).
export const LANGS = [['en', 'English'], ['ur', 'Urdu'], ['pa', 'Punjabi'], ['hi', 'Hindi'], ['ar', 'Arabic'], ['fa', 'Persian'], ['bn', 'Bengali'], ['tr', 'Turkish'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['pt', 'Portuguese'], ['id', 'Indonesian'], ['ja', 'Japanese'], ['ko', 'Korean'], ['zh', 'Chinese']];
const SCRIPT = { ur: 'Write only in Urdu script (Nastaliq). Use natural, singable Pakistani Urdu.', pa: 'Write only in Gurmukhi script. Use natural, singable everyday Punjabi.', hi: 'Write only in Devanagari script.' };
const MODELS = ['google/gemma-3-27b-it', 'Qwen/Qwen3-235B-A22B-Instruct-2507', 'meta-llama/Llama-3.3-70B-Instruct', 'openai/gpt-oss-120b'];
export async function writeLyrics({ topic, lang, style, seconds, token, signal }) {
  const name = LANGS.find(l => l[0] === lang)?.[1] || 'English', lines = Math.max(8, Math.min(44, Math.round(seconds / 5)));
  const messages = [
    { role: 'system', content: `You are a professional songwriter. Write original lyrics only; never reuse existing songs. ${SCRIPT[lang] || `Write in ${name}.`} Use section tags on their own line, always in English and square brackets: [Verse 1], [Chorus], [Verse 2], [Bridge], [Outro]. Lines are short (4 to 9 words), rhyme naturally, and the chorus has a memorable hook. About ${lines} sung lines in total. Reply in exactly this form:\nTITLE: <short title in ${name}>\nLYRICS:\n<lyrics>` },
    { role: 'user', content: `Song idea: ${topic}\nMusic style: ${style || 'your choice'}` }];
  let last;
  for (const model of MODELS) {
    const r = await fetch('https://router.huggingface.co/v1/chat/completions', { method: 'POST', signal, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model, messages, max_tokens: 1600, temperature: 0.9 }) });
    if (!r.ok) { last = r.status; if (r.status === 401) break; continue; }
    const t = ((await r.json()).choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```\w*/g, '').replace(/\*\*/g, '').trim();
    const title = t.match(/TITLE:\s*(.+)/i)?.[1]?.trim(), lyrics = (t.split(/LYRICS:\s*/i)[1] || '').trim();
    if (lyrics.split('\n').length > 5) return { title, lyrics, by: model };
  }
  throw new Error(`Lyrics model unavailable (${last || 'empty reply'})`);
}
