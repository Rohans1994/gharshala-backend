/**
 * Parent identity verification documents (Government ID proof).
 *
 * Mirrors activity provider / tutor KYC: files live in the private bucket
 * `env.SUPABASE_PARENT_DOCS_BUCKET`, metadata in `public.parent_verification_documents` (one row
 * per parent + category). Uploading a document sets the parent's `users.verification_status` to
 * 'pending' so an admin reviews it; removing it sets 'unverified'.
 */
import crypto from 'node:crypto';
import { env } from '../../config/env';
import { logger } from '../../lib/logger';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  MIME_TO_EXT,
  TUTOR_DOC_MAX_BYTES as DOC_MAX_BYTES,
  matchesAllowedMagicBytes,
} from '../tutors/tutor-documents.service';
import type { ParentDocumentCategory, ParentUploadDocumentQuery } from './parents.schemas';

const TABLE = 'parent_verification_documents';
export const PARENT_ID_PROOF_TYPES = new Set(['Aadhaar Card', 'Driving License', 'Passport', 'PAN Card', 'Voter ID Card']);

const bucket = () => env.SUPABASE_PARENT_DOCS_BUCKET;
type Row = Record<string, unknown>;

export type ParentVerificationStatus = 'unverified' | 'pending' | 'verified' | 'rejected';

export interface ParentVerificationDocumentDto {
  id: string;
  parentId: string;
  documentCategory: ParentDocumentCategory;
  documentType: string;
  originalFileName: string;
  mimeType: string;
  fileSizeBytes: number;
  verificationStatus: 'pending' | 'verified' | 'rejected';
  adminNotes: string | null;
  uploadedAt: string;
  verifiedAt: string | null;
}

export interface ParentVerificationDto {
  /** Overall account status (users.verification_status). */
  verificationStatus: ParentVerificationStatus;
  verificationNotes: string | null;
  verifiedAt: string | null;
  documents: ParentVerificationDocumentDto[];
}

export function mapParentDocRow(row: Row): ParentVerificationDocumentDto {
  const status = String(row.verification_status || 'pending');
  return {
    id: String(row.id),
    parentId: String(row.parent_id),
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

export function normaliseParentStatus(value: unknown): ParentVerificationStatus {
  const v = String(value || 'unverified');
  return v === 'pending' || v === 'verified' || v === 'rejected' ? v : 'unverified';
}

/** Sends the account back for review after the documents change. */
async function setParentStatus(parentId: string, status: 'pending' | 'unverified') {
  const { error } = await supabaseAdmin
    .from('users')
    .update({
      verification_status: status,
      admin_verified_at: null,
      verification_notes: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', parentId);
  if (error) throw ApiError.fromSupabase(error, 'Could not update your verification status.');
}

export async function getVerification(parentId: string): Promise<ParentVerificationDto> {
  const [userRes, docsRes] = await Promise.all([
    supabaseAdmin
      .from('users')
      .select('verification_status, verification_notes, admin_verified_at')
      .eq('id', parentId)
      .maybeSingle(),
    supabaseAdmin.from(TABLE).select('*').eq('parent_id', parentId).order('uploaded_at', { ascending: false }),
  ]);
  if (userRes.error) throw ApiError.fromSupabase(userRes.error, 'Could not load your verification status.');
  if (docsRes.error) throw ApiError.fromSupabase(docsRes.error, 'Failed to fetch verification documents.');
  const user = (userRes.data ?? {}) as Row;
  return {
    verificationStatus: normaliseParentStatus(user.verification_status),
    verificationNotes: user.verification_notes ? String(user.verification_notes) : null,
    verifiedAt: user.admin_verified_at ? String(user.admin_verified_at) : null,
    documents: ((docsRes.data ?? []) as Row[]).map(mapParentDocRow),
  };
}

export async function uploadDocument(
  parentId: string,
  params: { query: ParentUploadDocumentQuery; contentType: string | undefined; body: unknown }
): Promise<ParentVerificationDto> {
  const { category, documentType } = params.query;

  if (!documentType || !PARENT_ID_PROOF_TYPES.has(documentType)) {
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

  const cleanFileName =
    params.query.fileName
      .replace(/[/\\]/g, '_')
      .replace(/[^a-zA-Z0-9._ -]/g, '_')
      .trim()
      .slice(0, 200) || `${category}.${ext}`;
  const storagePath = `${parentId}/${category}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;

  const { data: existingDoc, error: existingErr } = await supabaseAdmin
    .from(TABLE)
    .select('id, storage_path')
    .eq('parent_id', parentId)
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
  const { error: upsertErr } = await supabaseAdmin
    .from(TABLE)
    .upsert(
      {
        parent_id: parentId,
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
      { onConflict: 'parent_id,document_category' }
    )
    .select('id')
    .single();
  if (upsertErr) {
    await supabaseAdmin.storage.from(bucket()).remove([storagePath]);
    throw ApiError.fromSupabase(upsertErr, 'Failed to save verification document record.');
  }

  await setParentStatus(parentId, 'pending');

  if (oldStoragePath && oldStoragePath !== storagePath) {
    const { error: rmErr } = await supabaseAdmin.storage.from(bucket()).remove([oldStoragePath]);
    if (rmErr) logger.warn({ err: rmErr }, '[parent-docs] could not remove superseded storage object');
  }

  return getVerification(parentId);
}

export async function removeDocument(parentId: string, category: ParentDocumentCategory): Promise<void> {
  const { data: rows, error: fetchErr } = await supabaseAdmin
    .from(TABLE)
    .select('id, storage_path')
    .eq('parent_id', parentId)
    .eq('document_category', category);
  if (fetchErr) throw ApiError.fromSupabase(fetchErr, 'Could not load verification document.');

  const pathsToRemove = ((rows ?? []) as Row[])
    .map((r) => String(r.storage_path || '').trim())
    .filter((p) => Boolean(p) && !p.includes('..') && !p.startsWith('/'));

  const { error: delErr } = await supabaseAdmin
    .from(TABLE)
    .delete()
    .eq('parent_id', parentId)
    .eq('document_category', category);
  if (delErr) throw ApiError.fromSupabase(delErr, 'Failed to remove verification document.');

  await setParentStatus(parentId, 'unverified');

  if (pathsToRemove.length > 0) {
    const { error: rmErr } = await supabaseAdmin.storage.from(bucket()).remove(pathsToRemove);
    if (rmErr) logger.warn({ err: rmErr }, '[parent-docs] could not remove deleted storage object');
  }
}
