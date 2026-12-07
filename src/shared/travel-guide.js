/**
 * Offline curated destination intelligence + deterministic Haversine travel-time estimator.
 * Never depends on external APIs to keep core route features 100% functional offline.
 */

import { TRAVEL_MODES } from './constants.js';

export const CITY_GUIDE = Object.freeze({
  delhi: {
    name: 'Delhi',
    lat: 28.6139,
    lon: 77.209,
    places: ['Humayun’s Tomb', 'Qutub Minar', 'Chandni Chowk & Red Fort'],
    foods: ['Chole Bhature', 'Paranthe Wali Gali', 'Butter Chicken'],
    tip: 'Use Delhi Metro to bypass peak traffic before intercity departures.'
  },
  jaipur: {
    name: 'Jaipur',
    lat: 26.9124,
    lon: 75.7873,
    places: ['Amber Fort', 'Hawa Mahal', 'Nahargarh Sunset Point'],
    foods: ['Dal Baati Churma', 'Pyaaz Kachori', 'Lassi at MI Road'],
    tip: 'Book composite monument tickets online to save queue time across forts.'
  },
  ajmer: {
    name: 'Ajmer',
    lat: 26.4499,
    lon: 74.6399,
    places: ['Ajmer Sharif Dargah', 'Ana Sagar Lake', 'Adhai Din Ka Jhonpra'],
    foods: ['Kadhi Kachori', 'Sohan Halwa', 'Malai Ghevar'],
    tip: 'Ideal 3–4 hour transit stop en route between Jaipur and Pushkar.'
  },
  pushkar: {
    name: 'Pushkar',
    lat: 26.4897,
    lon: 74.5511,
    places: ['Pushkar Lake & Ghats', 'Brahma Temple', 'Savitri Mata Ropeway'],
    foods: ['Malpua & Rabri', 'Falafel Wraps', 'Rose Sharbat'],
    tip: 'Sunset at Savitri Hill offers panoramic views; wear comfortable walking shoes.'
  },
  udaipur: {
    name: 'Udaipur',
    lat: 24.5854,
    lon: 73.7125,
    places: ['City Palace', 'Lake Pichola Boat Ride', 'Fateh Sagar & Sajjangarh'],
    foods: ['Gatte ki Sabzi', 'Mirchi Bada', 'Laal Maas / Mewari Thali'],
    tip: 'Stay near Lal Ghat for walkable access to cafes, palaces, and boat piers.'
  },
  mumbai: {
    name: 'Mumbai',
    lat: 19.076,
    lon: 72.8777,
    places: ['Gateway of India & Colaba', 'Marine Drive', 'Elephanta Caves'],
    foods: ['Vada Pav', 'Pav Bhaji', 'Bombay Sandwich & Irani Chai'],
    tip: 'Factor 45–60 min buffer for South Mumbai to airport transfers.'
  },
  pune: {
    name: 'Pune',
    lat: 18.5204,
    lon: 73.8567,
    places: ['Shaniwar Wada', 'Sinhagad Fort', 'Aga Khan Palace'],
    foods: ['Misal Pav', 'Bhakarwadi', 'Mastani'],
    tip: 'Early morning departure beats Expressway congestion toward Lonavala or Mumbai.'
  },
  lonavala: {
    name: 'Lonavala',
    lat: 18.7557,
    lon: 73.4091,
    places: ['Tiger’s Leap', 'Bhushi Dam', 'Karla & Bhaja Caves'],
    foods: ['Maganlal Chikki', 'Corn Pakoras', 'Fudge'],
    tip: 'Monsoon weekends draw heavy traffic—arrive before 9 AM for viewpoints.'
  },
  mahabaleshwar: {
    name: 'Mahabaleshwar',
    lat: 17.9307,
    lon: 73.6477,
    places: ['Arthur’s Seat', 'Venna Lake', 'Pratapgad Fort'],
    foods: ['Fresh Strawberries & Cream', 'Pithla Bhakri', 'Corn Patties'],
    tip: 'Renting local cabs by circuit saves per-point haggling.'
  },
  goa: {
    name: 'Goa',
    lat: 15.2993,
    lon: 74.124,
    places: ['Fort Aguada', 'Fontainhas Latin Quarter', 'Palolem & Anjuna'],
    foods: ['Goan Fish Curry', 'Bebinca', 'Xacuti & Poi'],
    tip: 'Two-wheelers are fastest for coastal hops; carry physical driving licenses.'
  },
  patna: {
    name: 'Patna',
    lat: 25.5941,
    lon: 85.1376,
    places: ['Golghar', 'Bihar Museum', 'Sabhyata Dwar & Ganga Ghat'],
    foods: ['Litti Chokha', 'Khaja', 'Thekua'],
    tip: 'Evening Ganga promenade near NIT Ghat is great for group walks.'
  },
  bodhgaya: {
    name: 'Bodh Gaya',
    lat: 24.6961,
    lon: 84.987,
    places: ['Mahabodhi Temple', 'Great Buddha Statue', 'International Monasteries'],
    foods: ['Tibetan Thukpa & Momos', 'Sattu Paratha', 'Khaja'],
    tip: 'Morning meditation hours at Mahabodhi Temple are calmest before 8 AM.'
  },
  varanasi: {
    name: 'Varanasi',
    lat: 25.3176,
    lon: 82.9739,
    places: ['Dashashwamedh Ghat Aarti', 'Kashi Vishwanath Corridor', 'Sarnath'],
    foods: ['Kachori Sabzi', 'Banarasi Chaat', 'Malaiyo (winter)'],
    tip: 'Take a sunrise boat from Assi Ghat for unobstructed riverfront views.'
  },
  agra: {
    name: 'Agra',
    lat: 27.1767,
    lon: 78.0081,
    places: ['Taj Mahal', 'Agra Fort', 'Mehtab Bagh'],
    foods: ['Agra Petha', 'Bedai & Jalebi', 'Mughlai Kebabs'],
    tip: 'Taj Mahal is closed on Fridays; book sunrise slots ahead.'
  },
  manali: {
    name: 'Manali',
    lat: 32.2432,
    lon: 77.1892,
    places: ['Solang Valley', 'Hadimba Devi Temple', 'Atal Tunnel & Sissu'],
    foods: ['Siddu', 'River Trout', 'Himachali Dham'],
    tip: 'Keep a weather buffer day for high-altitude passes.'
  },
  bengaluru: {
    name: 'Bengaluru',
    lat: 12.9716,
    lon: 77.5946,
    places: ['Cubbon Park', 'Lalbagh Botanical Garden', 'Church Street'],
    foods: ['Masala Dosa', 'Filter Coffee', 'Bisi Bele Bath'],
    tip: 'Namma Metro connects major hubs reliably during peak rush hours.'
  },
  nashik: {
    name: 'Nashik',
    lat: 19.9975,
    lon: 73.7898,
    places: ['Sula & Soma Vineyards', 'Trimbakeshwar', 'Pandavleni Caves'],
    foods: ['Nashik Misal', 'Sabudana Vada', 'Fresh Grapes'],
    tip: 'Pre-book weekend vineyard tastings for groups of 4+.'
  },
  aurangabad: {
    name: 'Chhatrapati Sambhajinagar',
    lat: 19.8762,
    lon: 75.3433,
    places: ['Ellora Caves', 'Ajanta Caves', 'Bibi Ka Maqbara'],
    foods: ['Naan Qalia', 'Tahri', 'Himroo Market Snacks'],
    tip: 'Ajanta is closed Mondays; Ellora is closed Tuesdays—plan dates accordingly.'
  }
});

/**
 * Looks up a city in the offline guide by fuzzy substring match.
 * @param {string} placeName
 */
export function lookupCityGuide(placeName) {
  const normalized = String(placeName || '').toLowerCase().trim();
  if (!normalized) return null;
  if (CITY_GUIDE[normalized]) return CITY_GUIDE[normalized];
  for (const [key, entry] of Object.entries(CITY_GUIDE)) {
    if (normalized.includes(key) || entry.name.toLowerCase().includes(normalized)) {
      return entry;
    }
  }
  return null;
}

/**
 * Computes great-circle Haversine distance in kilometers.
 */
export function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Estimates leg distance and travel duration between two stops for a travel mode.
 * @param {string} fromName
 * @param {string} toName
 * @param {string} modeId
 */
export function estimateLegTravel(fromName, toName, modeId) {
  const from = lookupCityGuide(fromName);
  const to = lookupCityGuide(toName);
  const mode = TRAVEL_MODES[modeId] || TRAVEL_MODES.car;

  if (!from || !to) {
    return { distanceKm: null, durationLabel: 'Custom route', estimatedHours: null };
  }

  const straightKm = haversineKm(from.lat, from.lon, to.lat, to.lon);
  const roadMultiplier = mode.id === 'flight' ? 1.05 : 1.22;
  const distanceKm = Math.max(1, Math.round(straightKm * roadMultiplier));
  const overheadHours = mode.id === 'flight' ? 1.5 : 0.25;
  const hours = distanceKm / mode.speedKmh + overheadHours;
  const roundedMin = Math.round(hours * 60);
  const h = Math.floor(roundedMin / 60);
  const m = roundedMin % 60;
  const durationLabel = h > 0 ? `${h}h ${m}m` : `${m}m`;

  return { distanceKm, durationLabel, estimatedHours: Number(hours.toFixed(1)) };
}

/**
 * Generates deterministic stop insights (places, local foods, tip, and coordinates).
 * @param {string} stopName
 * @param {number} index
 */
export function getStopInsight(stopName, index = 0) {
  const known = lookupCityGuide(stopName);
  if (known) {
    return {
      stopName,
      known: true,
      lat: known.lat,
      lon: known.lon,
      places: known.places,
      foods: known.foods,
      tip: known.tip
    };
  }

  // Deterministic pseudo-coordinates for unknown places so map plotting always works smoothly
  let hash = 0;
  for (let i = 0; i < stopName.length; i++) {
    hash = (hash * 31 + stopName.charCodeAt(i)) % 10000;
  }
  return {
    stopName,
    known: false,
    lat: 20 + ((hash % 100) / 100) * 10,
    lon: 72 + (((hash + index * 17) % 100) / 100) * 14,
    places: [`Explore ${stopName} Old Town / Center`, `${stopName} Local Market`, `Scenic Viewpoint near ${stopName}`],
    foods: ['Regional Thali / Platter', 'Street Chai & Snacks', 'Local Bakery Specialties'],
    tip: `Confirm check-in timings and group transport pickup points in ${stopName}.`
  };
}
