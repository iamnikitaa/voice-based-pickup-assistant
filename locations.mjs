import { venues } from './public/venue-data.js';

const gateAliases = new Map([
  ...['2', 'two', 'do', 'दो', 'दोन'].map(word => [word, 'gate2']),
  ...['4', 'four', 'char', 'chaar', 'चार'].map(word => [word, 'gate4']),
]);
const gateMention = /(?:\bgate|गेट|द्वार)\s*(?:no\.?|number|नंबर)?\s*(\d+|one|two|three|four|five|six|seven|eight|nine|do|char|chaar|एक|दो|दोन|तीन|चार|पाँच|पांच|छह|सात|आठ|नौ)(?![\p{L}\p{M}\p{N}])/gu;

const genericWords = new Set(`
  i im am we are waiting standing me you the a an at by near next to in on front of side right
  across road street beside behind opposite outside inside here there this that same over
  location spot landmark shop store stall kirana kiryana grocery tea chai bus stop gate entrance
  building mall school hospital pharmacy chemist security booth main current come pickup pick up station
  can see call phone just please dont know around hello thanks thank
  hum mein mai idhar idhr idr udhar udhr yahan yaha yha yhn wahan waha wahi yahi yahin hoon hun hu hn ke ki ka paas pass
  samne saamne bagal bahar piche peeche wali wala dukaan dukan rasta hai hain
  मैं हम हूँ हूं है हैं के की का पास सामने बगल बाहर पीछे यहाँ यहां यहीं यही वहीं वहाँ दुकान स्टोर गेट
  सड़क बस स्टॉप चाय किराना इधर उधर दवा अस्पताल स्कूल ही अभी नमस्ते
`.trim().split(/\s+/));

const shorthandHere = /^(?:idr|idhr|idhar|udr|udhr|udhar|yha|yaha|yahaan|yahin|yahi|yhn)(?:hu|hun|hoon|hn)$/u;
const clarification = [
  [/^(?:shop|store|kirana|kiryana|stall|dukaan|dukan|दुकान|स्टोर|किराना)$/u, 'clarifyShop'],
  [/^(?:bus|stop|station|बस|स्टॉप|स्टेशन)$/u, 'clarifyStop'],
  [/^(?:gate|entrance|गेट|द्वार)$/u, 'clarifyEntrance'],
];

function locateLandmark(text) {
  const description = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  const words = description.toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const unsure = /\b(?:maybe|probably|not sure|dont know|i think|or|ya|yaa|shayad)\b|शायद|(?:^|\s)या(?:\s|$)/u.test(words.join(' '));
  const specific = words.some(word => !genericWords.has(word) && !shorthandHere.test(word) &&
    (words.length > 1 ? /[\p{L}\p{N}]/u.test(word) : /\p{L}{3}/u.test(word)));
  if (specific && !unsure) return { pickup: { description } };
  const question = clarification.find(([hint]) => words.some(word => hint.test(word)))?.[1];
  return { options: [], question: question ?? 'clarifyLandmark' };
}

export function interpret(venue, text) {
  const words = text.normalize('NFKC').toLowerCase().replace(/[०-९]/g, digit => String('०१२३४५६७८९'.indexOf(digit))).trim();
  const chai = /\b(?:chai|chay|chaai|tea)\s*(?:stall|shop|tapri)?\b|चाय|टपरी/u.test(words);
  const guard = /\b(?:guard\s*(?:cabin|room|booth)|security\s*(?:cabin|room|booth))\b|(?:गार्ड|गारड|सिक्योरिटी)\s*(?:केबिन|कैबिन|कबिन|कक्ष)/u.test(words);
  const main = /\b(?:main|front|primary)\s*(?:entrance|gate)\b|मुख्य\s*(?:प्रवेश|गेट|द्वार)|मेन\s*(?:एंट्रेंस|गेट)/u.test(words);
  const service = /\b(?:service|servis)\s*(?:gate|entrance)\b|सर्विस\s*(?:गेट|द्वार)|सेवा\s*द्वार/u.test(words);
  const numbers = new Set([...words.matchAll(gateMention)].map(match => match[1]));
  const standalone = words.replace(/[.!।?]$/u, '');
  if (gateAliases.has(standalone)) numbers.add(standalone);
  const numberedSpots = [...numbers].map(number => gateAliases.get(number));
  const ids = venue === 'metro'
    ? [...new Set(numberedSpots.filter(Boolean))]
    : [main && 'main', service && 'service'].filter(Boolean);
  const unsure = /\b(?:maybe|probably|not sure|i think|inside|andar|not at|nahi|nahin)\b|शायद|अंदर|अन्दर|नहीं/u.test(words);
  const differentSide = /\b(?:across the (?:road|street)|opposite side|opposite (?:metro )?gate|road ke us paar)\b|(?:सड़क|रोड)\s*के\s*उस\s*पार/u.test(words);
  const conflict = unsure || differentSide || (venue === 'metro' ? guard || main || service || numberedSpots.includes(undefined)
    : chai || numbers.size > 0 || /\btower\s+(?!b\b)[a-z0-9]+\b|टावर\s*(?:ए|सी|डी)/u.test(words));
  const landmark = venue === 'metro' ? (chai ? 'chai' : null) : (guard ? 'guard' : null);
  return { ids, landmark, conflict };
}

export function locate(venue, text, previous = null, choice = null) {
  if (venues[venue].openLandmarks) return locateLandmark(text);
  const { spots } = venues[venue];
  const heard = interpret(venue, text);
  const landmark = heard.landmark ?? previous?.landmark ?? null;
  const explicit = choice ? [choice] : heard.ids;
  const candidates = explicit.length > 0 ? explicit : (previous?.ids ?? []);
  const options = candidates.length ? candidates : Object.keys(spots);
  const matching = landmark ? options.filter(id => spots[id]?.landmarks.includes(landmark)) : options;
  const hasDetail = candidates.length > 0 || landmark;
  if (!heard.conflict && hasDetail && matching.length === 1 && explicit.length < 2) {
    return { pickup: { spot: matching[0], landmark } };
  }
  return {
    memory: { ids: !heard.conflict && explicit.length === 1 ? explicit : (previous?.ids ?? []), landmark },
    options: !heard.conflict && matching.length ? matching : Object.keys(spots),
    question: venue === 'metro' && landmark === 'chai' ? 'chai' : venue,
  };
}
