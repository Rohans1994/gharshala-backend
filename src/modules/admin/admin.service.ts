/**
 * Admin portal business logic: bootstrap, login/logout, verification, moderation,
 * notifications and private verification-document access.
 *
 * Every mutating admin action goes through the SECURITY DEFINER `admin_*` RPCs from
 * migration 22, which re-validate the admin DB session (`p_session_token` = JWT `sid`).
 * The large dashboard aggregation lives in `admin-snapshot.service.ts`.
 */
import { env } from '../../config/env';
import { signAccessToken, type VerifiedAccessToken } from '../../lib/jwt';
import { logger } from '../../lib/logger';
import { supabaseAdmin } from '../../lib/supabase';
import { revokeAccessToken } from '../../middleware/authenticate';
import { ApiError } from '../../utils/ApiError';
import { safeEqual } from '../../utils/crypto';
import type {
  BootstrapBody,
  CreateNotificationBody,
  EntityStatusBody,
  EntityStatusParams,
  LoginBody,
  VerifyProviderBody,
  VerifyTutorBody,
  ProviderDocumentParams,
  ReviewProviderDocumentBody,
  ParentDocumentParams,
  ReviewParentDocumentBody,
  VerifyParentBody,
} from './admin.schemas';

export interface AdminSessionDto {
  adminId: string;
  fullName: string;
  email: string;
  role: string;
  /** Backend-issued JWT (the raw DB session token is embedded as `sid`, never returned). */
  sessionToken: string;
  expiresAt: string;
  source: 'supabase';
}

export interface AdminNotificationDto {
  id: string;
  recipientRole: string;
  targetScope: string;
  targetEntityId: string | null;
  targetEntityLabel: string | null;
  title: string;
  message: string;
  priority: string;
  createdByName: string;
  createdAt: string;
  readCount: number;
}

function requireSid(auth: VerifiedAccessToken): string {
  if (!auth.sid) throw ApiError.tokenExpired();
  return auth.sid;
}

/** Converts a `verify_admin_login` / `bootstrap_first_admin_account` row into a session + JWT. */
function issueAdminSession(row: Record<string, unknown>, defaultRole: string): AdminSessionDto {
  const adminId = String(row.admin_id ?? '');
  const rawSessionToken = String(row.session_token ?? '');
  if (!adminId || !rawSessionToken) {
    throw ApiError.internal('Admin session could not be created.');
  }
  const fullName = String(row.full_name ?? '');
  const email = String(row.email ?? '').toLowerCase();
  const role = String(row.role || defaultRole);

  const { token, expiresAt } = signAccessToken({
    sub: adminId,
    role: 'admin',
    email,
    name: fullName,
    sid: rawSessionToken,
    adminRole: role,
  });

  return { adminId, fullName, email, role, sessionToken: token, expiresAt, source: 'supabase' };
}

function firstRow(data: unknown): Record<string, unknown> | null {
  if (Array.isArray(data)) return (data[0] as Record<string, unknown>) ?? null;
  if (data && typeof data === 'object') return data as Record<string, unknown>;
  return null;
}

// ---------------------------------------------------------------------------
// Bootstrap & auth
// ---------------------------------------------------------------------------

export async function getBootstrapStatus() {
  const { data, error } = await supabaseAdmin.rpc('admin_has_any_account');
  if (error) throw ApiError.fromSupabase(error, 'Could not check admin setup status.');
  return {
    hasAnyAdmin: Boolean(data),
    requiresPasscode: Boolean(env.ADMIN_BOOTSTRAP_PASSCODE),
    source: 'supabase' as const,
  };
}

export async function bootstrapFirstAdmin(body: BootstrapBody): Promise<AdminSessionDto> {
  const expectedPasscode = env.ADMIN_BOOTSTRAP_PASSCODE;
  if (expectedPasscode && !safeEqual(body.bootstrapPasscode, expectedPasscode)) {
    throw ApiError.forbidden(
      'Invalid admin setup passcode. Check ADMIN_BOOTSTRAP_PASSCODE on the server.'
    );
  }

  const { data, error } = await supabaseAdmin.rpc('bootstrap_first_admin_account', {
    p_full_name: body.fullName,
    p_email: body.email,
    p_raw_password: body.password,
  });
  if (error) {
    if (error.code === 'P0001' && /already been configured/i.test(error.message ?? '')) {
      throw ApiError.conflict(error.message);
    }
    throw ApiError.fromSupabase(error, 'Could not create initial admin account.');
  }
  const row = firstRow(data);
  if (!row) throw ApiError.internal('Could not create initial admin account.');
  return issueAdminSession(row, 'super_admin');
}

export async function loginAdmin(body: LoginBody): Promise<AdminSessionDto> {
  const { data, error } = await supabaseAdmin.rpc('verify_admin_login', {
    p_email: body.email,
    p_raw_password: body.password,
  });
  if (error) {
    if (error.code === 'P0001') {
      throw ApiError.unauthorized(error.message || 'Invalid admin email or password.');
    }
    throw ApiError.fromSupabase(error, 'Unable to sign in right now.');
  }
  const row = firstRow(data);
  if (!row) throw ApiError.unauthorized('Invalid admin email or password.');
  return issueAdminSession(row, 'admin');
}

export async function signOutAdmin(auth: VerifiedAccessToken): Promise<void> {
  revokeAccessToken(auth);
  if (!auth.sid) return;
  const { error } = await supabaseAdmin.rpc('sign_out_admin_session', {
    p_session_token: auth.sid,
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not sign out admin session.');
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

export async function verifyTutor(auth: VerifiedAccessToken, body: VerifyTutorBody) {
  const { data, error } = await supabaseAdmin.rpc('admin_verify_tutor', {
    p_session_token: requireSid(auth),
    p_tutor_account_id: body.tutorAccountId,
    p_tutor_key: body.tutorKey || null,
    p_verified: body.verified,
    p_notes: body.notes,
    p_document_id: body.documentId,
    p_document_status: body.documentStatus,
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not update tutor verification.');
  const result = firstRow(data) ?? {};
  return {
    tutorKey: String(result.tutorKey ?? body.tutorKey ?? ''),
    adminVerifiedCredentials: Boolean(result.adminVerifiedCredentials ?? body.verified),
    kycVerificationStatus: String(result.kycVerificationStatus ?? ''),
  };
}

export async function verifyActivityProvider(
  auth: VerifiedAccessToken,
  providerId: string,
  body: VerifyProviderBody
) {
  const { data, error } = await supabaseAdmin.rpc('admin_verify_activity_provider', {
    p_session_token: requireSid(auth),
    p_provider_id: providerId,
    p_verified: body.verified,
    p_notes: body.notes,
  });
  if (error) {
    if (error.code === 'P0001' && /not found/i.test(error.message ?? '')) {
      throw ApiError.notFound(error.message);
    }
    throw ApiError.fromSupabase(error, 'Could not update activity provider verification.');
  }
  const result = firstRow(data) ?? {};
  return {
    providerId,
    verificationStatus: String(result.verificationStatus ?? (body.verified ? 'verified' : 'unverified')),
  };
}

/**
 * Marks a parent account verified (or revokes it). Verified parents can join neighbourhood
 * circles; the admin route is already restricted to signed-in admins.
 */
export async function verifyParent(parentId: string, body: VerifyParentBody) {
  const nowIso = new Date().toISOString();
  const status = body.verified ? 'verified' : 'unverified';
  const { data, error } = await supabaseAdmin
    .from('users')
    .update({
      verification_status: status,
      admin_verified_at: body.verified ? nowIso : null,
      verification_notes: body.notes ?? null,
      updated_at: nowIso,
    })
    .eq('id', parentId)
    .select('id')
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not update parent verification.');
  if (!data) throw ApiError.notFound('Parent not found.');
  return { parentId, verificationStatus: status };
}

/**
 * Approves / rejects a parent's Government ID. Approving verifies the parent account;
 * rejecting marks it 'rejected' so the parent can upload a replacement.
 */
export async function reviewParentDocument(params: ParentDocumentParams, body: ReviewParentDocumentBody) {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from('parent_verification_documents')
    .update({
      verification_status: body.status,
      admin_notes: body.notes ?? null,
      verified_at: body.status === 'verified' ? nowIso : null,
      updated_at: nowIso,
    })
    .eq('id', params.documentId)
    .eq('parent_id', params.parentId)
    .select('id')
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not update the verification document.');
  if (!data) throw ApiError.notFound('Verification document not found for this parent.');

  const accountStatus = body.status === 'verified' ? 'verified' : 'rejected';
  const { error: userErr } = await supabaseAdmin
    .from('users')
    .update({
      verification_status: accountStatus,
      admin_verified_at: body.status === 'verified' ? nowIso : null,
      verification_notes: body.notes ?? null,
      updated_at: nowIso,
    })
    .eq('id', params.parentId);
  if (userErr) throw ApiError.fromSupabase(userErr, 'Could not update parent verification.');

  return {
    parentId: params.parentId,
    verificationStatus: accountStatus,
    documentId: params.documentId,
    documentStatus: body.status,
  };
}

/**
 * Approves / rejects an activity provider's identity document. Approving also marks the
 * provider Verified (the tick on parent activity cards); rejecting removes the tick.
 */
export async function reviewActivityProviderDocument(
  auth: VerifiedAccessToken,
  params: ProviderDocumentParams,
  body: ReviewProviderDocumentBody
) {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from('activity_provider_verification_documents')
    .update({
      verification_status: body.status,
      admin_notes: body.notes ?? null,
      verified_at: body.status === 'verified' ? nowIso : null,
      updated_at: nowIso,
    })
    .eq('id', params.documentId)
    .eq('provider_account_id', params.providerId)
    .select('id')
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not update the verification document.');
  if (!data) throw ApiError.notFound('Verification document not found for this activity provider.');

  const result = await verifyActivityProvider(auth, params.providerId, {
    verified: body.status === 'verified',
    notes: body.notes,
  });
  return { ...result, documentId: params.documentId, documentStatus: body.status };
}

// ---------------------------------------------------------------------------
// Moderation (block / unblock / soft delete / restore)
// ---------------------------------------------------------------------------

export async function setEntityStatus(
  auth: VerifiedAccessToken,
  params: EntityStatusParams,
  body: EntityStatusBody
) {
  const { error } = await supabaseAdmin.rpc('admin_set_entity_status', {
    p_session_token: requireSid(auth),
    p_entity_type: params.entityType,
    p_entity_id: params.entityId,
    p_action: body.action,
    p_reason: body.reason,
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not update account status.');
  // Portal sessions of blocked / deleted tutors & providers are revoked in the DB (session hash
  // cleared); parents are rejected by the auth middleware's is_blocked / deleted_at check. Both
  // take effect once the middleware's short session cache (AUTH_SESSION_CACHE_TTL_SECONDS) expires.
  return { entityType: params.entityType, entityId: params.entityId, action: body.action };
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

function mapNotification(row: Record<string, unknown>): AdminNotificationDto {
  return {
    id: String(row.id),
    recipientRole: String(row.recipientRole ?? 'all'),
    targetScope: String(row.targetScope ?? 'all'),
    targetEntityId: row.targetEntityId ? String(row.targetEntityId) : null,
    targetEntityLabel: row.targetEntityLabel ? String(row.targetEntityLabel) : null,
    title: String(row.title ?? ''),
    message: String(row.message ?? ''),
    priority: String(row.priority ?? 'info'),
    createdByName: String(row.createdByName || 'GharShalaHub Admin'),
    createdAt: String(row.createdAt ?? new Date().toISOString()),
    readCount: Number(row.readCount ?? 0),
  };
}

export async function createNotification(
  auth: VerifiedAccessToken,
  body: CreateNotificationBody
): Promise<AdminNotificationDto> {
  const specific = body.targetScope === 'specific';
  const { data, error } = await supabaseAdmin.rpc('admin_create_notification', {
    p_session_token: requireSid(auth),
    p_recipient_role: body.recipientRole,
    p_target_scope: body.targetScope,
    p_target_entity_id: specific ? body.targetEntityId : null,
    p_target_entity_label: specific ? body.targetEntityLabel : null,
    p_title: body.title,
    p_message: body.message,
    p_priority: body.priority,
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not publish notification.');
  const row = firstRow(data);
  if (!row) throw ApiError.internal('Could not publish notification.');
  return mapNotification(row);
}

export async function deleteNotification(auth: VerifiedAccessToken, notificationId: string) {
  const { data, error } = await supabaseAdmin.rpc('admin_delete_notification', {
    p_session_token: requireSid(auth),
    p_notification_id: notificationId,
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not remove notification.');
  if (data !== true) throw ApiError.notFound('Notification not found.');
}

// ---------------------------------------------------------------------------
// Private tutor verification documents
// ---------------------------------------------------------------------------

const ALLOWED_DOC_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const SIGNED_URL_TTL_SECONDS = 120;

interface VerificationDocRow {
  bucket: string;
  storagePath: string;
  fileName: string;
  mimeType: string;
}

/** Looks up a KYC document in the tutor, activity provider and parent tables. */
async function loadVerificationDoc(documentId: string): Promise<VerificationDocRow> {
  const sources = [
    { table: 'tutor_verification_documents', bucket: env.SUPABASE_TUTOR_DOCS_BUCKET },
    { table: 'activity_provider_verification_documents', bucket: env.SUPABASE_PROVIDER_DOCS_BUCKET },
    { table: 'parent_verification_documents', bucket: env.SUPABASE_PARENT_DOCS_BUCKET },
  ];
  let data: Record<string, unknown> | null = null;
  let expectedBucket = '';
  for (const source of sources) {
    const res = await supabaseAdmin
      .from(source.table)
      .select('id, bucket_id, storage_path, original_file_name, mime_type')
      .eq('id', documentId)
      .maybeSingle();
    // A newer table may not exist yet (migration pending): treat it as "not in this table".
    if (res.error && (res.error.code === '42P01' || res.error.code === 'PGRST205')) continue;
    if (res.error) throw ApiError.fromSupabase(res.error, 'Could not load verification document.');
    if (res.data) {
      data = res.data as Record<string, unknown>;
      expectedBucket = source.bucket;
      break;
    }
  }
  if (!data?.storage_path) throw ApiError.notFound('Verification document not found.');

  const bucket = String(data.bucket_id || expectedBucket);
  if (bucket !== expectedBucket) {
    throw ApiError.forbidden('Unauthorized storage bucket.');
  }

  const storagePath = String(data.storage_path).trim();
  if (!storagePath || storagePath.includes('..') || storagePath.startsWith('/')) {
    throw ApiError.badRequest('Invalid verification document path.');
  }

  return {
    bucket,
    storagePath,
    fileName: String(data.original_file_name || 'document'),
    mimeType: String(data.mime_type || 'application/octet-stream'),
  };
}

export async function getVerificationDocPreviewUrl(documentId: string) {
  const doc = await loadVerificationDoc(documentId);
  const { data, error } = await supabaseAdmin.storage
    .from(doc.bucket)
    .createSignedUrl(doc.storagePath, SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) {
    logger.error({ err: error, documentId }, 'admin doc preview: signed URL failed');
    throw ApiError.internal('Could not generate signed preview link.');
  }
  return {
    signedUrl: data.signedUrl,
    fileName: doc.fileName,
    mimeType: doc.mimeType,
    expiresInSeconds: SIGNED_URL_TTL_SECONDS,
  };
}

export async function getVerificationDocFile(documentId: string) {
  const doc = await loadVerificationDoc(documentId);
  const rawMime = doc.mimeType.trim().toLowerCase();
  const mimeType = ALLOWED_DOC_MIMES.has(rawMime) ? rawMime : 'application/octet-stream';

  const { data, error } = await supabaseAdmin.storage.from(doc.bucket).download(doc.storagePath);
  if (error || !data) {
    logger.warn({ err: error, documentId }, 'admin doc file: storage download failed');
    throw ApiError.notFound('Document file could not be downloaded from storage.');
  }

  const buffer = Buffer.from(await data.arrayBuffer());
  const safeName = doc.fileName.replace(/[\r\n"\\]/g, '_').slice(0, 200);
  const asciiName = safeName.replace(/[^a-zA-Z0-9._ -]/g, '_') || 'document';

  return { buffer, mimeType, fileName: safeName, asciiName };
}
