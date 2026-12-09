/**
 * Tutor KYC verification documents (Degree Certificate & Government ID proof).
 *
 * Files live in the private Supabase Storage bucket `env.SUPABASE_TUTOR_DOCS_BUCKET`;
 * metadata lives in `public.tutor_verification_documents` (one row per tutor + category).
 * All storage mutations go through the official Storage API (never direct SQL on
 * `storage.objects`) so superseded / removed files are cleaned up reliably.
 */
import crypto from 'node:crypto';
import { env } from '../../config/env';
import type { VerifiedAccessToken } from '../../lib/jwt';
import { logger } from '../../lib/logger';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { mapVerificationDocRow, type TutorVerificationDocumentDto } from './tutors.mappers';
import type { DocumentCategory, UploadDocumentQuery } from './tutors.schemas';

export const TUTOR_DOC_MAX_BYTES = 5 * 1024 * 1024;

export const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export const ALLOWED_DOCUMENT_MIME_TYPES = Object.keys(MIME_TO_EXT);

const ALLOWED_ID_PROOF_TYPES = new Set([
  'Aadhaar Card',
  'Driving License',
  'Passport',
  'PAN Card',
  'Voter ID Card',
]);

const bucket = () => env.SUPABASE_TUTOR_DOCS_BUCKET;

/** Verifies the file signature matches the declared MIME type (prevents disguised uploads). */
export function matchesAllowedMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (!buf || buf.length < 4) return false;
  switch (mimeType) {
    case 'image/jpeg':
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case 'image/png':
      return (
        buf.length >= 8 &&
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47 &&
        buf[4] === 0x0d &&
        buf[5] === 0x0a &&
        buf[6] === 0x1a &&
        buf[7] === 0x0a
      );
    case 'image/webp':
      return (
        buf.length >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'application/pdf':
      return buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-';
    default:
      return false;
  }
}

function tutorIdentity(auth: VerifiedAccessToken): { accountId: string; tutorKey: string } {
  if (!auth.key) throw ApiError.tokenExpired();
  return { accountId: auth.sub, tutorKey: auth.key };
}

export async function listDocuments(auth: VerifiedAccessToken): Promise<TutorVerificationDocumentDto[]> {
  const { accountId } = tutorIdentity(auth);
  const { data, error } = await supabaseAdmin
    .from('tutor_verification_documents')
    .select('*')
    .eq('tutor_account_id', accountId)
    .order('uploaded_at', { ascending: false });
  if (error) throw ApiError.fromSupabase(error, 'Failed to fetch tutor verification documents.');
  return (data ?? []).map(mapVerificationDocRow);
}

export async function uploadDocument(
  auth: VerifiedAccessToken,
  params: { query: UploadDocumentQuery; contentType: string | undefined; body: unknown }
): Promise<TutorVerificationDocumentDto> {
  const { accountId, tutorKey } = tutorIdentity(auth);
  const { category, documentType } = params.query;

  if (!documentType) {
    throw ApiError.badRequest(
      category === 'id_proof'
        ? 'Please select a valid identification document type first.'
        : 'Please choose your qualification/degree before uploading the certificate.'
    );
  }
  if (category === 'id_proof' && !ALLOWED_ID_PROOF_TYPES.has(documentType)) {
    throw ApiError.badRequest('Invalid identification document type.');
  }

  const mimeType = String(params.contentType || '').split(';')[0].trim().toLowerCase();
  const ext = MIME_TO_EXT[mimeType];
  if (!ext) {
    throw new ApiError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Unsupported file type. Only JPEG, PNG, WebP, or PDF files are allowed.'
    );
  }

  const fileBuffer = Buffer.isBuffer(params.body) ? params.body : Buffer.alloc(0);
  if (fileBuffer.length <= 0 || fileBuffer.length > TUTOR_DOC_MAX_BYTES) {
    throw ApiError.badRequest('File size must be between 1 byte and 5 MB.');
  }
  if (!matchesAllowedMagicBytes(fileBuffer, mimeType)) {
    throw ApiError.badRequest('File content does not match the declared image or PDF format.');
  }

  const safeTutorKey = tutorKey.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeTutorKey) throw ApiError.badRequest('Invalid tutor account key.');

  const cleanFileName =
    params.query.fileName
      .replace(/[/\\]/g, '_')
      .replace(/[^a-zA-Z0-9._ -]/g, '_')
      .trim()
      .slice(0, 200) || `${category}.${ext}`;

  const storagePath = `${safeTutorKey}/${category}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;

  // Existing document for this category (so the superseded file can be removed afterwards)
  const { data: existingDoc, error: existingErr } = await supabaseAdmin
    .from('tutor_verification_documents')
    .select('id, storage_path')
    .eq('tutor_account_id', accountId)
    .eq('document_category', category)
    .limit(1)
    .maybeSingle();
  if (existingErr) throw ApiError.fromSupabase(existingErr, 'Could not load existing verification document.');
  const oldStoragePath = existingDoc?.storage_path ? String(existingDoc.storage_path).trim() : null;

  const uploadOptions = { contentType: mimeType, cacheControl: '3600', upsert: false };
  let upload = await supabaseAdmin.storage.from(bucket()).upload(storagePath, fileBuffer, uploadOptions);
  if (upload.error && String(upload.error.message || '').toLowerCase().includes('not found')) {
    // Bucket missing (fresh project): create it privately, then retry once.
    await supabaseAdmin.storage.createBucket(bucket(), {
      public: false,
      fileSizeLimit: TUTOR_DOC_MAX_BYTES,
      allowedMimeTypes: ALLOWED_DOCUMENT_MIME_TYPES,
    });
    upload = await supabaseAdmin.storage.from(bucket()).upload(storagePath, fileBuffer, uploadOptions);
  }
  if (upload.error) {
    throw ApiError.upstream('Could not upload your document. Please try again.', upload.error);
  }

  const nowIso = new Date().toISOString();
  const { data: savedRow, error: upsertErr } = await supabaseAdmin
    .from('tutor_verification_documents')
    .upsert(
      {
        tutor_account_id: accountId,
        tutor_key: tutorKey,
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
      { onConflict: 'tutor_account_id,document_category' }
    )
    .select('*')
    .single();

  if (upsertErr || !savedRow) {
    // Remove the freshly uploaded object so no orphan remains in storage.
    await supabaseAdmin.storage.from(bucket()).remove([storagePath]);
    throw ApiError.fromSupabase(upsertErr, 'Failed to save verification document record.');
  }

  // Link the document on tutor_accounts & tutors and reset credential review status.
  const accountPatch: Record<string, unknown> =
    category === 'degree_certificate'
      ? { degree_certificate_doc_id: savedRow.id, kyc_verification_status: 'pending', updated_at: nowIso }
      : {
          id_proof_type: documentType,
          id_proof_doc_id: savedRow.id,
          kyc_verification_status: 'pending',
          updated_at: nowIso,
        };
  const listingPatch: Record<string, unknown> =
    category === 'degree_certificate'
      ? { degree_certificate_doc_id: savedRow.id, admin_verified_credentials: false, updated_at: nowIso }
      : { id_proof_doc_id: savedRow.id, admin_verified_credentials: false, updated_at: nowIso };

  const [acctRes, listingRes] = await Promise.all([
    supabaseAdmin.from('tutor_accounts').update(accountPatch).eq('id', accountId),
    supabaseAdmin.from('tutors').update(listingPatch).eq('tutor_key', tutorKey),
  ]);
  if (acctRes.error) throw ApiError.fromSupabase(acctRes.error, 'Could not link document to tutor account.');
  if (listingRes.error) throw ApiError.fromSupabase(listingRes.error, 'Could not link document to tutor listing.');

  if (oldStoragePath && oldStoragePath !== storagePath) {
    const { error: rmErr } = await supabaseAdmin.storage.from(bucket()).remove([oldStoragePath]);
    if (rmErr) logger.warn({ err: rmErr }, '[tutor-docs] could not remove superseded storage object');
  }

  return mapVerificationDocRow(savedRow);
}

export async function removeDocument(auth: VerifiedAccessToken, category: DocumentCategory): Promise<void> {
  const { accountId, tutorKey } = tutorIdentity(auth);

  const { data: matchingRows, error: fetchErr } = await supabaseAdmin
    .from('tutor_verification_documents')
    .select('id, storage_path')
    .eq('tutor_account_id', accountId)
    .eq('document_category', category);
  if (fetchErr) throw ApiError.fromSupabase(fetchErr, 'Could not load verification document.');

  const pathsToRemove = (matchingRows ?? [])
    .map((r) => String(r.storage_path || '').trim())
    .filter((p) => Boolean(p) && !p.includes('..') && !p.startsWith('/'));

  const nowIso = new Date().toISOString();

  // Clear the direct FK links first.
  const accountPatch: Record<string, unknown> =
    category === 'degree_certificate'
      ? { degree_certificate_doc_id: null, updated_at: nowIso }
      : { id_proof_doc_id: null, id_proof_type: null, updated_at: nowIso };
  const listingPatch: Record<string, unknown> =
    category === 'degree_certificate'
      ? { degree_certificate_doc_id: null, admin_verified_credentials: false, updated_at: nowIso }
      : { id_proof_doc_id: null, admin_verified_credentials: false, updated_at: nowIso };

  const [acctRes, listingRes] = await Promise.all([
    supabaseAdmin.from('tutor_accounts').update(accountPatch).eq('id', accountId),
    supabaseAdmin.from('tutors').update(listingPatch).eq('tutor_key', tutorKey),
  ]);
  if (acctRes.error) throw ApiError.fromSupabase(acctRes.error, 'Could not unlink document from tutor account.');
  if (listingRes.error) throw ApiError.fromSupabase(listingRes.error, 'Could not unlink document from tutor listing.');

  const { error: delErr } = await supabaseAdmin
    .from('tutor_verification_documents')
    .delete()
    .eq('tutor_account_id', accountId)
    .eq('document_category', category);
  if (delErr) throw ApiError.fromSupabase(delErr, 'Failed to remove verification document.');

  // No documents left -> KYC back to 'unsubmitted'.
  const { count, error: countErr } = await supabaseAdmin
    .from('tutor_verification_documents')
    .select('id', { count: 'exact', head: true })
    .eq('tutor_account_id', accountId);
  if (countErr) throw ApiError.fromSupabase(countErr, 'Could not refresh verification status.');
  if ((count ?? 0) === 0) {
    const { error: kycErr } = await supabaseAdmin
      .from('tutor_accounts')
      .update({ kyc_verification_status: 'unsubmitted', updated_at: nowIso })
      .eq('id', accountId);
    if (kycErr) throw ApiError.fromSupabase(kycErr, 'Could not refresh verification status.');
  }

  if (pathsToRemove.length > 0) {
    const { error: rmErr } = await supabaseAdmin.storage.from(bucket()).remove(pathsToRemove);
    if (rmErr) logger.warn({ err: rmErr }, '[tutor-docs] could not remove deleted storage object');
  }
}
