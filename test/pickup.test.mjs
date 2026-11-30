import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { locate } from '../locations.mjs';

let processHandle;
let url;

before(async () => {
  processHandle = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PORT: '0', OPENAI_API_KEY: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let log = '';
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timed out')), 5000);
    processHandle.once('error', reject);
    processHandle.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited with ${code}`)); });
    processHandle.stdout.on('data', chunk => {
      log += chunk;
      const match = log.match(/localhost:(\d+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
  });
  url = `http://127.0.0.1:${port}`;
});

after(async () => {
  if (processHandle?.exitCode === null) {
    const exit = once(processHandle, 'exit');
    processHandle.kill();
    await exit;
  }
});

async function call(path, { token, data, method = data ? 'POST' : 'GET' } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (data) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${url}${path}`, { method, headers, body: data ? JSON.stringify(data) : undefined });
  return { status: response.status, data: await response.json() };
}

async function pair(venue, role = 'waiting') {
  const created = await call('/api/sessions', { data: { venue, role } });
  assert.equal(created.status, 201);
  const { code } = created.data;
  const joined = await call('/api/join', { data: { code } });
  assert.equal(joined.status, 200);
  return {
    path: `/api/sessions/${code}`, code,
    [role]: created.data.token,
    [role === 'waiting' ? 'partner' : 'waiting']: joined.data.token,
  };
}

async function act(group, role, action, values = {}) {
  const { data } = await call(group.path, { token: group[role] });
  return call(`${group.path}/action`, { token: group[role], data: { action, version: data.version, ...values } });
}

test('starts without credentials and serves Aro at the judge and share addresses', async () => {
  assert.deepEqual((await call('/api/config')).data, { serverVoice: false });
  await Promise.all(['/', '/?join=DEMOAB', '/aro', '/aro/', '/aro?join=DEMOAB'].map(async path => {
    const home = await fetch(url + path);
    assert.equal(home.status, 200, path);
    assert.match(home.headers.get('permissions-policy'), /geolocation=\(self\)/);
    const html = await home.text();
    assert.match(html, /<title>Aro\. \| Voice-Based Pickup Assistant<\/title>/);
    assert.match(html, /<img[^>]*src="\/aro-logo\.png"/);
  }));
  const logo = await fetch(`${url}/aro-logo.png`);
  assert.equal(logo.status, 200);
  assert.equal(logo.headers.get('content-type'), 'image/png');
  const bytes = Buffer.from(await logo.arrayBuffer());
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  await Promise.all(['/app.js', '/copy.js', '/venue-data.js', '/styles.css'].map(async path => {
    const response = await fetch(url + path);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).length > 100);
  }));
});

test('named landmarks work without a venue catalog and stay private until confirmation', async () => {
  const group = await pair('general');
  await act(group, 'waiting', 'start');
  const vague = await act(group, 'waiting', 'describe', { text: 'Main shop ke paas hoon' });
  assert.equal(vague.data.draft.question, 'clarifyShop');
  assert.deepEqual(vague.data.draft.options, []);
  const approved = 'Pal Kirana Store ke paas';
  assert.deepEqual((await act(group, 'waiting', 'describe', { text: approved })).data.draft.pickup, { description: approved });
  const waiting = (await call(group.path, { token: group.partner })).data;
  assert.equal(waiting.draft, null);
  assert.equal(waiting.pickup, null);
  await act(group, 'waiting', 'confirm');
  assert.deepEqual((await call(group.path, { token: group.partner })).data.pickup, { description: approved });
  await act(group, 'partner', 'wrong');
  const otherPlace = 'Outside Gandhi Pharmacy, on Lake Road';
  const reported = await act(group, 'partner', 'report', { text: otherPlace });
  assert.equal(reported.data.report.description, otherPlace);
  assert.equal((await act(group, 'waiting', 'restore')).data.pickup.description, approved);
  assert.equal((await act(group, 'partner', 'arrived')).data.status, 'complete');
});

test('an open delivery accepts free-form Hindi and addresses while vague replies stay unresolved', async () => {
  const group = await pair('delivery');
  await act(group, 'waiting', 'start');
  await act(group, 'waiting', 'describe', { text: 'On the street' });
  assert.equal((await act(group, 'waiting', 'describe', { text: 'मैं दुकान के पास हूँ' })).data.draft.stage, 'unresolved');
  await act(group, 'waiting', 'restart');
  const hindi = 'पाल किराना स्टोर के पास';
  assert.deepEqual((await act(group, 'waiting', 'describe', { text: hindi })).data.draft.pickup, { description: hindi });
  assert.deepEqual(locate('delivery', 'Outside 31, MG Road').pickup, { description: 'Outside 31, MG Road' });
});

test('vague shorthand prompts for detail without discarding a useful named landmark', () => {
  for (const phrase of ['mai idrhu', 'mai idhrhn', 'main idhar hoon', 'main yahinhu', 'मैं इधर हूँ', 'right here']) {
    assert.equal(locate('general', phrase).question, 'clarifyLandmark', phrase);
  }
  assert.equal(locate('general', 'near the shop').question, 'clarifyShop');
  assert.equal(locate('general', 'at the bus stop').question, 'clarifyStop');
  assert.equal(locate('delivery', 'at the entrance').question, 'clarifyEntrance');
  assert.deepEqual(locate('general', 'mai idrhu Pal Kirana Store ke paas').pickup,
    { description: 'mai idrhu Pal Kirana Store ke paas' });
});

test('an optional pin is shared only with confirmation and never carried to a replacement', async () => {
  const group = await pair('general');
  const pin = { latitude: 28.61, longitude: 77.2, accuracy: 25 };
  await act(group, 'waiting', 'start');
  const draft = await act(group, 'waiting', 'describe', { text: 'Pal Kirana Store ke paas', pin });
  assert.equal(draft.data.draft.pickup.pin, undefined);
  assert.equal((await act(group, 'partner', 'confirm', { pin })).status, 409);
  for (const invalid of [null, { ...pin, latitude: 91 }, { ...pin, longitude: -181 }, { ...pin, accuracy: -1 }]) {
    assert.equal((await act(group, 'waiting', 'confirm', { pin: invalid })).data.error, 'invalidPin');
  }
  assert.equal((await call(group.path, { token: group.partner })).data.pickup, null);
  assert.equal((await act(group, 'waiting', 'confirm', { pin })).status, 200);
  assert.deepEqual((await call(group.path, { token: group.partner })).data.pickup.pin, pin);
  await act(group, 'partner', 'wrong');
  assert.deepEqual((await act(group, 'waiting', 'restore')).data.pickup.pin, pin);
  await act(group, 'partner', 'wrong');
  await act(group, 'waiting', 'describe', { text: 'Outside Gandhi Pharmacy' });
  assert.deepEqual((await act(group, 'waiting', 'confirm')).data.pickup, { description: 'Outside Gandhi Pharmacy' });
});

test('metro pickup is private until confirmed, then can be marked arrived', async () => {
  const group = await pair('metro', 'partner');
  assert.equal((await call(group.path)).status, 401);
  assert.equal((await call('/api/join', { data: { code: group.code } })).status, 409);
  await act(group, 'partner', 'start');
  const draft = await act(group, 'waiting', 'describe', { text: 'Outside Metro Gate 4 next to the chai stall' });
  assert.deepEqual(draft.data.draft.pickup, { spot: 'gate4', landmark: 'chai' });
  assert.equal((await call(group.path, { token: group.partner })).data.draft, null);
  assert.equal((await call(group.path, { token: group.partner })).data.pickup, null);
  assert.equal((await act(group, 'partner', 'confirm')).status, 409);
  await act(group, 'waiting', 'confirm');
  assert.deepEqual((await call(group.path, { token: group.partner })).data.pickup, { spot: 'gate4', landmark: 'chai' });
  assert.equal((await act(group, 'partner', 'arrived')).data.status, 'complete');
});

test('Hinglish clarification preserves a landmark and a Hindi apartment description resolves', async () => {
  const metro = await pair('metro');
  await act(metro, 'waiting', 'start');
  const ambiguous = await act(metro, 'waiting', 'describe', { text: 'Main chai stall ke paas hoon' });
  assert.deepEqual(ambiguous.data.draft.options, ['gate2', 'gate4']);
  const clarified = await act(metro, 'waiting', 'describe', { text: 'चार' });
  assert.deepEqual(clarified.data.draft.pickup, { spot: 'gate4', landmark: 'chai' });
  assert.equal(clarified.data.draft.clarified, true);
  const apartment = await pair('apartment');
  await act(apartment, 'waiting', 'start');
  await act(apartment, 'waiting', 'describe', { text: 'मैं टावर बी के सर्विस गेट के बाहर, गार्ड केबिन के पास हूँ।' });
  assert.deepEqual((await act(apartment, 'waiting', 'confirm')).data.pickup, { spot: 'service', landmark: 'guard' });
});

test('a misheard gate can be edited and disputes stay active pending a new confirmation', async () => {
  const group = await pair('metro');
  await act(group, 'waiting', 'start');
  await act(group, 'waiting', 'describe', { text: 'Gate 2' });
  await act(group, 'waiting', 'restart');
  await act(group, 'waiting', 'describe', { text: 'Gate four' });
  assert.deepEqual((await act(group, 'waiting', 'confirm')).data.pickup, { spot: 'gate4', landmark: null });
  assert.equal((await act(group, 'partner', 'wrong')).data.status, 'disputed');
  assert.equal((await act(group, 'partner', 'report', { text: 'I am at Gate 2' })).data.report.spot, 'gate2');
  await act(group, 'waiting', 'describe', { text: 'Gate २' });
  const pending = (await call(group.path, { token: group.partner })).data;
  assert.equal(pending.status, 'disputed');
  assert.equal(pending.pickup.spot, 'gate4');
  assert.equal(pending.draft, null);
  assert.equal((await act(group, 'waiting', 'confirm')).data.pickup.spot, 'gate2');
  await act(group, 'partner', 'wrong');
  assert.equal((await act(group, 'partner', 'report', { text: '' })).data.report.spot, null);
  assert.equal((await act(group, 'waiting', 'restore')).data.status, 'confirmed');
});

test('unresolved details remain private and typed flow survives unconfigured voice', async () => {
  const group = await pair('metro');
  await act(group, 'waiting', 'start');
  assert.equal((await call(`${group.path}/voice`, { token: group.waiting, method: 'POST' })).data.error, 'voiceUnconfigured');
  await act(group, 'waiting', 'describe', { text: 'near the chai stall' });
  assert.equal((await act(group, 'waiting', 'describe', { text: 'somewhere near the station' })).data.draft.stage, 'unresolved');
  assert.equal((await call(group.path, { token: group.partner })).data.pickup, null);
  await act(group, 'waiting', 'restart');
  const draft = await act(group, 'waiting', 'describe', { text: 'गेट ४' });
  assert.deepEqual(draft.data.draft.pickup, { spot: 'gate4', landmark: null });
  assert.equal((await act(group, 'waiting', 'confirm')).data.status, 'confirmed');
});

test('ambiguous, impossible, or contradictory locations cannot produce an instruction', () => {
  for (const text of ['Gate 2 or Gate 4', 'Gate 14', 'Gate 4 and Gate 6', 'maybe Gate 4', 'inside Gate 4',
    'across the street from Gate 4', 'Gate 4 road ke us paar', 'गेट 4 से सड़क के उस पार']) {
    assert.equal(locate('metro', text).pickup, undefined, text);
  }
  assert.equal(locate('apartment', 'main entrance by the guard cabin').pickup, undefined);
});
