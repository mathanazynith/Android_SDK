import * as Location from 'expo-location';

const geocodeCache = new Map<string, string>();

function formatPlaceAndDistrict(
  place?: string | null,
  district?: string | null
): string | null {
  const cleanPlace = (place ?? '').replace(/^Zone\s+\d+\s+/i, '').trim();
  const cleanDistrict = (district ?? '').replace(/\s+District$/i, '').trim();

  if (cleanPlace && cleanDistrict) {
    if (cleanPlace.toLowerCase() === cleanDistrict.toLowerCase()) {
      return cleanPlace;
    }
    return `${cleanPlace}, ${cleanDistrict}`;
  }

  return cleanPlace || cleanDistrict || null;
}

/**
 * Resolves a human-readable "Place, District" label from GPX coordinates.
 * Uses OpenStreetMap Nominatim first for consistent place/district fields,
 * and falls back to expo-location's native reverse geocoder if unavailable.
 */
export async function reverseGeocodePlaceAndDistrict(
  latitude: number,
  longitude: number
): Promise<string | null> {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return null;
  }

  const cacheKey = `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
  const cached = geocodeCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4500);
    const url =
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2` +
      `&lat=${encodeURIComponent(String(latitude))}` +
      `&lon=${encodeURIComponent(String(longitude))}` +
      `&zoom=14&addressdetails=1`;

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'RunTrackerApp/1.0',
      },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (response.ok) {
      const data = await response.json();
      const addr = data?.address;
      if (addr && typeof addr === 'object') {
        const place =
          addr.suburb ||
          addr.neighbourhood ||
          addr.village ||
          addr.town ||
          addr.city_district ||
          addr.hamlet ||
          addr.locality ||
          addr.city;
        const district =
          addr.state_district ||
          addr.county ||
          addr.district ||
          addr.city;
        const formatted = formatPlaceAndDistrict(place, district);
        if (formatted) {
          geocodeCache.set(cacheKey, formatted);
          return formatted;
        }
      }
    }
  } catch {
    // Fall back to native OS reverse geocoder below
  }

  try {
    const results = await Location.reverseGeocodeAsync({ latitude, longitude });
    const first = results?.[0];
    if (first) {
      const place =
        first.district ||
        first.city ||
        first.street ||
        first.name;
      const district =
        first.subregion ||
        first.city ||
        first.region;
      const formatted = formatPlaceAndDistrict(place, district);
      if (formatted) {
        geocodeCache.set(cacheKey, formatted);
        return formatted;
      }
    }
  } catch {
    // Geocoding unavailable offline or denied
  }

  return null;
}
