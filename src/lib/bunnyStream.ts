/**
 * Bunny Stream helpers (lesson explainer videos).
 *
 * Signed player links ("embed view token authentication"):
 *   token = SHA256_HEX(token_security_key + video_id + expires)
 *   https://player.mediadelivery.net/embed/{libraryId}/{videoId}?token=...&expires=...
 * See https://bunny.net/docs/stream/token-authentication.md. The token key never leaves the backend.
 *
 * The library API key (BUNNY_STREAM_API_KEY) is only needed by scripts/uploadLessonVideos.ts.
 */
import { env } from '../config/env';
import { sha256Hex } from '../utils/crypto';

export const BUNNY_PLAYER_BASE = 'https://player.mediadelivery.net/embed';
export const BUNNY_API_BASE = 'https://video.bunnycdn.com';

export interface SignedEmbed {
  embedUrl: string;
  /** ISO time when the link stops working (null when token signing is not configured). */
  expiresAt: string | null;
  signed: boolean;
}

/**
 * Builds the player link for a video. With BUNNY_STREAM_TOKEN_KEY set the link is signed and expires;
 * without it (local testing before token authentication is switched on) it is a plain link.
 */
export function buildEmbedUrl(params: {
  libraryId: string;
  videoId: string;
  tokenKey?: string;
  ttlSeconds?: number;
  now?: Date;
}): SignedEmbed {
  const base = `${BUNNY_PLAYER_BASE}/${encodeURIComponent(params.libraryId)}/${encodeURIComponent(params.videoId)}`;
  const query = new URLSearchParams({ autoplay: 'true', preload: 'true', responsive: 'true' });
  if (!params.tokenKey) return { embedUrl: `${base}?${query}`, expiresAt: null, signed: false };

  const nowSeconds = Math.floor((params.now ?? new Date()).getTime() / 1000);
  const expires = nowSeconds + (params.ttlSeconds ?? 7200);
  const token = sha256Hex(`${params.tokenKey}${params.videoId}${expires}`);
  query.set('token', token);
  query.set('expires', String(expires));
  return { embedUrl: `${base}?${query}`, expiresAt: new Date(expires * 1000).toISOString(), signed: true };
}

/** Signed (or plain) player link using the configured library and token key. */
export function embedUrlFor(videoId: string, libraryId?: string | null): SignedEmbed {
  return buildEmbedUrl({
    libraryId: libraryId || env.bunnyStream.libraryId,
    videoId,
    tokenKey: env.bunnyStream.tokenKey || undefined,
    ttlSeconds: env.bunnyStream.embedTtlSeconds,
  });
}

/** Minimal Bunny Stream API client for the upload script. */
export function bunnyApi(libraryId: string, apiKey: string) {
  const headers = { AccessKey: apiKey, accept: 'application/json' };
  const url = (path: string) => `${BUNNY_API_BASE}/library/${encodeURIComponent(libraryId)}${path}`;

  async function call<T>(method: string, path: string, init: { body?: Blob; json?: unknown } = {}): Promise<T> {
    // Uploads get 15 minutes; other calls 60 s, retried on timeouts / network errors / 5xx (not uploads).
    const timeoutMs = init.body ? 15 * 60_000 : 60_000;
    const attempts = init.body ? 1 : 3;
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const res = await fetch(url(path), {
          method,
          headers: init.json !== undefined ? { ...headers, 'content-type': 'application/json' } : headers,
          body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
          signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await res.text();
        if (res.status >= 500 && attempt < attempts) throw new Error(`Bunny ${method} ${path} returned ${res.status}`);
        if (!res.ok) {
          const err = new Error(`Bunny ${method} ${path} failed (${res.status}): ${text.slice(0, 300)}`);
          (err as Error & { final?: boolean }).final = true;
          throw err;
        }
        return (text ? JSON.parse(text) : {}) as T;
      } catch (err) {
        if ((err as { final?: boolean }).final) throw err;
        lastError = err;
        if (attempt < attempts) await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    }
    throw lastError instanceof Error ? lastError : new Error(`Bunny ${method} ${path} failed`);
  }

  return {
    createVideo: (title: string, collectionId?: string) =>
      call<{ guid: string }>('POST', '/videos', { json: { title, ...(collectionId ? { collectionId } : {}) } }),
    /** `body` is the video file, e.g. from fs.openAsBlob(path). */
    uploadVideo: (videoId: string, body: Blob) => call<{ success: boolean }>('PUT', `/videos/${videoId}`, { body }),
    getVideo: (videoId: string) =>
      call<{
        guid: string;
        title: string;
        status: number;
        length: number;
        encodeProgress: number;
        availableResolutions: string | null;
      }>('GET', `/videos/${videoId}`),
    deleteVideo: (videoId: string) => call<{ success: boolean }>('DELETE', `/videos/${videoId}`),
  };
}

/**
 * Encoding state of a Bunny video. Playable once at least one resolution has finished encoding;
 * finished when progress reaches 100. Status 5 (error) and 6 (upload failed) are failures.
 */
export function bunnyVideoState(v: { status: number; encodeProgress: number; availableResolutions: string | null }):
  | 'failed'
  | 'finished'
  | 'processing' {
  if (v.status === 5 || v.status === 6) return 'failed';
  if (v.encodeProgress >= 100 && (v.availableResolutions ?? '').trim() !== '') return 'finished';
  return 'processing';
}
