// Accounts: sign up, verify email, sign in, sign out and reset password,
// using the shared FastAPI accounts service. This server talks to it for the
// browser (the service doesn't accept calls straight from other websites) and
// keeps the service's login in our own HttpOnly cookie, "rr_session".
//
//   POST /auth/register       { email, password }        -> { ok, message }  (a code is emailed)
//   POST /auth/verify         { email, code }            -> { ok, message }
//   POST /auth/login          { email, password }        -> { user }
//   POST /auth/logout                                    -> { ok }
//   GET  /auth/me                                        -> { user } or 401
//   POST /auth/reset          { email }                  -> { ok, message }  (a code is emailed)
//   POST /auth/reset/confirm  { email, code, password }  -> { ok, message }

const BASE = (process.env.AUTH_API_URL || 'https://fastapi-template-app-entxr.ondigitalocean.app').replace(/\/+$/, '');
const APP = process.env.AUTH_APP_NAME || 'Ref-Realizer';
const COOKIE = 'rr_session';
const WEEK = 7 * 24 * 3600;
const CHECK_MS = 60_000; // how long a "yes, signed in" answer is reused before asking the service again

const str = (v, n = 200) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const okEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

function detail(j, status) {
  const d = j && (j.detail ?? j.message ?? j.error);
  if (Array.isArray(d)) return d.map(x => x.msg || JSON.stringify(x)).join(' ');
  if (typeof d === 'string' && d) return d;
  return `Accounts service error (${status}).`;
}

// Calls the accounts service with a form body, as its API expects.
async function upstream(path, { method = 'POST', form, session } = {}) {
  const headers = { accept: 'application/json' };
  if (session?.c) headers.cookie = session.c;
  if (session?.t) headers.authorization = `Bearer ${session.t}`;
  let body;
  if (form) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(Object.entries(form).filter(([, v]) => v != null && v !== '')).toString();
  }
  const r = await fetch(BASE + path, { method, headers, body, signal: AbortSignal.timeout(15_000) });
  const j = await r.json().catch(() => ({}));
  return { r, j };
}

// The service signs people in with cookies; keep just name=value of each (minus Cloudflare's).
function cookiesFrom(r) {
  const list = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [r.headers.get('set-cookie')].filter(Boolean);
  return list.map(c => c.split(';')[0].trim()).filter(c => c && !/^__cf|^cf_/i.test(c)).join('; ');
}

function readSession(req) {
  const raw = (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(COOKIE + '='));
  if (!raw) return null;
  try { return JSON.parse(Buffer.from(raw.slice(COOKIE.length + 1), 'base64url').toString('utf8')); } catch { return null; }
}

function setSession(req, res, session) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted ? '; Secure' : '';
  const value = session ? Buffer.from(JSON.stringify(session)).toString('base64url') : '';
  res.setHeader('set-cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${session ? WEEK : 0}`);
}

const cache = new Map(); // session string -> { user, until }

function publicUser(j, email) {
  const u = j && typeof j === 'object' ? (j.user && typeof j.user === 'object' ? j.user : j) : {};
  return { email: str(u.email) || email || '', role: str(u.role || u.user_type, 40) || undefined };
}

// Returns the signed-in user, or null.
export async function currentUser(req) {
  const session = readSession(req);
  if (!session || (!session.c && !session.t)) return null;
  const key = JSON.stringify(session);
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.user;
  const { r, j } = await upstream('/me', { method: 'GET', session });
  if (!r.ok) { cache.delete(key); return null; }
  const user = publicUser(j, session.e);
  cache.set(key, { user, until: Date.now() + CHECK_MS });
  if (cache.size > 5000) cache.delete(cache.keys().next().value);
  return user;
}

export async function handleAuth(req, res, action) {
  const b = req.body || {};
  const email = str(b.email).toLowerCase();
  const need = (cond, msg) => { if (!cond) { res.status(400).json({ error: msg }); return false; } return true; };

  if (action === 'me' && req.method === 'GET') {
    const user = await currentUser(req);
    return user ? res.status(200).json({ user }) : res.status(401).json({ error: 'Not signed in.', signin: true });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });

  if (action === 'logout') {
    const session = readSession(req);
    if (session) { cache.delete(JSON.stringify(session)); await upstream('/logout', { session }).catch(() => {}); }
    setSession(req, res, null);
    return res.status(200).json({ ok: true });
  }

  if (action === 'register') {
    if (!need(okEmail(email), 'Enter a valid email.') || !need(str(b.password).length >= 8, 'Use a password with at least 8 characters.')) return;
    const { r, j } = await upstream('/register', { form: { email, password: String(b.password), app_name: APP } });
    if (!r.ok) return res.status(r.status === 409 ? 409 : 400).json({ error: detail(j, r.status) });
    return res.status(200).json({ ok: true, message: str(j.message, 300) || 'Check your email for a verification code.' });
  }

  if (action === 'verify') {
    if (!need(okEmail(email), 'Enter a valid email.') || !need(str(b.code, 20), 'Enter the code from the email.')) return;
    const { r, j } = await upstream('/verify_email', { form: { email, code: str(b.code, 20), app_name: APP } });
    if (!r.ok) return res.status(400).json({ error: detail(j, r.status) });
    return res.status(200).json({ ok: true, message: str(j.message, 300) || 'Email verified. You can sign in now.' });
  }

  if (action === 'login') {
    if (!need(okEmail(email), 'Enter a valid email.') || !need(str(b.password), 'Enter your password.')) return;
    const { r, j } = await upstream('/login', { form: { email, password: String(b.password), app_name: APP } });
    if (!r.ok) return res.status(401).json({ error: detail(j, r.status) });
    const session = { c: cookiesFrom(r), t: str(j.access_token || j.token, 4000) || undefined, e: email };
    if (!session.c && !session.t) return res.status(502).json({ error: 'The accounts service did not start a session.' });
    const user = publicUser(j, email);
    cache.set(JSON.stringify(session), { user, until: Date.now() + CHECK_MS });
    setSession(req, res, session);
    return res.status(200).json({ user });
  }

  if (action === 'reset') {
    if (!need(okEmail(email), 'Enter a valid email.')) return;
    const { r, j } = await upstream('/reset_password', { form: { email } });
    if (!r.ok) return res.status(400).json({ error: detail(j, r.status) });
    return res.status(200).json({ ok: true, message: str(j.message, 300) || 'If that email has an account, a reset code is on its way.' });
  }

  if (action === 'reset/confirm') {
    if (!need(okEmail(email), 'Enter a valid email.') || !need(str(b.code, 20), 'Enter the code from the email.') || !need(str(b.password).length >= 8, 'Use a password with at least 8 characters.')) return;
    const { r, j } = await upstream('/confirm_reset_password', { form: { email, code: str(b.code, 20), new_password: String(b.password) } });
    if (!r.ok) return res.status(400).json({ error: detail(j, r.status) });
    return res.status(200).json({ ok: true, message: str(j.message, 300) || 'Password changed. Sign in with your new password.' });
  }

  return res.status(404).json({ error: 'Not found.' });
}
