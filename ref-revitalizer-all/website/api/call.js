// POST /api/call
//   { mode: "scan",  duration, frames: [{ t, data }] }      -> { frame, what }   (finds the moment of the call in a long clip)
//   { mode: "judge", a, b, scanWhat, frames: [{ t, data }] } -> { call, frame, type, why, rule, confidence }
// frames are base64 JPEG stills taken in the browser. Prompts live here so the API key can only be used for this.
import { allRows, storeReady } from '../lib/store.js';

const NAME = { foul: 'Defensive foul', offensive_foul: 'Offensive foul', travel: 'Travel', no_foul: "Shouldn't be a foul", good_no_call: 'Good no-call' };
const CTX = { intramural: 'This is a school intramural lunch-league game, probably filmed on a phone from the sideline. Judge it by standard high school (NFHS) basketball rules.' };
const MODEL = process.env.OPENROUTER_MODEL || 'anthropic/claude-sonnet-5.5';
const mmss = t => { t = Math.max(0, Number(t) || 0); const m = Math.floor(t / 60), x = t - m * 60; return `${m}:${x < 10 ? '0' : ''}${x.toFixed(1)}`; };

function lessons(rows) {
  const L = rows.filter(r => r.correct).sort((a, b) => b.at - a.at).slice(0, 40);
  if (!L.length) return '';
  const judged = r => NAME[r.ai];
  const wrong = L.filter(r => judged(r) && r.ai !== r.correct);
  const rest = L.filter(r => !(judged(r) && r.ai !== r.correct));
  const line = r =>
    `- Coach's call: ${NAME[r.correct]}. ` +
    (!judged(r) ? '(Coach example.) ' : r.ai === r.correct ? 'You got this one right. ' : `You said "${NAME[r.ai]}" and were WRONG. `) +
    (r.why ? `Play as you described it: ${r.why} ` : '') +
    (r.note ? `Coach's reason: ${r.note}` : '');
  return `LESSONS FROM THIS COACH'S PAST GRADING (learn from these; match the coach's standards, especially where you were wrong):\n${[...wrong.slice(0, 20), ...rest.slice(0, 15)].map(line).join('\n')}\n\n`;
}

const scanPrompt = (n, duration) => `You are a high school basketball referee reviewing game film. The images above are ${n} frames sampled across a ${mmss(duration)} clip, in time order, each labeled with its frame number and timestamp.

Find the single moment in this clip where the main officiating decision happens: the key contact between players (a possible foul, block/charge, shooting contact, swipe, push, illegal screen) or a possible travel (the ball handler's feet and pivot), or, if there was no foul or violation, the moment of closest/most important contact on the main play. If there are several plays, pick the one most worth reviewing. You MUST pick one frame; never say you can't tell.

Reply with ONLY JSON: {"frame": number, "what": "one short sentence describing what happens at that moment"}`;

const judgePrompt = (n, a, b, scanWhat, rows, ctx) => `${CTX[ctx] ? CTX[ctx] + '\n\n' : ''}You are a veteran high school basketball referee evaluator using NFHS rules (United States). The images above are ${n} still frames from one play (${mmss(a)} to ${mmss(b)} of the clip), in time order, each labeled with its frame number and clip time.${scanWhat ? `\nA first look at the full clip described this moment as: "${String(scanWhat).slice(0, 200)}"` : ''}

Decide the correct call on the main contact or action in the play. Choose exactly one of these five:
- "foul": a DEFENSIVE foul, illegal contact by a defender that should be whistled (say which kind: blocking, shooting, reach-in, holding, push, hand-check, intentional).
- "offensive_foul": illegal contact by the OFFENSIVE player (player-control/charge, push-off, illegal screen, offensive hold); say which kind.
- "travel": a traveling violation (pivot foot moves illegally, extra steps, shuffling feet, illegal jump stop, falling with the ball, etc.).
- "no_foul": a clean play with no meaningful contact and no violation.
- "good_no_call": contact happened but it was incidental or created no advantage/disadvantage, so letting play go is correct.

${lessons(rows)}Apply NFHS principles: legal guarding position, verticality, airborne shooter, advantage/disadvantage. NFHS has no restricted-area arc. Describe only what is visible; never invent jersey numbers. You MUST always choose one of the five calls. Never say you cannot tell. Even if the angle is bad, frames are blurry, or the key moment is partly hidden, give your best estimate from what is visible and reflect any doubt only in "confidence".

Reply with ONLY JSON: {"call":"foul"|"offensive_foul"|"travel"|"no_foul"|"good_no_call","frame":number of the frame showing the decisive moment,"type":"short foul or violation type, or empty","why":"2-3 plain sentences explaining the call, citing frame numbers","rule":"NFHS rule reference","confidence":"low"|"medium"|"high"}`;

// OpenRouter uses the OpenAI-style chat format. Any model there that accepts images will work.
async function askAI(frames, prompt) {
  const content = [];
  frames.forEach((f, i) => {
    content.push({ type: 'text', text: `Frame #${i + 1} (${mmss(f.t)})` });
    content.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${String(f.data)}` } });
  });
  content.push({ type: 'text', text: prompt });
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'content-type': 'application/json', 'x-title': 'Ref Revitalizer' },
    body: JSON.stringify({ model: MODEL, max_tokens: 800, messages: [{ role: 'user', content }] }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error('AI error: ' + (j?.error?.message || r.status));
  const msg = j.choices?.[0]?.message?.content;
  const text = Array.isArray(msg) ? msg.map(b => b.text || '').join('') : String(msg || '');
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("The AI didn't give a clear answer. Try again.");
  return JSON.parse(m[0]);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  if (!process.env.OPENROUTER_API_KEY) return res.status(500).json({ error: 'The site owner has not added an AI key yet (see README, step 3).' });

  const b = req.body || {};
  const mode = b.mode === 'scan' ? 'scan' : 'judge';
  const frames = Array.isArray(b.frames) ? b.frames.slice(0, mode === 'scan' ? 40 : 16) : [];
  if (frames.length < 2) return res.status(400).json({ error: 'Not enough frames from the clip.' });

  try {
    if (mode === 'scan') {
      const out = await askAI(frames, scanPrompt(frames.length, b.duration));
      out.frame = Math.min(frames.length, Math.max(1, Math.round(Number(out.frame) || 1)));
      return res.status(200).json(out);
    }
    let rows = [];
    if (storeReady()) { try { rows = await allRows(); } catch { /* judge anyway without lessons */ } }
    const out = await askAI(frames, judgePrompt(frames.length, b.a, b.b, b.scanWhat, rows, b.ctx));
    if (!NAME[out.call]) { out.call = 'good_no_call'; out.confidence = 'low'; }
    return res.status(200).json(out);
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
}
