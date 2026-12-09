/**
 * Parent-side tutor bookings (`public.tutor_bookings`).
 * Every operation is scoped to kids owned by the authenticated parent.
 */
import crypto from 'node:crypto';
import { assertKidOwnedByParent, listKidIdsForParent } from '../../lib/ownership';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { mapBookingRow, type TutorBookingDto } from './tutors.mappers';
import type { CreateBookingBody, UpdateBookingBody } from './tutors.schemas';

export async function listBookingsForKid(parentId: string, kidId: string): Promise<TutorBookingDto[]> {
  await assertKidOwnedByParent(kidId, parentId);
  const { data, error } = await supabaseAdmin
    .from('tutor_bookings')
    .select('*')
    .eq('kid_id', kidId)
    .order('created_at', { ascending: false });
  if (error) throw ApiError.fromSupabase(error, 'Could not load tutor bookings.');
  return (data ?? []).map((row) => mapBookingRow(row));
}

export async function createBooking(parentId: string, body: CreateBookingBody): Promise<TutorBookingDto> {
  const kid = await assertKidOwnedByParent(body.kidId, parentId);

  const startDate = body.startDate;
  const endDate = body.endDate || startDate;
  if (startDate && endDate && endDate < startDate) {
    throw ApiError.badRequest('To Date cannot be earlier than From Date.');
  }

  const nowIso = new Date().toISOString();
  const bookingKey = `tb-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

  const { data, error } = await supabaseAdmin
    .from('tutor_bookings')
    .insert({
      booking_key: bookingKey,
      kid_id: kid.id,
      kid_name: kid.name || body.kidName || 'Your Child',
      parent_id: parentId,
      tutor_id: body.tutorId,
      tutor_name: body.tutorName,
      tutor_headline: body.tutorHeadline,
      level_code: body.levelCode,
      subject_label: body.subjectLabel,
      mode: body.mode,
      timing_slot_label: body.timingSlotLabel,
      plan: body.plan,
      location_note: body.locationNote,
      parent_notes: body.parentNotes || null,
      fee_estimate_inr: Math.round(body.feeEstimateInr),
      status: 'Confirmed',
      start_date: startDate ?? null,
      end_date: endDate ?? null,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select('*')
    .single();
  if (error || !data) throw ApiError.fromSupabase(error, 'Could not save the tutor booking.');
  return mapBookingRow(data);
}

/** Loads a booking by its public key and verifies it belongs to one of the parent's kids. */
async function loadOwnedBooking(parentId: string, bookingKey: string): Promise<Record<string, unknown>> {
  const { data, error } = await supabaseAdmin
    .from('tutor_bookings')
    .select('*')
    .eq('booking_key', bookingKey)
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not load tutor booking.');
  if (!data) throw ApiError.notFound('Tutor booking not found.');

  const kidIds = await listKidIdsForParent(parentId);
  const ownsKid = kidIds.includes(String(data.kid_id));
  if (!ownsKid) throw ApiError.notFound('Tutor booking not found.');
  return data;
}

export async function updateBooking(
  parentId: string,
  bookingKey: string,
  patch: UpdateBookingBody
): Promise<TutorBookingDto> {
  const existing = await loadOwnedBooking(parentId, bookingKey);

  const dbPatch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.timingSlotLabel !== undefined) dbPatch.timing_slot_label = patch.timingSlotLabel;
  if (patch.mode !== undefined) dbPatch.mode = patch.mode;
  if (patch.status !== undefined) dbPatch.status = patch.status;
  if (patch.parentNotes !== undefined) dbPatch.parent_notes = patch.parentNotes || null;
  if (patch.feeEstimateInr !== undefined) dbPatch.fee_estimate_inr = Math.round(patch.feeEstimateInr);
  if (patch.plan !== undefined) dbPatch.plan = patch.plan;
  if (patch.startDate !== undefined) dbPatch.start_date = patch.startDate || null;
  if (patch.endDate !== undefined) dbPatch.end_date = patch.endDate || null;

  const nextStart = (patch.startDate !== undefined ? patch.startDate : existing.start_date) as string | null;
  const nextEnd = (patch.endDate !== undefined ? patch.endDate : existing.end_date) as string | null;
  if (nextStart && nextEnd && String(nextEnd).slice(0, 10) < String(nextStart).slice(0, 10)) {
    throw ApiError.badRequest('To Date cannot be earlier than From Date.');
  }

  const { data, error } = await supabaseAdmin
    .from('tutor_bookings')
    .update(dbPatch)
    .eq('booking_key', bookingKey)
    .select('*')
    .single();
  if (error || !data) throw ApiError.fromSupabase(error, 'Could not update the tutor booking.');
  return mapBookingRow(data);
}

export async function deleteBooking(parentId: string, bookingKey: string): Promise<void> {
  await loadOwnedBooking(parentId, bookingKey);
  const { error } = await supabaseAdmin.from('tutor_bookings').delete().eq('booking_key', bookingKey);
  if (error) throw ApiError.fromSupabase(error, 'Could not delete the tutor booking.');
}
