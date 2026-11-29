export const venues = {
  general: { openLandmarks: true },
  delivery: { openLandmarks: true },
  metro: {
    spots: {
      gate2: { en: 'outside Metro Gate 2', hi: 'मेट्रो गेट 2 के बाहर', short: { en: 'Gate 2', hi: 'गेट 2' }, landmarks: ['chai'] },
      gate4: { en: 'outside Metro Gate 4', hi: 'मेट्रो गेट 4 के बाहर', short: { en: 'Gate 4', hi: 'गेट 4' }, landmarks: ['chai'] },
    },
  },
  apartment: {
    spots: {
      main: { en: 'outside the main entrance', hi: 'मुख्य प्रवेश द्वार के बाहर', short: { en: 'Main entrance', hi: 'मुख्य प्रवेश द्वार' }, landmarks: [] },
      service: { en: 'outside Tower B’s service gate', hi: 'टावर बी के सर्विस गेट के बाहर', short: { en: 'Tower B service gate', hi: 'टावर बी का सर्विस गेट' }, landmarks: ['guard'] },
    },
  },
};

const landmarkLabels = {
  chai: { en: 'next to the chai stall', hi: 'चाय की दुकान के पास' },
  guard: { en: 'next to the guard cabin', hi: 'गार्ड केबिन के पास' },
};

export function pickupDetails(venue, { spot, landmark, description }, language) {
  if (venues[venue].openLandmarks) return description;
  const outside = venues[venue].spots[spot][language];
  return landmark ? `${outside}, ${landmarkLabels[landmark][language]}` : outside;
}
