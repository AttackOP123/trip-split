/**
 * Stop insights and travel-time estimation service.
 * Uses deterministic curated data by default and optional LLM suggestions (never for money math).
 */

import { cleanText } from '../shared/validation.js';
import { estimateLegTravel, getStopInsight } from '../shared/travel-guide.js';

/**
 * Fetches optional AI travel tips when GEMINI_API_KEY is configured,
 * falling back cleanly to curated offline insights on any limit or error.
 * @param {string} stopName
 * @param {ReturnType<typeof getStopInsight>} fallback
 */
async function tryOptionalLlmTips(stopName, fallback) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return { ...fallback, source: 'curated' };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);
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
      return {
        ...fallback,
        places: parsed.places.slice(0, 3).map((s) => cleanText(String(s), 60)),
        foods: parsed.foods.slice(0, 3).map((s) => cleanText(String(s), 60)),
        tip: cleanText(parsed.tip, 180),
        source: 'gemini+curated'
      };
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
 * @param {Array<{ id: string, name: string, travelModeToNext: string }>} stops
 * @param {boolean} allowAi
 */
export async function buildRouteInsights(stops, allowAi = false) {
  const stopInsights = [];
  for (let i = 0; i < stops.length; i++) {
    const stop = stops[i];
    const base = getStopInsight(stop.name, i);
    const enriched = allowAi && i < 6 ? await tryOptionalLlmTips(stop.name, base) : { ...base, source: 'curated' };
    const nextStop = stops[i + 1];
    const legEstimate = nextStop
      ? estimateLegTravel(stop.name, nextStop.name, stop.travelModeToNext || 'car')
      : null;

    stopInsights.push({
      stopId: stop.id,
      ...enriched,
      legToNext: legEstimate
    });
  }
  return stopInsights;
}
