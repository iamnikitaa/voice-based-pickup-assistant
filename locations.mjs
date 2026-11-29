export const venues = {
  metro: {
    spots: {
      gate2: { en: 'outside Metro Gate 2', hi: 'मेट्रो गेट 2 के बाहर', landmarks: ['chai'] },
      gate4: { en: 'outside Metro Gate 4', hi: 'मेट्रो गेट 4 के बाहर', landmarks: ['chai'] },
    },
  },
  apartment: {
    spots: {
      main: { en: 'outside the main entrance', hi: 'मुख्य प्रवेश द्वार के बाहर', landmarks: [] },
      service: { en: 'outside Tower B’s service gate', hi: 'टावर बी के सर्विस गेट के बाहर', landmarks: ['guard'] },
    },
  },
};

const gateNumber = '(2|4|two|four|do|char|chaar|दोन|दो|चार)';
const gateMention = new RegExp('(?:\\bgate|गेट|द्वार)\\s*(?:no\\.?|number|नंबर)?\\s*' + gateNumber + '(?![\\p{L}\\p{N}])', 'gu');
const gateOnly = new RegExp('^' + gateNumber + '[.!।]?$','u');
const otherGate = /(?:\bgate|गेट|द्वार)\s*(?:no\.?|number|नंबर)?\s*(?:\d+|one|three|five|six|seven|eight|nine|एक|तीन|पाँच|पांच|छह)(?![\p{L}\p{N}])/gu;

export function interpret(venue, text) {
  const words = text.normalize('NFKC').toLowerCase().replace(/[०-९]/g, digit => String('०१२३४५६७८९'.indexOf(digit))).trim();
  const chai = /\b(?:chai|chay|chaai|tea)\s*(?:stall|shop|tapri)?\b|चाय|टपरी/u.test(words);
  const guard = /\b(?:guard\s*(?:cabin|room|booth)|security\s*(?:cabin|room|booth))\b|(?:गार्ड|गारड|सिक्योरिटी)\s*(?:केबिन|कैबिन|कबिन|कक्ष)/u.test(words);
  const main = /\b(?:main|front|primary)\s*(?:entrance|gate)\b|मुख्य\s*(?:प्रवेश|गेट|द्वार)|मेन\s*(?:एंट्रेंस|गेट)/u.test(words);
  const service = /\b(?:service|servis)\s*(?:gate|entrance)\b|सर्विस\s*(?:गेट|द्वार)|सेवा\s*द्वार/u.test(words);
  const numbers = new Set([...words.matchAll(gateMention)].map(match => match[1]));
  const standalone = words.match(gateOnly);
  if (standalone) numbers.add(standalone[1]);
  const ids = venue === 'metro'
    ? [...new Set([...numbers].map(n => ['2', 'two', 'do', 'दो', 'दोन'].includes(n) ? 'gate2' : 'gate4'))]
    : [main && 'main', service && 'service'].filter(Boolean);
  const unknownNumber = [...words.matchAll(otherGate)].some(match => !/(?:2|4)$/.test(match[0]) || !/(?:\D|^)[24]$/.test(match[0]));
  const unsure = /\b(?:maybe|probably|not sure|i think|inside|andar|not at|nahi|nahin)\b|शायद|अंदर|अन्दर|नहीं/u.test(words);
  const conflict = unsure || (venue === 'metro' ? guard || main || service || unknownNumber
    : chai || numbers.size > 0 || unknownNumber || /\btower\s+(?!b\b)[a-z0-9]+\b|टावर\s*(?:ए|सी|डी)/u.test(words));
  const landmark = venue === 'metro' ? (chai ? 'chai' : null) : (guard ? 'guard' : null);
  return { ids, landmark, conflict };
}

export function locate(venue, text, previous = null, choice = null) {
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
