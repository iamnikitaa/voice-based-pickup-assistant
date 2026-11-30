import { translations } from './copy.js';
import { pickupDetails, venues } from './venue-data.js';

const root = document.querySelector('#app');
const homePath = '/aro';
const query = new URLSearchParams(location.search);
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const storageKey = 'pickup-member';
let language = sessionStorage.getItem('pickup-language') === 'hi' ? 'hi' : 'en';
let member = null;
try { member = JSON.parse(sessionStorage.getItem(storageKey)); } catch { sessionStorage.removeItem(storageKey); }
if (query.has('join')) member = null;
let state = null;
let tab = query.has('join') ? 'join' : 'create';
let venue = 'general';
let role = 'waiting';
let joinCode = (query.get('join') || '').slice(0, 6).toUpperCase();
let serverVoice = false;
let error = '';
let voiceError = '';
let pending = false;
let polling = false;
let copied = false;
let shareState = '';
let pinRequest = 0;
let pin = null;
let pinStatus = '';
let composing = false;
let text = '';
let source = 'typed';
let correcting = false;
let voicePhase = '';
let inputLanguage = 'hi-IN';
let finishRecording = null;
let captureId = 0;

const words = () => translations[language];
const t = key => words()[key] ?? words().unexpected;

function el(tag, properties = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(properties)) {
    if (key === 'class') element.className = value;
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (value === true) element.setAttribute(key, '');
    else if (value !== false && value != null) element.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) if (child != null && child !== false) element.append(child);
  return element;
}

function button(label, action, style = 'secondary', more = {}) {
  return el('button', { type: 'button', class: `button ${style}`, onclick: action, ...more }, label);
}

function classText(tag, name, content) { return el(tag, { class: name }, content); }
function row(...children) { return el('div', { class: 'actions' }, children); }
function icon(name) { return el('span', { class: `icon ${name}`, 'aria-hidden': 'true' }); }
function isDelivery(currentVenue) { return currentVenue === 'delivery' || currentVenue === 'apartment'; }
function roleName(side, currentVenue) { return t(`${side}${isDelivery(currentVenue) ? 'Apartment' : 'Metro'}`); }

function localPickup(pickup) { return pickupDetails(state.venue, pickup, language); }
function spotLabel(spot) { return venues[state.venue].spots[spot].short[language]; }

function instruction(pickup) {
  const details = localPickup(pickup);
  if (venues[state.venue].openLandmarks) return details;
  if (language === 'hi') return `${details} मिलें।`;
  return `${state.venue === 'metro' ? 'Pick up' : 'Meet'} ${details}.`;
}

function capitalize(value) { return value.charAt(0).toUpperCase() + value.slice(1); }

function speech(message) {
  const engine = window.speechSynthesis;
  const locale = language === 'hi' ? 'hi-IN' : 'en-IN';
  const voices = engine?.getVoices() ?? [];
  const voice = voices.find(item => item.lang.replace('_', '-').toLowerCase() === locale.toLowerCase())
    ?? voices.find(item => item.lang.toLowerCase().startsWith(language));
  if (!engine || (!voice && (language === 'hi' || voices.length))) {
    error = 'playbackUnavailable';
    render();
    return;
  }
  const reply = new SpeechSynthesisUtterance(message);
  reply.lang = locale;
  if (voice) reply.voice = voice;
  reply.rate = 0.94;
  reply.onerror = event => {
    if (['canceled', 'interrupted'].includes(event.error)) return;
    error = 'playbackUnavailable';
    render();
  };
  engine.cancel();
  engine.speak(reply);
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers);
  const isBlob = options.body instanceof Blob;
  if (options.body && !isBlob) headers.set('Content-Type', 'application/json');
  if (member?.token && path.startsWith(`/api/sessions/${member.code}`)) headers.set('Authorization', `Bearer ${member.token}`);
  const response = await fetch(path, { ...options, headers, body: options.body && !isBlob ? JSON.stringify(options.body) : options.body });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'unexpected');
  return data;
}

function resetComposer() {
  clearPin();
  captureId++;
  finishRecording?.();
  finishRecording = null;
  voicePhase = '';
  voiceError = '';
  composing = false;
  text = '';
  source = 'typed';
  correcting = false;
}

function keepState(next) {
  if (state && next.version < state.version) return;
  if (next.status !== state?.status || next.draft?.stage !== state?.draft?.stage) resetComposer();
  state = next;
}

function forgetSession() {
  member = null;
  state = null;
  shareState = '';
  sessionStorage.removeItem(storageKey);
  window.speechSynthesis?.cancel();
  resetComposer();
  history.replaceState(null, '', homePath);
}

function requestError(cause) {
  error = Object.hasOwn(words(), cause.message) ? cause.message : (cause instanceof TypeError ? 'network' : 'unexpected');
}

async function sync() {
  if (!member || pending || polling) return;
  polling = true;
  const current = member;
  try {
    const next = await api(`/api/sessions/${current.code}`);
    if (member !== current || pending) return;
    const changed = next.version !== state?.version || error === 'network';
    if (error === 'network') error = '';
    if (changed) { keepState(next); render(); }
  } catch (cause) {
    if (member !== current) return;
    const old = error;
    requestError(cause);
    if (['sessionMissing', 'unauthorized'].includes(error)) forgetSession();
    if (old !== error) render();
  } finally { polling = false; }
}

async function connect(event) {
  event.preventDefault();
  if (pending) return;
  if (tab === 'join' && !/^[A-Z0-9]{6}$/.test(joinCode)) { error = 'invalidCode'; render(); return; }
  error = '';
  pending = true;
  render();
  try {
    const result = await api(tab === 'create' ? '/api/sessions' : '/api/join', {
      method: 'POST', body: tab === 'create' ? { venue, role } : { code: joinCode },
    });
    member = { code: result.code, token: result.token };
    sessionStorage.setItem(storageKey, JSON.stringify(member));
    history.replaceState(null, '', homePath);
    keepState(result.state);
  } catch (cause) { requestError(cause); }
  finally { pending = false; render(); }
}

async function action(name, values = {}) {
  if (pending || !member || !state) return false;
  pending = true;
  error = '';
  render();
  try {
    const result = await api(`/api/sessions/${member.code}/action`, {
      method: 'POST', body: { version: state.version, action: name, ...values },
    });
    keepState(result);
    return true;
  } catch (cause) { requestError(cause); return false; }
  finally {
    pending = false;
    render();
    if (error === 'stale') void sync();
  }
}

function useServerRecorder() { return Boolean(serverVoice && navigator.mediaDevices?.getUserMedia && window.MediaRecorder); }
function voiceAvailable() { return isSecureContext && Boolean(useServerRecorder() || SpeechRecognition); }

function voiceNotice() {
  if (!isSecureContext) return 'voiceSecure';
  if (!serverVoice) return SpeechRecognition ? 'keyMissing' : 'voiceUnconfigured';
  if (!useServerRecorder()) return SpeechRecognition ? 'voiceBrowser' : 'voiceFailed';
  return null;
}

function endVoice(id, response, failure) {
  if (id !== captureId) return;
  finishRecording = null;
  voicePhase = '';
  if (response?.trim()) {
    text = response.trim().slice(0, 400);
    source = 'voice';
    composing = true;
  } else {
    voiceError = failure || 'voiceEmpty';
  }
  render();
  if (response) root.querySelector('textarea')?.focus();
}

function recognizeInBrowser(id) {
  const recognition = new SpeechRecognition();
  recognition.lang = inputLanguage;
  recognition.continuous = true;
  recognition.interimResults = false;
  let transcript = '';
  let failed = '';
  let timer;
  recognition.onresult = event => {
    for (let index = event.resultIndex; index < event.results.length; index++) {
      if (event.results[index].isFinal) transcript += ` ${event.results[index][0].transcript}`;
    }
  };
  recognition.onstart = () => {
    if (id !== captureId) { recognition.abort(); return; }
    voicePhase = 'listening';
    render();
  };
  recognition.onerror = event => {
    failed = event.error === 'not-allowed' ? 'voiceDenied' : event.error === 'no-speech' ? 'voiceEmpty' : 'voiceFailed';
  };
  recognition.onend = () => { clearTimeout(timer); endVoice(id, transcript, failed); };
  finishRecording = () => { try { recognition.stop(); } catch { /* already ended */ } };
  recognition.start();
  timer = setTimeout(finishRecording, 10000);
}

async function recordOnServer(id) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const release = () => stream.getTracks().forEach(track => track.stop());
  if (id !== captureId) { release(); return; }
  const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'].find(type => MediaRecorder.isTypeSupported(type));
  try {
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
    const chunks = [];
    let timer;
    const stop = () => {
      clearTimeout(timer);
      if (recorder.state !== 'inactive') recorder.stop();
      release();
    };
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    recorder.onerror = () => { clearTimeout(timer); release(); endVoice(id, '', 'voiceFailed'); };
    recorder.onstop = async () => {
      clearTimeout(timer);
      release();
      if (id !== captureId || !member || !finishRecording) return;
      if (!chunks.length) { endVoice(id, '', 'voiceEmpty'); return; }
      voicePhase = 'sending';
      render();
      try {
        const blob = new Blob(chunks, { type: recorder.mimeType || chunks[0].type });
        const result = await api(`/api/sessions/${member.code}/voice`, { method: 'POST', body: blob });
        endVoice(id, result.transcript);
      } catch (cause) { endVoice(id, '', cause.message === 'voiceEmpty' ? 'voiceEmpty' : 'voiceFailed'); }
    };
    recorder.start();
    finishRecording = stop;
    timer = setTimeout(stop, 10000);
    voicePhase = 'listening';
    render();
  } catch (cause) { release(); throw cause; }
}

async function startVoice() {
  if (!voiceAvailable() || voicePhase) return;
  const id = ++captureId;
  voiceError = '';
  voicePhase = 'requestMic';
  render();
  try {
    if (useServerRecorder()) await recordOnServer(id);
    else recognizeInBrowser(id);
  } catch (cause) { endVoice(id, '', cause.name === 'NotAllowedError' ? 'voiceDenied' : 'voiceFailed'); }
}

function typeInput(initial = '') {
  text = initial;
  source = 'typed';
  composing = true;
  voiceError = '';
  render();
  root.querySelector('textarea')?.focus();
}

async function restartLocation(initial) {
  if (!await action('restart')) return;
  correcting = true;
  if (initial !== undefined) typeInput(initial);
  else render();
}

function issue(key) {
  return key ? el('div', { class: 'notice warning', role: 'alert' }, t(key)) : null;
}

function venueMap(currentVenue) {
  if (venues[currentVenue].openLandmarks) {
    return el('aside', { class: 'landmark-panel' },
      classText('h2', 'venue-name', t('examples')),
      classText('p', 'landmark-hint', t('examplesHint')),
      el('ul', { class: 'landmark-list' }, t('landmarkExamples').map(example => el('li', {}, `“${example}”`))),
    );
  }
  const metro = currentVenue === 'metro';
  const [first, second] = Object.values(venues[currentVenue].spots).map(spot => spot.short[language]);
  return el('aside', { class: 'venue-panel' },
    classText('span', 'eyebrow', t('demoVenue')),
    classText('h2', 'venue-name', t(metro ? 'metroName' : 'apartmentName')),
    el('div', { class: `map ${metro ? 'metro' : 'apartment'}`, 'aria-label': `${first}, ${second}`, role: 'img' },
      el('div', { class: 'map-outline outer' }), el('div', { class: 'map-outline inner' }),
      el('div', { class: 'map-road' }), el('div', { class: 'map-path' }),
      el('div', { class: 'map-building' }, icon(metro ? 'train' : 'building'), classText('span', 'map-title', t(metro ? 'mapMidMetro' : 'mapMidApartment'))),
      el('div', { class: 'map-spot map-a' }, el('i'), classText('span', 'map-tag', first)),
      el('div', { class: 'map-spot map-b' }, el('i'), classText('span', 'map-tag', second)),
    ),
  );
}

function landing() {
  const entry = el('form', { class: 'entry-form', onsubmit: connect }, issue(error));
  const submit = label => el('button', { type: 'submit', class: 'button primary full', disabled: pending }, label);
  if (tab === 'create') {
    entry.append(
      el('fieldset', {}, el('legend', {}, t('choiceTitle')),
        el('div', { class: 'venue-options' }, ['general', 'delivery'].map(option =>
          el('button', { type: 'button', class: `select-card ${venue === option ? 'selected' : ''}`,
            'aria-pressed': String(venue === option), onclick: () => { venue = option; render(); } },
          el('span', { class: 'select-icon' }, icon(option === 'general' ? 'train' : 'building')),
          classText('span', 'select-title', t(option)), classText('span', 'select-detail', t(`${option}Detail`)),
          el('span', { class: 'selection', 'aria-hidden': 'true' })),
        )),
      ),
      el('fieldset', {}, el('legend', {}, t('choiceRole')),
        el('div', { class: 'role-options' }, ['waiting', 'partner'].map(option => button(roleName(option, venue),
          () => { role = option; render(); }, `role-button ${role === option ? 'selected' : ''}`, { 'aria-pressed': String(role === option) })))),
      submit(t('create')),
    );
  } else {
    const input = el('input', { id: 'join-code', type: 'text', maxlength: 6, autocomplete: 'off', autocapitalize: 'characters',
      spellcheck: 'false', placeholder: 'ABC234', 'aria-describedby': 'code-help',
      oninput: event => { joinCode = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); event.target.value = joinCode; } });
    input.value = joinCode;
    entry.append(el('label', { for: 'join-code' }, t('codeLabel')), input,
      el('p', { class: 'muted', id: 'code-help' }, t('codeHelp')), submit(t('join')));
  }
  return el('div', { class: 'layout' },
    el('section', { class: 'main-column' },
      el('div', { class: 'hero' }, el('h1', {}, t('hero')), classText('p', 'intro', t('intro'))),
      el('div', { class: 'panel entry-panel' },
        el('div', { class: 'tabs', role: 'group', 'aria-label': t('session') }, ['create', 'join'].map(option =>
          button(t(`${option}Tab`), () => { tab = option; error = ''; render(); if (option === 'join') root.querySelector('#join-code')?.focus(); },
            `tab ${tab === option ? 'active' : ''}`, { 'aria-pressed': String(tab === option) }))), entry)),
    venueMap(venue),
  );
}

function playback(textToRead, label = 'listen') {
  return button([icon('play'), t(label)], () => speech(textToRead), 'secondary');
}

function formatStatus() {
  if (voicePhase) return t(voicePhase);
  if (state.status === 'idle') return t(state.connected ? 'connected' : 'connecting');
  if (state.role === 'waiting' && state.draft?.stage === 'confirm') return t('confirmTitle');
  return t(state.status);
}

function composer(report = false) {
  const submit = async event => {
    event.preventDefault();
    if (!text.trim()) { error = 'empty'; render(); return; }
    await action(report ? 'report' : 'describe', { text });
  };
  const notice = voiceNotice();
  const controls = [];
  if (voicePhase) {
    controls.push(el('div', { class: 'voice-control' },
      button([icon(voicePhase === 'listening' ? 'stop' : 'mic'), t(voicePhase === 'listening' ? 'stop' : voicePhase)],
        () => finishRecording?.(), 'voice-button recording', { disabled: voicePhase !== 'listening' }),
      voicePhase === 'listening' ? classText('span', 'muted', t('listening')) : null,
    ));
  } else if (!composing) {
    if (voiceAvailable()) controls.push(el('div', { class: 'voice-control' },
      button([icon('mic'), t(voiceError ? 'retry' : 'tap')], startVoice, 'voice-button'),
      classText('span', 'muted', t('hint')),
    ));
    if (voiceAvailable() && !useServerRecorder()) {
      const select = el('select', { id: 'speech-language', onchange: event => { inputLanguage = event.target.value; } },
        el('option', { value: 'hi-IN' }, 'हिन्दी / Hinglish'), el('option', { value: 'en-IN' }, 'Indian English'));
      select.value = inputLanguage;
      controls.push(el('div', { class: 'speech-choice' }, el('label', { for: 'speech-language' }, t('voiceInputLanguage')), select));
    }
    controls.push(button(t('typed'), () => typeInput(), voiceAvailable() ? 'secondary' : 'primary'));
  } else {
    const textarea = el('textarea', { id: 'pickup-text', maxlength: 400, rows: 3, required: true,
      placeholder: t(venues[state.venue].openLandmarks ? 'placeholderLandmark' : state.venue === 'metro' ? 'placeholderMetro' : 'placeholderApartment'),
      oninput: event => { text = event.target.value; },
    });
    textarea.value = text;
    controls.push(el('form', { class: 'composer-form', onsubmit: submit },
      el('label', { for: 'pickup-text' }, t(source === 'voice' ? 'transcript' : 'describe')),
      textarea,
      row(el('button', { type: 'submit', class: 'button primary', disabled: pending }, t('use')),
        voiceAvailable() ? button(t('recordAgain'), startVoice) : null),
    ));
  }
  return el('div', { class: 'composer' }, issue(voiceError), controls,
    notice && !voiceError ? classText('p', 'muted voice-note', t(notice)) : null);
}

function promptBlock(message, style = 'prompt') {
  return el('div', { class: style }, classText('p', 'prompt-text', message), playback(message));
}

function clearPin() {
  pinRequest++;
  pin = null;
  pinStatus = '';
}

function capturePin() {
  if (!isSecureContext || !navigator.geolocation) {
    pinStatus = 'pinUnavailable';
    render();
    return;
  }
  const request = ++pinRequest;
  pinStatus = 'locating';
  render();
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    if (request !== pinRequest) return;
    const { latitude, longitude, accuracy } = coords;
    pin = { latitude, longitude, accuracy };
    pinStatus = '';
    render();
  }, failure => {
    if (request !== pinRequest) return;
    pinStatus = { 1: 'pinDenied', 3: 'pinTimeout' }[failure.code] ?? 'pinFailed';
    render();
  }, { maximumAge: 0, timeout: 8000 });
}

function accuracyLabel(locationPin) {
  return t('accuracy').replace('{metres}', new Intl.NumberFormat(language).format(Math.ceil(locationPin.accuracy)));
}

function pinPreview() {
  return el('div', { class: 'pin-preview' },
    pin ? [classText('p', 'muted', accuracyLabel(pin)), classText('p', 'muted', t('pinPrivate')),
      button(t('removePin'), () => { clearPin(); render(); }, 'quiet')] :
      [pinStatus && pinStatus !== 'locating' ? issue(pinStatus) : null,
        button(t(pinStatus === 'locating' ? 'locating' : 'addPin'), capturePin, 'secondary', { disabled: pending || pinStatus === 'locating' })]);
}

function sharedPin(locationPin) {
  if (!locationPin) return null;
  const map = new URL('https://www.google.com/maps/search/');
  map.searchParams.set('api', '1');
  map.searchParams.set('query', `${locationPin.latitude},${locationPin.longitude}`);
  return el('div', { class: 'pin-preview' },
    el('a', { class: 'button secondary', href: map.href, target: '_blank', rel: 'noopener noreferrer' }, t('openPin')),
    classText('p', 'muted', accuracyLabel(locationPin)));
}

function waitingStep() {
  const draft = state.draft;
  if (draft?.stage === 'confirm') {
    const details = localPickup(draft.pickup);
    const message = `${capitalize(details)}${/[.!?।]$/.test(details) ? '' : language === 'hi' ? '।' : '.'} ${t('askConfirm')}`;
    const editText = draft.clarified ? details : draft.description;
    return [el('h2', {}, t('confirmTitle')), promptBlock(message, 'instruction-card'), pinPreview(),
      row(button(t('confirm'), () => action('confirm', pin ? { pin } : {}), 'primary', { disabled: pending }),
        button(t('edit'), () => restartLocation(editText)),
        button(t('retry'), () => restartLocation(), 'quiet'))];
  }
  if (draft?.stage === 'unresolved') {
    return [el('h2', {}, t('clarify')), promptBlock(t('unresolved')),
      row(button(t('retry'), () => restartLocation(), 'primary'),
        button(t('typed'), () => restartLocation(draft.description)))];
  }
  if (draft?.stage === 'clarify') {
    const question = venues[state.venue].openLandmarks ? draft.question
      : draft.question === 'chai' && draft.options.length === 2 ? 'chai'
      : state.venue === 'metro' ? 'clarifyMetro' : 'clarifyApartment';
    return [el('h2', {}, t('clarify')), promptBlock(t(question)),
      draft.options.length ? row(draft.options.map(spot => button(spotLabel(spot), () => action('describe', { choice: spot }), 'secondary', { disabled: pending }))) : null,
      composer(), classText('p', 'muted', t('note'))];
  }
  return [el('h2', {}, t('describe')), promptBlock(t('prompt')), composer(), classText('p', 'muted', t('note'))];
}

function dispute() {
  if (state.role === 'partner') {
    if (!state.report?.pending) return [el('h2', {}, t('disputed')), classText('p', 'muted', t('waitingCorrection'))];
    return [el('h2', {}, t('reportTitle')), promptBlock(t('reportHint')), composer(true),
      button(t('skip'), () => action('report', { text: '' }), 'quiet')];
  }
  if (state.draft || correcting) return waitingStep();
  if (state.report?.pending) return [el('h2', {}, t('disputed')), classText('p', 'muted', t('waitingCorrection')),
    button(t('correct'), () => { correcting = true; render(); })];
  const spot = state.report?.spot;
  const pickup = localPickup(state.pickup);
  let question = t('stillThere');
  if (state.report?.description) {
    question = `${t('reportSays')} “${state.report.description}” ${question}`;
  } else if (spot) {
    const driver = t(state.venue === 'metro' ? 'driverAt' : 'deliveryAt');
    const current = localPickup({ spot: state.pickup.spot });
    question = language === 'hi'
      ? `${driver} ${spotLabel(spot)} पर है। क्या आप अभी भी ${current} हैं?`
      : `${driver} ${spotLabel(spot)}. Are you still ${current}?`;
  }
  return [el('h2', {}, t('disputed')), promptBlock(question), classText('p', 'prior-location', capitalize(pickup)),
    row(button(t('restore'), () => action('restore'), 'primary', { disabled: pending }),
      button(t('correct'), () => { correcting = true; render(); }))];
}

function sessionStep() {
  if (state.status === 'idle') return [el('h2', {}, t('idle')), classText('p', 'muted', t('idleBody')),
    button(t('start'), () => action('start'), 'primary', { disabled: pending })];
  if (state.status === 'finding') return state.role === 'waiting' ? waitingStep()
    : [el('h2', {}, t('finding')), classText('p', 'muted', t('waitingOther'))];
  if (state.status === 'disputed') return dispute();
  if (state.status === 'complete') return [el('h2', {}, t('complete')), promptBlock(instruction(state.pickup), 'instruction-card'), sharedPin(state.pickup.pin),
    button(t('restartSession'), () => action('start'), 'primary', { disabled: pending })];
  const message = instruction(state.pickup);
  return [el('h2', {}, t('viewPickup')),
    el('div', { class: 'instruction-card' }, classText('p', 'prompt-text', message), playback(message, 'play'), sharedPin(state.pickup.pin)),
    state.role === 'partner' ? row(button(t('arrived'), () => action('arrived'), 'primary', { disabled: pending }),
      button(t('wrong'), () => action('wrong'), 'secondary', { disabled: pending })) : null];
}

async function copyCode() {
  try { await navigator.clipboard.writeText(state.code); }
  catch {
    const range = document.createRange();
    range.selectNodeContents(root.querySelector('.session-code'));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return;
  }
  copied = true;
  render();
}

function pickupLink() { return new URL(`${homePath}?join=${state.code}`, location.origin).href; }

async function sharePickupLink() {
  const invitation = pickupLink();
  if (navigator.share) {
    try { await navigator.share({ title: 'Aro.', url: invitation }); return; }
    catch (cause) { if (cause.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(invitation);
    shareState = 'copied';
  } catch { shareState = 'manual'; }
  render();
  if (shareState === 'manual') {
    const field = root.querySelector('#pickup-invite-link');
    field?.focus();
    field?.select();
  }
}

function sessionView() {
  const currentVenue = state.venue;
  const label = venues[currentVenue].openLandmarks ? currentVenue : currentVenue === 'metro' ? 'metroName' : 'apartmentName';
  return el('div', { class: 'layout session-layout' },
    el('section', { class: 'main-column' },
      el('div', { class: 'session-heading' }, classText('span', 'eyebrow', roleName(state.role, currentVenue)), el('h1', {}, t(label))),
      el('div', { class: 'panel session-panel' },
        el('div', { class: `status ${state.status}`, role: 'status' }, el('i'), formatStatus()),
        issue(error), ...sessionStep()),
      el('div', { class: 'session-foot' }, classText('span', 'muted', t(state.connected ? 'connected' : 'connecting')),
        button(t('leave'), () => { forgetSession(); error = ''; copied = false; render(); }, 'quiet', { disabled: pending }))),
    el('div', { class: 'side-column' },
      el('section', { class: 'panel invite-panel' }, classText('span', 'eyebrow', t('session')),
        !state.connected ? [classText('p', 'muted', t('invite')), button(t('shareLink'), sharePickupLink, 'primary full'),
          shareState === 'copied' ? el('p', { class: 'muted', role: 'status' }, t('linkCopied')) : null,
          shareState === 'manual' ? [el('label', { for: 'pickup-invite-link' }, t('inviteLink')),
            el('input', { id: 'pickup-invite-link', type: 'url', value: pickupLink(), readonly: true })] : null] : null,
        el('div', { class: 'invite-row' }, classText('strong', 'session-code', state.code), button(t(copied ? 'copied' : 'share'), copyCode, 'secondary')),
        !state.connected ? el('a', { class: 'button quiet', href: pickupLink(), target: '_blank', rel: 'noopener' }, t('otherWindow')) : null),
      venueMap(currentVenue)),
  );
}

function render() {
  const current = document.activeElement;
  const id = root.contains(current) ? current?.id : '';
  const position = typeof current?.selectionStart === 'number' ? [current.selectionStart, current.selectionEnd] : null;
  document.documentElement.lang = language;
  document.querySelectorAll('[data-language]').forEach(control => control.setAttribute('aria-pressed', String(control.dataset.language === language)));
  root.replaceChildren(state ? sessionView() : landing());
  root.setAttribute('aria-busy', String(pending));
  if (id) {
    const replacement = document.getElementById(id);
    replacement?.focus({ preventScroll: true });
    if (replacement && position) replacement.setSelectionRange?.(...position);
  }
}

document.querySelectorAll('[data-language]').forEach(control => control.addEventListener('click', () => {
  language = control.dataset.language;
  sessionStorage.setItem('pickup-language', language);
  window.speechSynthesis?.cancel();
  render();
}));

render();
api('/api/config').then(data => { serverVoice = data.serverVoice; render(); }).catch(() => {});
void sync();
setInterval(sync, 1000);
