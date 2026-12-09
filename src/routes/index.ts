/**
 * API v1 route registry. Each domain module owns its router; mount it here.
 *
 *   /api/v1/auth           OTP, password reset, session introspection
 *   /api/v1/parents        parent auth, profile, consent, kids, assessments, timetables
 *   /api/v1/content        research facts, NIOS subject projects, NIOS centres, PIN code lookup
 *   /api/v1/lessons        lesson tests (AI generated), attempts, chapter progress
 *   /api/v1/tutors         tutor directory, tutor portal, tutor bookings, KYC documents
 *   /api/v1/activities     activity directory, provider portal, activity bookings
 *   /api/v1/admin          admin portal (bootstrap, login, moderation, verification, notifications)
 *   /api/v1/notifications  recipient notifications for parents / tutors / providers
 *   /api/v1/waitlist       pre-launch email sign-ups (Coming soon page)
 */
import { Router } from 'express';
import activitiesRoutes from '../modules/activities/activities.routes';
import adminRoutes from '../modules/admin/admin.routes';
import authRoutes from '../modules/auth/auth.routes';
import contentRoutes from '../modules/content/content.routes';
import lessonsRoutes from '../modules/lessons/lessons.routes';
import notificationsRoutes from '../modules/notifications/notifications.routes';
import parentsRoutes from '../modules/parents/parents.routes';
import tutorsRoutes from '../modules/tutors/tutors.routes';
import waitlistRoutes from '../modules/waitlist/waitlist.routes';

const router = Router();

router.use('/auth', authRoutes);
router.use('/parents', parentsRoutes);
router.use('/content', contentRoutes);
router.use('/lessons', lessonsRoutes);
router.use('/tutors', tutorsRoutes);
router.use('/activities', activitiesRoutes);
router.use('/admin', adminRoutes);
router.use('/notifications', notificationsRoutes);
router.use('/waitlist', waitlistRoutes);

export default router;
