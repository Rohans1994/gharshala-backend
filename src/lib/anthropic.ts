/**
 * Lazy singleton Anthropic Claude client (`@anthropic-ai/sdk`).
 *
 * The API key lives only on the server (`ANTHROPIC_API_KEY`); the model is `ANTHROPIC_MODEL`.
 * Keys that are not scoped to a workspace need `ANTHROPIC_WORKSPACE_ID` (anthropic-workspace-id header).
 * Callers that can degrade gracefully should check `isClaudeConfigured()` first.
 */
import Anthropic from '@anthropic-ai/sdk';
import { env } from '../config/env';
import { ApiError } from '../utils/ApiError';

let client: Anthropic | null = null;

export function isClaudeConfigured(): boolean {
  return env.anthropic.configured;
}

/** Returns the shared client; throws 503 SERVICE_UNAVAILABLE when no API key is configured. */
export function getClaudeClient(): Anthropic {
  if (!isClaudeConfigured()) {
    throw ApiError.serviceUnavailable('Claude is not configured on this server.');
  }
  if (!client) {
    // Our own retry loop handles overloads, so the SDK does not retry on top of it.
    client = new Anthropic({
      apiKey: env.anthropic.apiKey,
      maxRetries: 0,
      timeout: 120_000,
      ...(env.anthropic.workspaceId ? { defaultHeaders: { 'anthropic-workspace-id': env.anthropic.workspaceId } } : {}),
    });
  }
  return client;
}

/** Model id used for all Claude calls (`ANTHROPIC_MODEL`). */
export function getClaudeModel(): string {
  return env.anthropic.model;
}
