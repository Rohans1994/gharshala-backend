import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { reviewParentDocument, verifyParent } from '../admin/admin.service';
import { normaliseParentStatus, uploadDocument } from './parent-documents.service';
import { parentDocumentCategoryParams, parentUploadDocumentQuery } from './parents.schemas';

const PARENT_ID = '11111111-1111-4111-8111-111111111111';
const DOC_ID = '22222222-2222-4222-8222-222222222222';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

/** Records `.from(table).update(values).eq(...)` calls and returns `{ data, error }`. */
function mockUpdates(result: (table: string) => { data: unknown; error: unknown }) {
  const updates: { table: string; values: Record<string, unknown>; filters: [string, unknown][] }[] = [];
  mock.method(supabaseAdmin, 'from', (table: string) => {
    const call = { table, values: {} as Record<string, unknown>, filters: [] as [string, unknown][] };
    const chain = {
      update(values: Record<string, unknown>) {
        call.values = values;
        updates.push(call);
        return chain;
      },
      eq(col: string, val: unknown) {
        call.filters.push([col, val]);
        return chain;
      },
      select() {
        return chain;
      },
      maybeSingle: async () => result(table),
      then: (resolve: (v: unknown) => void) => resolve(result(table)),
    };
    return chain;
  });
  return updates;
}

describe('parent ID document upload validation', () => {
  afterEach(() => mock.restoreAll());

  const query = (documentType: string) =>
    parentUploadDocumentQuery.parse({ category: 'id_proof', documentType, fileName: 'aadhaar.png' });

  it('parses the upload query and category', () => {
    assert.deepEqual(query('Aadhaar Card'), { category: 'id_proof', documentType: 'Aadhaar Card', fileName: 'aadhaar.png' });
    assert.equal(parentDocumentCategoryParams.safeParse({ category: 'ID_PROOF' }).success, true);
    assert.equal(parentDocumentCategoryParams.safeParse({ category: 'selfie' }).success, false);
  });

  it('rejects unknown ID types, unsupported files and disguised content before storing anything', async () => {
    const storage = mock.method(supabaseAdmin, 'from', () => {
      throw new Error('must not touch the database');
    });
    await assert.rejects(
      uploadDocument(PARENT_ID, { query: query('Library Card'), contentType: 'image/png', body: PNG }),
      (e) => e instanceof ApiError && e.status === 400
    );
    await assert.rejects(
      uploadDocument(PARENT_ID, { query: query('PAN Card'), contentType: 'image/gif', body: PNG }),
      (e) => e instanceof ApiError && e.status === 415
    );
    await assert.rejects(
      uploadDocument(PARENT_ID, { query: query('PAN Card'), contentType: 'application/pdf', body: PNG }),
      (e) => e instanceof ApiError && /does not match/.test(e.message)
    );
    assert.equal(storage.mock.callCount(), 0);
  });

  it('normalises the account status', () => {
    assert.equal(normaliseParentStatus('verified'), 'verified');
    assert.equal(normaliseParentStatus(null), 'unverified');
    assert.equal(normaliseParentStatus('weird'), 'unverified');
  });
});

describe('admin review of parent ID documents', () => {
  afterEach(() => mock.restoreAll());

  it('approving the document verifies the parent account', async () => {
    const updates = mockUpdates(() => ({ data: { id: DOC_ID }, error: null }));
    const result = await reviewParentDocument({ parentId: PARENT_ID, documentId: DOC_ID }, { status: 'verified', notes: null });
    assert.deepEqual(result, {
      parentId: PARENT_ID,
      verificationStatus: 'verified',
      documentId: DOC_ID,
      documentStatus: 'verified',
    });
    const [doc, user] = updates;
    assert.equal(doc.table, 'parent_verification_documents');
    assert.equal(doc.values.verification_status, 'verified');
    assert.deepEqual(doc.filters, [['id', DOC_ID], ['parent_id', PARENT_ID]]);
    assert.equal(user.table, 'users');
    assert.equal(user.values.verification_status, 'verified');
    assert.ok(user.values.admin_verified_at);
  });

  it('rejecting marks the account rejected with the admin note', async () => {
    const updates = mockUpdates(() => ({ data: { id: DOC_ID }, error: null }));
    await reviewParentDocument({ parentId: PARENT_ID, documentId: DOC_ID }, { status: 'rejected', notes: 'Photo is blurred' });
    assert.equal(updates[1].values.verification_status, 'rejected');
    assert.equal(updates[1].values.admin_verified_at, null);
    assert.equal(updates[1].values.verification_notes, 'Photo is blurred');
  });

  it('404s when the document does not belong to the parent', async () => {
    mockUpdates(() => ({ data: null, error: null }));
    await assert.rejects(
      reviewParentDocument({ parentId: PARENT_ID, documentId: DOC_ID }, { status: 'verified', notes: null }),
      (e) => e instanceof ApiError && e.status === 404
    );
  });

  it('manual verify and revoke', async () => {
    const updates = mockUpdates(() => ({ data: { id: PARENT_ID }, error: null }));
    assert.deepEqual(await verifyParent(PARENT_ID, { verified: true, notes: null }), { parentId: PARENT_ID, verificationStatus: 'verified' });
    assert.deepEqual(await verifyParent(PARENT_ID, { verified: false, notes: null }), { parentId: PARENT_ID, verificationStatus: 'unverified' });
    assert.equal(updates[1].values.admin_verified_at, null);
  });
});
