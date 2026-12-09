/**
 * Public content routes, mounted at `/api/v1/content`. All routes are public and read-only.
 *
 *   GET /research-facts            public  Research facts for "Why homeschooling" (public.facts), ordered by display_order.
 *   GET /nios-subject-projects     public  Chapter-sequenced NIOS weekend projects (public.nios_subject_projects).
 *                                          Query: `stageCode?` = LEVEL_A | LEVEL_B | LEVEL_C | SECONDARY_10.
 *                                          Falls back to the bundled catalog when the table is empty.
 *                                          Returns `{ items, source: 'database' | 'catalog' }`.
 *   GET /nios-centres              public  All NIOS study centres / OBE agencies (public.nios_centres); falls back to the
 *                                          bundled seed CSV when the table is empty.
 *                                          Returns `{ items, source: 'database' | 'seed_csv', totalInDatabase }`.
 *   GET /pincodes/:pincode         public  6-digit Indian PIN code -> city / district / state / neighbourhoods
 *                                          (India Post proxy + curated Mumbai/MMR localities, cached).
 */
import { Router } from 'express';
import { validate } from '../../middleware/validate';
import * as controller from './content.controller';
import { pincodeParams, subjectProjectsQuery } from './content.schemas';

const router = Router();

router.get('/research-facts', controller.getResearchFacts);
router.get('/nios-subject-projects', validate({ query: subjectProjectsQuery }), controller.getNiosSubjectProjects);
router.get('/nios-centres', controller.getNiosCentres);
router.get('/pincodes/:pincode', validate({ params: pincodeParams }), controller.getPincode);

export default router;
