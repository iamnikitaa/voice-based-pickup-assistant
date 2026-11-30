import { createServer } from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { interpret, locate } from './locations.mjs';
import { venues } from './public/venue-data.js';

const codeAlphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const ttl = 60 * 60 * 1000;
const sessions = new Map();
const attempts = new Map();
const key = process.env.OPENAI_API_KEY?.trim();
const model = process.env.OPENAI_TRANSCRIPTION_MODEL || 'gpt-transcribe';
const transcriptionLimit = 3 * 1024 * 1024;
const browserFiles = {
  '/aro': ['index.html', 'text/html; charset=utf-8'],
  '/aro-logo.png': ['aro-logo.png', 'image/png'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/copy.js': ['copy.js', 'text/javascript; charset=utf-8'],
  '/venue-data.js': ['venue-data.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
};

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

function fail(status, code) {
  throw new HttpError(status, code);
}

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function body(req, limit) {
  if (Number(req.headers['content-length']) > limit) fail(413, 'tooLarge');
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > limit) fail(413, 'tooLarge');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function json(req) {
  const raw = await body(req, 8000);
  try {
    const parsed = JSON.parse(raw.toString());
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail(400, 'badRequest');
    return parsed;
  } catch {
    fail(400, 'badRequest');
  }
}

function spend(id, cap, window) {
  const now = Date.now();
  const counter = attempts.get(id);
  if (!counter || counter.end <= now) {
    attempts.set(id, { count: 1, end: now + window });
    return;
  }
  if (counter.count >= cap) fail(429, 'rateLimited');
  counter.count++;
}

function sessionByCode(code) {
  const session = sessions.get(String(code ?? '').trim().toUpperCase());
  if (!session || session.expiresAt <= Date.now()) fail(404, 'sessionMissing');
  return session;
}

function roleFor(req, session) {
  const auth = req.headers.authorization;
  if (session.members.waiting && auth === `Bearer ${session.members.waiting}`) return 'waiting';
  if (session.members.partner && auth === `Bearer ${session.members.partner}`) return 'partner';
  fail(401, 'unauthorized');
}

function newMember(session, role) {
  const token = randomBytes(24).toString('base64url');
  session.members[role] = token;
  return { code: session.code, token, state: snapshot(session, role) };
}

function snapshot(session, role) {
  return {
    code: session.code, venue: session.venue, role, version: session.version,
    connected: Boolean(session.members.waiting && session.members.partner),
    status: session.status, pickup: session.pickup, report: session.report,
    draft: role === 'waiting' ? session.draft : null,
  };
}

function createSession(data) {
  if (!Object.hasOwn(venues, data.venue) || !['waiting', 'partner'].includes(data.role)) fail(400, 'badRequest');
  if (sessions.size >= 1500) fail(429, 'rateLimited');
  let code;
  do {
    code = Array.from({ length: 6 }, () => codeAlphabet[randomInt(codeAlphabet.length)]).join('');
  } while (sessions.has(code));
  const session = {
    code, venue: data.venue, members: {}, status: 'idle', draft: null,
    pickup: null, report: null, version: 0, expiresAt: Date.now() + ttl,
  };
  sessions.set(code, session);
  return newMember(session, data.role);
}

function userText(value) {
  if (typeof value !== 'string' || value.trim().length > 400) fail(400, 'badRequest');
  return value.trim();
}

function requireState(condition) {
  if (!condition) fail(409, 'stale');
}

function confirmedPin(pin) {
  if (!pin || typeof pin !== 'object') fail(400, 'invalidPin');
  const { latitude, longitude, accuracy } = pin;
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      !Number.isFinite(accuracy) || accuracy < 0) fail(400, 'invalidPin');
  return { latitude, longitude, accuracy };
}

function update(session, role, data) {
  requireState(data.version === session.version);
  const status = session.status;
  const draft = session.draft;
  switch (data.action) {
    case 'start':
      requireState(status === 'idle' || status === 'complete');
      Object.assign(session, { status: 'finding', draft: null, pickup: null, report: null });
      break;
    case 'describe': {
      requireState(role === 'waiting' && ['finding', 'disputed'].includes(status));
      requireState(draft?.stage !== 'confirm' && draft?.stage !== 'unresolved');
      const choice = data.choice ?? null;
      if (choice && (draft?.stage !== 'clarify' || !draft.options.includes(choice))) fail(400, 'badRequest');
      const text = choice ? '' : userText(data.text);
      if (!choice && !text) fail(400, 'empty');
      const result = locate(session.venue, text, draft?.memory, choice);
      const description = [draft?.description, text].filter(Boolean).join(' ').slice(0, 400);
      if (result.pickup) {
        session.draft = { stage: 'confirm', pickup: result.pickup, description, clarified: draft?.stage === 'clarify' };
      } else if (draft?.stage === 'clarify') {
        session.draft = { stage: 'unresolved', description };
      } else {
        session.draft = { stage: 'clarify', ...result, description };
      }
      break;
    }
    case 'restart':
      requireState(role === 'waiting' && ['finding', 'disputed'].includes(status));
      session.draft = null;
      break;
    case 'confirm': {
      requireState(role === 'waiting' && ['finding', 'disputed'].includes(status) && draft?.stage === 'confirm');
      const pickup = data.pin === undefined ? draft.pickup : { ...draft.pickup, pin: confirmedPin(data.pin) };
      Object.assign(session, { status: 'confirmed', pickup, draft: null, report: null });
      break;
    }
    case 'wrong':
      requireState(role === 'partner' && status === 'confirmed');
      Object.assign(session, { status: 'disputed', report: { pending: true, spot: null } });
      break;
    case 'report': {
      requireState(role === 'partner' && status === 'disputed' && session.report?.pending);
      const text = userText(data.text);
      if (venues[session.venue].openLandmarks) {
        const { pickup } = locate(session.venue, text);
        session.report = { pending: false, spot: null, description: pickup?.description ?? null };
      } else {
        const heard = interpret(session.venue, text);
        const spot = !heard.conflict && heard.ids.length === 1 ? heard.ids[0] : null;
        session.report = { pending: false, spot };
      }
      break;
    }
    case 'restore':
      requireState(role === 'waiting' && status === 'disputed' && session.pickup);
      Object.assign(session, { status: 'confirmed', draft: null, report: null });
      break;
    case 'arrived':
      requireState(role === 'partner' && status === 'confirmed');
      session.status = 'complete';
      break;
    default:
      fail(400, 'badRequest');
  }
  session.version++;
}

async function transcribe(req, session, role) {
  if (!key) fail(503, 'voiceUnconfigured');
  const recordingAllowed = role === 'waiting'
    ? ['finding', 'disputed'].includes(session.status) && !['confirm', 'unresolved'].includes(session.draft?.stage)
    : session.status === 'disputed' && session.report?.pending;
  requireState(recordingAllowed);
  spend(`voice:${session.code}`, 20, 10 * 60 * 1000);
  const contentType = String(req.headers['content-type'] ?? '').split(';')[0];
  const format = { 'audio/webm': 'webm', 'video/webm': 'webm', 'audio/mp4': 'mp4', 'video/mp4': 'mp4', 'audio/ogg': 'ogg', 'audio/wav': 'wav' }[contentType];
  if (!format) fail(415, 'voiceFailed');
  const data = await body(req, transcriptionLimit);
  if (data.length < 128) fail(422, 'voiceEmpty');
  const upload = new FormData();
  upload.append('file', new Blob([data], { type: contentType }), `pickup.${format}`);
  upload.append('model', model);
  let response;
  try {
    response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: upload,
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    fail(502, 'voiceFailed');
  }
  if (!response.ok) {
    await response.body?.cancel();
    console.error(`Transcription provider returned HTTP ${response.status}`);
    fail(502, 'voiceFailed');
  }
  const result = await response.json();
  const transcript = typeof result.text === 'string' ? result.text.trim().slice(0, 400) : '';
  if (!/[\p{L}\p{N}]/u.test(transcript)) fail(422, 'voiceEmpty');
  return { transcript };
}

async function handle(req, res) {
  const path = new URL(req.url, 'http://localhost').pathname;
  const browserPath = path === '/' || path === '/aro/' ? '/aro' : path;
  if (req.method === 'GET' && Object.hasOwn(browserFiles, browserPath)) {
    const [name, contentType] = browserFiles[browserPath];
    const file = await readFile(fileURLToPath(new URL(`./public/${name}`, import.meta.url)));
    res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
    res.end(file);
    return;
  }
  if (req.method === 'GET' && path === '/api/config') return send(res, 200, { serverVoice: Boolean(key) });
  if (req.method === 'POST' && ['/api/sessions', '/api/join'].includes(path)) {
    spend(`${path}:${req.socket.remoteAddress}`, 60, 60 * 1000);
    const data = await json(req);
    if (path === '/api/sessions') return send(res, 201, createSession(data));
    const session = sessionByCode(data.code);
    if (session.members.waiting && session.members.partner) fail(409, 'sessionFull');
    session.version++;
    return send(res, 200, newMember(session, session.members.waiting ? 'partner' : 'waiting'));
  }
  const route = path.match(/^\/api\/sessions\/([A-Z0-9]{6})(?:\/(action|voice))?$/);
  if (route) {
    const session = sessionByCode(route[1]);
    const role = roleFor(req, session);
    if (req.method === 'GET' && !route[2]) return send(res, 200, snapshot(session, role));
    if (req.method === 'POST' && route[2] === 'action') {
      const data = await json(req);
      update(session, role, data);
      return send(res, 200, snapshot(session, role));
    }
    if (req.method === 'POST' && route[2] === 'voice') return send(res, 200, await transcribe(req, session, role));
  }
  send(res, 404, { error: 'notFound' });
}

const server = createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'microphone=(self), geolocation=(self)');
  res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  handle(req, res).catch(error => {
    if (res.destroyed || res.writableEnded) return;
    if (!(error instanceof HttpError)) console.error(error);
    send(res, error.status ?? 500, { error: error.status ? error.message : 'unexpected' });
    if (!req.complete) req.resume();
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions) if (session.expiresAt <= now) sessions.delete(id);
  for (const [id, counter] of attempts) if (counter.end <= now) attempts.delete(id);
}, 60_000).unref();

const port = Number(process.env.PORT || 3000);
server.listen(port, '0.0.0.0', () => console.log(`Aro ready at http://localhost:${server.address().port}/aro`));
