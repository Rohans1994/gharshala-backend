import { logger } from '../../lib/logger';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import type { JoinWaitlistBody } from './waitlist.schemas';

export interface JoinWaitlistResult {
  joined: true;
}

/**
 * Adds a parent's email to the launch waitlist, with the class and features they are interested in.
 * Signing up again updates only the answers given this time and returns the same response, so the
 * endpoint never reveals whether an email is already on the list.
 */
export async function joinWaitlist(body: JoinWaitlistBody): Promise<JoinWaitlistResult> {
  // Bots fill the hidden honeypot field: pretend success, store nothing.
  if (body.website && body.website.trim() !== '') {
    logger.info('Waitlist honeypot triggered; sign-up ignored');
    return { joined: true };
  }

  const row: Record<string, unknown> = { email: body.email, pincode: body.pincode, source: 'coming_soon' };
  if (body.childStage) row.child_stage = body.childStage;
  if (body.interestedFeatures?.length) row.interested_features = body.interestedFeatures;

  const { error } = await supabaseAdmin.from('launch_waitlist').upsert(row, { onConflict: 'email' });

  if (error) {
    // Table or column not created yet (migrations 20261206000027 / 20261207000028 / 20261208000029 not applied).
    if (error.code === '42P01' || error.code === 'PGRST205' || error.code === 'PGRST204' || error.code === '42703') {
      logger.error({ err: error }, 'launch_waitlist is missing; apply migrations 20261206000027, 20261207000028 and 20261208000029');
      throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Sign-ups open very soon. Please try again in a little while.');
    }
    throw ApiError.fromSupabase(error, 'Could not add you to the list. Please try again.');
  }
  return { joined: true };
}
