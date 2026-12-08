/**
 * Stop insights and travel-time estimation service.
 * Uses deterministic curated data by default and bounded-cache optional LLM suggestions (never for money math).
 */

import { API_LIMITS, DEFAULT_TRAVEL_MODE } from '../shared/constants.js';
import { cleanText } from '../shared/validation.js';
import { estimateLegTravel, getStopInsight } from '../shared/travel-guide.js';

const AI_TIPS_CACHE = new Map();

/**
 * Fetches optional AI travel tips when GEMINI_API_KEY is configured,
 * falling back cleanly to curated offline insights on any limit or error.
 * @param {string} stopName
 * @param {ReturnType<typeof getStopInsight>} fallback
 */
async function tryOptionalLlmTips(stopName, fallback) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return { ...fallback, source: 'curated' };

  const cacheKey = stopName.toLowerCase().trim();
  const cached = AI_TIPS_CACHE.get(cacheKey);
  if (cached) {
    return { ...fallback, ...cached, source: 'gemini+curated' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), API_LIMITS.AI_TIMEOUT_MS);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const prompt = `Return compact JSON ONLY with keys places (3 short strings), foods (3 short strings), tip (1 short sentence) for travelers visiting "${stopName}".`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 200 }
      })
    });
    if (!res.ok) return { ...fallback, source: 'curated' };
    const payload = await res.json();
    const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(rawText);
    if (Array.isArray(parsed?.places) && Array.isArray(parsed?.foods) && typeof parsed?.tip === 'string') {
      const entry = {
        places: parsed.places.slice(0, 3).map((s) => cleanText(String(s), 60)),
        foods: parsed.foods.slice(0, 3).map((s) => cleanText(String(s), 60)),
        tip: cleanText(parsed.tip, 180)
      };
      if (AI_TIPS_CACHE.size >= API_LIMITS.AI_CACHE_MAX) {
        const oldestKey = AI_TIPS_CACHE.keys().next().value;
        AI_TIPS_CACHE.delete(oldestKey);
      }
      AI_TIPS_CACHE.set(cacheKey, entry);
      return { ...fallback, ...entry, source: 'gemini+curated' };
    }
  } catch {
    // Graceful fallback to offline guide when API quota/network fails.
  } finally {
    clearTimeout(timeout);
  }
  return { ...fallback, source: 'curated' };
}

/**
 * Returns stop insights and leg estimates for a trip's stops.
 * Runs optional AI enrichments concurrently for uncached stops.
 * @param {Array<{ id: string, name: string, travelModeToNext: string }>} stops
 * @param {boolean} [allowAi=false]
 * @returns {Promise<Array<object>>}
 */
export async function buildRouteInsights(stops, allowAi = false) {
  return Promise.all(
    stops.map(async (stop, i) => {
      const base = getStopInsight(stop.name, i);
      const enriched = allowAi && i < API_LIMITS.AI_MAX_STOPS
        ? await tryOptionalLlmTips(stop.name, base)
        : { ...base, source: 'curated' };
      const nextStop = stops[i + 1];
      const legEstimate = nextStop
        ? estimateLegTravel(stop.name, nextStop.name, stop.travelModeToNext || DEFAULT_TRAVEL_MODE)
        : null;

      return {
        stopId: stop.id,
        ...enriched,
        legToNext: legEstimate
      };
    })
  );
}
