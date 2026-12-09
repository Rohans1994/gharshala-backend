/**
 * Activity provider identity verification documents (Government ID proof).
 *
 * Mirrors tutor KYC: files live in the private bucket `env.SUPABASE_PROVIDER_DOCS_BUCKET`,
 * metadata in `public.activity_provider_verification_documents` (one row per provider +
 * category). Uploading or removing a document resets the listing's verification status so
 * the admin must review it again before the Verified tick is shown to parents.
 */
import crypto from 'node:crypto';
import { env } from '../../config/env';
import type { VerifiedAccessToken } from '../../lib/jwt';
import { logger } from '../../lib/logger';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  MIME_TO_EXT,
  TUTOR_DOC_MAX_BYTES as DOC_MAX_BYTES,
  matchesAllowedMagicBytes,
} from '../tutors/tutor-documents.service';
import type { ProviderDocumentCategory, ProviderUploadDocumentQuery } from './activities.schemas';

const TABLE = 'activity_provider_verification_documents';
const ALLOWED_ID_PROOF_TYPES = new Set(['Aadhaar Card', 'Driving License', 'Passport', 'PAN Card', 'Voter ID Card']);

const bucket = () => env.SUPABASE_PROVIDER_DOCS_BUCKET;
type Row = Record<string, unknown>;

export interface ProviderVerificationDocumentDto {
  id: string;
  providerAccountId: string;
  providerKey: string;
  documentCategory: ProviderDocumentCategory;
  documentType: string;
  originalFileName: string;
  mimeType: string;
  fileSizeBytes: number;
  verificationStatus: 'pending' | 'verified' | 'rejected';
  adminNotes: string | null;
  uploadedAt: string;
  verifiedAt: string | null;
}

function mapDocRow(row: Row): ProviderVerificationDocumentDto {
  const status = String(row.verification_status || 'pending');
  return {
    id: String(row.id),
    providerAccountId: String(row.provider_account_id),
    providerKey: String(row.provider_key ?? ''),
    documentCategory: 'id_proof',
    documentType: String(row.document_type ?? ''),
    originalFileName: String(row.original_file_name || 'document'),
    mimeType: String(row.mime_type || 'application/octet-stream'),
    fileSizeBytes: Number(row.file_size_bytes ?? 0),
    verificationStatus: status === 'verified' || status === 'rejected' ? status : 'pending',
    adminNotes: row.admin_notes ? String(row.admin_notes) : null,
    uploadedAt: String(row.uploaded_at ?? new Date().toISOString()),
    verifiedAt: row.verified_at ? String(row.verified_at) : null,
  };
}

function providerIdentity(auth: VerifiedAccessToken): { accountId: string; providerKey: string } {
  return { accountId: auth.sub, providerKey: auth.key || auth.sub };
}

/** Resets the listing's admin verification (Verified tick) after the documents change. */
async function resetProviderVerification(accountId: string, status: 'pending' | 'unverified') {
  const { error } = await supabaseAdmin
    .from('activity_provider_accounts')
    .update({ verification_status: status, admin_verified_at: null, updated_at: new Date().toISOString() })
    .eq('id', accountId);
  if (error) throw ApiError.fromSupabase(error, 'Could not update your verification status.');
}

export async function listDocuments(auth: VerifiedAccessToken): Promise<ProviderVerificationDocumentDto[]> {
  const { accountId } = providerIdentity(auth);
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select('*')
    .eq('provider_account_id', accountId)
    .order('uploaded_at', { ascending: false });
  if (error) throw ApiError.fromSupabase(error, 'Failed to fetch verification documents.');
  return ((data ?? []) as Row[]).map(mapDocRow);
}

export async function uploadDocument(
  auth: VerifiedAccessToken,
  params: { query: ProviderUploadDocumentQuery; contentType: string | undefined; body: unknown }
): Promise<ProviderVerificationDocumentDto> {
  const { accountId, providerKey } = providerIdentity(auth);
  const { category, documentType } = params.query;

  if (!documentType || !ALLOWED_ID_PROOF_TYPES.has(documentType)) {
    throw ApiError.badRequest('Please select a valid identification document type first.');
  }

  const mimeType = String(params.contentType || '').split(';')[0].trim().toLowerCase();
  const ext = MIME_TO_EXT[mimeType];
  if (!ext) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported file type. Only JPEG, PNG, WebP, or PDF files are allowed.');
  }

  const fileBuffer = Buffer.isBuffer(params.body) ? params.body : Buffer.alloc(0);
  if (fileBuffer.length <= 0 || fileBuffer.length > DOC_MAX_BYTES) {
    throw ApiError.badRequest('File size must be between 1 byte and 5 MB.');
  }
  if (!matchesAllowedMagicBytes(fileBuffer, mimeType)) {
    throw ApiError.badRequest('File content does not match the declared image or PDF format.');
  }

  const safeKey = providerKey.replace(/[^a-zA-Z0-9_-]/g, '') || accountId;
  const cleanFileName =
    params.query.fileName
      .replace(/[/\\]/g, '_')
      .replace(/[^a-zA-Z0-9._ -]/g, '_')
      .trim()
      .slice(0, 200) || `${category}.${ext}`;
  const storagePath = `${safeKey}/${category}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;

  const { data: existingDoc, error: existingErr } = await supabaseAdmin
    .from(TABLE)
    .select('id, storage_path')
    .eq('provider_account_id', accountId)
    .eq('document_category', category)
    .limit(1)
    .maybeSingle();
  if (existingErr) throw ApiError.fromSupabase(existingErr, 'Could not load existing verification document.');
  const oldStoragePath = existingDoc?.storage_path ? String(existingDoc.storage_path).trim() : null;

  const uploadOptions = { contentType: mimeType, cacheControl: '3600', upsert: false };
  let upload = await supabaseAdmin.storage.from(bucket()).upload(storagePath, fileBuffer, uploadOptions);
  if (upload.error && String(upload.error.message || '').toLowerCase().includes('not found')) {
    await supabaseAdmin.storage.createBucket(bucket(), {
      public: false,
      fileSizeLimit: DOC_MAX_BYTES,
      allowedMimeTypes: ALLOWED_DOCUMENT_MIME_TYPES,
    });
    upload = await supabaseAdmin.storage.from(bucket()).upload(storagePath, fileBuffer, uploadOptions);
  }
  if (upload.error) throw ApiError.upstream('Could not upload your document. Please try again.', upload.error);

  const nowIso = new Date().toISOString();
  const { data: savedRow, error: upsertErr } = await supabaseAdmin
    .from(TABLE)
    .upsert(
      {
        provider_account_id: accountId,
        provider_key: providerKey,
        document_category: category,
        document_type: documentType,
        bucket_id: bucket(),
        storage_path: storagePath,
        original_file_name: cleanFileName,
        mime_type: mimeType,
        file_size_bytes: fileBuffer.length,
        verification_status: 'pending',
        admin_notes: null,
        uploaded_at: nowIso,
        verified_at: null,
        updated_at: nowIso,
      },
      { onConflict: 'provider_account_id,document_category' }
    )
    .select('*')
    .single();
  if (upsertErr || !savedRow) {
    await supabaseAdmin.storage.from(bucket()).remove([storagePath]);
    throw ApiError.fromSupabase(upsertErr, 'Failed to save verification document record.');
  }

  await resetProviderVerification(accountId, 'pending');

  if (oldStoragePath && oldStoragePath !== storagePath) {
    const { error: rmErr } = await supabaseAdmin.storage.from(bucket()).remove([oldStoragePath]);
    if (rmErr) logger.warn({ err: rmErr }, '[provider-docs] could not remove superseded storage object');
  }

  return mapDocRow(savedRow as Row);
}

export async function removeDocument(auth: VerifiedAccessToken, category: ProviderDocumentCategory): Promise<void> {
  const { accountId } = providerIdentity(auth);

  const { data: rows, error: fetchErr } = await supabaseAdmin
    .from(TABLE)
    .select('id, storage_path')
    .eq('provider_account_id', accountId)
    .eq('document_category', category);
  if (fetchErr) throw ApiError.fromSupabase(fetchErr, 'Could not load verification document.');

  const pathsToRemove = ((rows ?? []) as Row[])
    .map((r) => String(r.storage_path || '').trim())
    .filter((p) => Boolean(p) && !p.includes('..') && !p.startsWith('/'));

  const { error: delErr } = await supabaseAdmin
    .from(TABLE)
    .delete()
    .eq('provider_account_id', accountId)
    .eq('document_category', category);
  if (delErr) throw ApiError.fromSupabase(delErr, 'Failed to remove verification document.');

  await resetProviderVerification(accountId, 'unverified');

  if (pathsToRemove.length > 0) {
    const { error: rmErr } = await supabaseAdmin.storage.from(bucket()).remove(pathsToRemove);
    if (rmErr) logger.warn({ err: rmErr }, '[provider-docs] could not remove deleted storage object');
  }
}
