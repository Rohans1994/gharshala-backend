/**
 * Indian PIN code -> neighbourhoods / city / state lookup.
 *
 * Proxies the free India Post API (`https://api.postalpincode.in/pincode/{pin}`) with a short
 * timeout, merges results with curated Mumbai/MMR localities, and falls back to the curated
 * directory (or a generic Mumbai entry for 400xxx/401xxx) when India Post is unreachable.
 * Successful India Post responses are cached in memory.
 */
import { logger } from '../../lib/logger';
import { ApiError } from '../../utils/ApiError';
import { MUMBAI_PINCODE_DIRECTORY } from './pincode.data';

export interface PincodeLookupResult {
  pincode: string;
  city: string;
  district: string;
  state: string;
  neighbourhoods: string[];
  source: 'india_post_api' | 'mumbai_curated_cache';
}

const INDIA_POST_BASE_URL = 'https://api.postalpincode.in/pincode';
const INDIA_POST_TIMEOUT_MS = 5000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 1000;

const cache = new Map<string, { value: PincodeLookupResult; expiresAt: number }>();

function readCache(pin: string): PincodeLookupResult | null {
  const hit = cache.get(pin);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    cache.delete(pin);
    return null;
  }
  return hit.value;
}

function writeCache(pin: string, value: PincodeLookupResult): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    // Evict the oldest insertion (Map preserves insertion order).
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(pin, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

interface IndiaPostOffice {
  Name?: string;
  District?: string;
  Block?: string;
  State?: string;
}

async function fetchFromIndiaPost(pin: string): Promise<PincodeLookupResult | null> {
  const curated = MUMBAI_PINCODE_DIRECTORY[pin];
  let json: unknown;
  try {
    const response = await fetch(`${INDIA_POST_BASE_URL}/${pin}`, {
      signal: AbortSignal.timeout(INDIA_POST_TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return null;
    json = await response.json();
  } catch (err) {
    logger.warn({ err, pin }, 'India Post PIN lookup failed; using curated fallback');
    return null;
  }

  const firstEntry = Array.isArray(json) ? (json[0] as Record<string, unknown> | undefined) : undefined;
  const postOffices = firstEntry?.PostOffice;
  if (firstEntry?.Status !== 'Success' || !Array.isArray(postOffices) || postOffices.length === 0) {
    return null;
  }
  const offices = postOffices as IndiaPostOffice[];

  const apiAreas = offices
    .map((po) => String(po.Name || '').replace(/\s*\(Mumbai\)/i, '').trim())
    .filter(Boolean);
  const mergedAreas = Array.from(new Set([...(curated?.neighbourhoods || []), ...apiAreas]));

  const first = offices[0];
  const rawDistrict = first.District || 'Mumbai';
  const normalizedCity = rawDistrict.toLowerCase().includes('mumbai')
    ? 'Mumbai'
    : first.Block && first.Block !== 'NA'
      ? first.Block
      : rawDistrict;

  return {
    pincode: pin,
    city: curated?.city || normalizedCity,
    district: rawDistrict,
    state: first.State || curated?.state || 'Maharashtra',
    neighbourhoods: mergedAreas,
    source: 'india_post_api',
  };
}

function curatedFallback(pin: string): PincodeLookupResult | null {
  const curated = MUMBAI_PINCODE_DIRECTORY[pin];
  if (curated) {
    return {
      pincode: pin,
      city: curated.city,
      district: curated.city,
      state: curated.state,
      neighbourhoods: [...curated.neighbourhoods],
      source: 'mumbai_curated_cache',
    };
  }
  if (pin.startsWith('400') || pin.startsWith('401')) {
    return {
      pincode: pin,
      city: 'Mumbai',
      district: 'Mumbai',
      state: 'Maharashtra',
      neighbourhoods: [`Mumbai Sector (${pin})`, 'West Zone', 'East Zone'],
      source: 'mumbai_curated_cache',
    };
  }
  return null;
}

/**
 * Looks up a validated 6-digit PIN code. Returns `{ result, cacheable }` where `cacheable`
 * is true only for live India Post data (fallbacks should be retried later).
 * Throws 404 when nothing is known about the PIN code.
 */
export async function lookupPincode(
  pin: string
): Promise<{ result: PincodeLookupResult; cacheable: boolean }> {
  const cached = readCache(pin);
  if (cached) return { result: cached, cacheable: true };

  const live = await fetchFromIndiaPost(pin);
  if (live) {
    writeCache(pin, live);
    return { result: live, cacheable: true };
  }

  const fallback = curatedFallback(pin);
  if (fallback) return { result: fallback, cacheable: false };

  throw ApiError.notFound(
    `Could not find locality details for PIN code ${pin}. Please verify the 6-digit PIN code.`
  );
}
