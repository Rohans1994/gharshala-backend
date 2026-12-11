/**
 * Free demo session bookings (public, landing page):
 *   GET  /api/v1/demo-bookings/slots?date=YYYY-MM-DD  -> { data: { date, timezone, bookable, message?, slots: [{ time, available }] } }
 *   POST /api/v1/demo-bookings  { name, email, phone, date, time, website? }  -> 201 { data: { booked: true, date, time, timezone } }
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../../config/env';
import { validate } from '../../middleware/validate';
import * as controller from './demoBookings.controller';
import { createDemoBookingBody, slotsQuery } from './demoBookings.schemas';

/** A few bookings per IP per window is plenty; blocks scripted slot-filling. */
const bookingRateLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many bookings from here. Please try again later.' } },
});

const router = Router();

router.get('/slots', validate({ query: slotsQuery }), controller.listSlots);
router.post('/', bookingRateLimiter, validate({ body: createDemoBookingBody }), controller.createBooking);

export default router;
