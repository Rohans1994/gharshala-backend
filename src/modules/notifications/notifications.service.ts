/**
 * Recipient-side admin notifications (parents, tutors, activity providers).
 *
 * SECURITY: the recipient identity is derived exclusively from the verified access token.
 * It mirrors the ids admins target from the snapshot (`targetEntityId`):
 *   parent            -> entity = users.id (sub)
 *   tutor             -> entity = tutor_accounts.id (sub), secondary = tutor_key (key)
 *   activity_provider -> entity = activity_provider_accounts.id (sub), secondary = provider_key (key)
 * Read receipts are keyed on the primary entity id.
 */
import type { VerifiedAccessToken } from '../../lib/jwt';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';

export type RecipientRole = 'parent' | 'tutor' | 'activity_provider';

export interface RecipientNotificationDto {
  id: string;
  recipientRole: string;
  targetScope: string;
  targetEntityId: string | null;
  title: string;
  message: string;
  priority: string;
  createdByName: string;
  createdAt: string;
  isRead: boolean;
}

interface RecipientIdentity {
  role: RecipientRole;
  entityId: string;
  secondaryId: string | null;
}

function resolveRecipient(auth: VerifiedAccessToken): RecipientIdentity {
  if (auth.role === 'parent') {
    return { role: 'parent', entityId: auth.sub, secondaryId: null };
  }
  if (auth.role === 'tutor' || auth.role === 'activity_provider') {
    return { role: auth.role, entityId: auth.sub, secondaryId: auth.key?.trim() || null };
  }
  throw ApiError.forbidden();
}

export async function listMyNotifications(auth: VerifiedAccessToken): Promise<RecipientNotificationDto[]> {
  const who = resolveRecipient(auth);
  const { data, error } = await supabaseAdmin.rpc('fetch_notifications_for_recipient', {
    p_role: who.role,
    p_entity_id: who.entityId,
    p_secondary_id: who.secondaryId,
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not load notifications.');
  if (!Array.isArray(data)) return [];

  return (data as Record<string, unknown>[]).map((row) => ({
    id: String(row.id),
    recipientRole: String(row.recipient_role || 'all'),
    targetScope: String(row.target_scope || 'all'),
    targetEntityId: row.target_entity_id ? String(row.target_entity_id) : null,
    title: String(row.title ?? ''),
    message: String(row.message ?? ''),
    priority: String(row.priority || 'info'),
    createdByName: String(row.created_by_name || 'GharShalaHub Admin'),
    createdAt: String(row.created_at ?? new Date().toISOString()),
    isRead: Boolean(row.is_read),
  }));
}

/**
 * Records a read receipt. Only notifications actually visible to the caller can be marked,
 * so a recipient cannot inflate read counts of notifications addressed to someone else.
 */
export async function markNotificationRead(auth: VerifiedAccessToken, notificationId: string): Promise<void> {
  const who = resolveRecipient(auth);
  const visible = await listMyNotifications(auth);
  if (!visible.some((n) => n.id === notificationId)) {
    throw ApiError.notFound('Notification not found.');
  }

  const { error } = await supabaseAdmin.rpc('mark_admin_notification_read', {
    p_notification_id: notificationId,
    p_role: who.role,
    p_entity_id: who.entityId,
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not mark notification as read.');
}
