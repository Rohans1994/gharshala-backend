/**
 * Lazy singleton Google Gemini client (`@google/genai`).
 *
 * The API key lives only on the server (`GEMINI_API_KEY`). Callers that can degrade
 * gracefully (e.g. lesson test generation falls back to the deterministic NIOS engine)
 * should check `isGeminiConfigured()` first or catch the 503 thrown by `getGeminiClient()`.
 */
import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env';
import { ApiError } from '../utils/ApiError';

let client: GoogleGenAI | null = null;

export function isGeminiConfigured(): boolean {
  return env.gemini.configured && env.gemini.apiKey !== 'MY_GEMINI_API_KEY';
}

/** Returns the shared client; throws 503 SERVICE_UNAVAILABLE when no API key is configured. */
export function getGeminiClient(): GoogleGenAI {
  if (!isGeminiConfigured()) {
    throw ApiError.serviceUnavailable('AI test generation is not configured on this server.');
  }
  if (!client) {
    client = new GoogleGenAI({ apiKey: env.gemini.apiKey });
  }
  return client;
}

/** Model id used for all Gemini calls (`GEMINI_MODEL`). */
export function getGeminiModel(): string {
  return env.gemini.model;
}
