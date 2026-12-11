# Exchange: build plan

**Status:** Planned, not started
**Written:** 10 Dec 2026
**Covers:** `gharshala-backend` (database, API, scheduled jobs, admin) and `gharshala-ui` (Exchange tab, admin tab, links from other tabs)

Exchange lets verified GharShalaHub parents pass on, swap and lend learning materials (NIOS books, kits, readers and more) with other families **in their circle**.

Today the parent dashboard's `exchange` tab shows only a "coming soon" preview with sample rows (`FamilyDashboard.tsx`, the `exchange` entry). The waitlist already has an interest option, `study_material_exchange`. Exchange reuses what Circles already has:

- ID verification (`users.verification_status`)
- circle membership (`community_members`)
- community guidelines (`users.community_guidelines_accepted_at`)
- photo uploads (private bucket with signed links; see `feed.service.ts`)
- reports with auto-hold and the admin reports queue (`community_reports`)
- in-app notifications and the bell (`community_notifications`, `notifications.service.ts`)
- the "public places only" rule from meetups (`meetupRules.ts`)
- atomic database functions (the `meetup_rsvp()` pattern)

---

## Contents
1. [Product decisions](#1-product-decisions)
2. [Features](#2-features)
3. [Release scope and milestones](#3-release-scope-and-milestones)
4. [Who can use Exchange](#4-who-can-use-exchange)
5. [Database](#5-database)
6. [Backend module](#6-backend-module)
7. [Status changes](#7-status-changes)
8. [Privacy and security](#8-privacy-and-security)
9. [Moderation and admin](#9-moderation-and-admin)
10. [Notifications](#10-notifications)
11. [Scheduled jobs](#11-scheduled-jobs)
12. [Special cases](#12-special-cases)
13. [Frontend](#13-frontend)
14. [Testing](#14-testing)
15. [Rollout](#15-rollout)
16. [Assumptions to confirm before starting](#16-assumptions-to-confirm-before-starting)
17. [Later ideas (not in this release)](#17-later-ideas-not-in-this-release)
18. [Build checklist](#18-build-checklist)

---

## 1. Product decisions

Agreed with the product owner on 10 Dec 2026.

| Topic | Decision | How the build applies it |
|---|---|---|
| Selling | **No selling for now** | No price field anywhere. Listing types are **Give away, Swap, Lend**, plus **Wanted** posts. Money words in listings and chat trigger a warning ("Exchange is free; no payments"). |
| ID verification | **Required for everyone** | Every Exchange action (browse, list, request, chat) needs `verification_status = 'verified'`. Unverified parents see an explainer and the existing **Verify your ID** card. |
| Visibility | **Circle only for now** | Parents see and request listings only in circles where they are an **active member**. Each listing belongs to one circle. |
| Doorstep pickup | **Allowed** | Doorstep pickup and doorstep drop are handover options. The address is shared only after acceptance, only with that one family, and deleted 7 days after the exchange closes. |
| Phone sharing | **Opt-in by both sides; in-app chat encouraged** | Each side can choose "Share my phone". Numbers appear only when **both** have chosen it, behind a safety notice. Chat is the default, and contact details typed in chat are always hidden. |
| Blocking | **No blocking for now** | No block feature. Parents can **cancel an exchange** and **report** a person, listing or message. Admins can suspend a family from Exchange. |
| Lending deposits | **No deposits** | No deposit field. Loans rely on reminders, both sides confirming the return, and admin follow-up. |
| Tutors and activity providers | **Not part of Exchange** | All Exchange routes accept parent accounts only. The tab exists only in the parent dashboard. |

---

## 2. Features

### 2.1 Ways to exchange
| Type | Meaning | Notes |
|---|---|---|
| **Give away** | Pass it on free | The default; the simplest |
| **Swap** | Trade one item for another | The asker offers one of their own listings or describes what they'd give. The owner can say what they'd like in return |
| **Lend** | Borrow and return by a date | 1–8 weeks; at most 2 extensions; reminders; the return confirmed by both sides. No deposits |
| **Wanted** | "Looking for…" post | Owners in the circle reply "I have this", which creates a draft listing linked to the post |

There is no **Sell** option (see the decisions above).

### 2.2 Categories
| Code | Category | Examples | Extra fields |
|---|---|---|---|
| `nios_textbook` | NIOS textbooks (SLM) | Level A/B/C and Secondary books (A101, B103, 211…) | Chosen from the NIOS book catalog (`niosSlmBookCatalog.ts`), which fills in level, subject and code; language (English/Hindi); edition |
| `other_textbook` | Other textbooks and guides | NCERT, state board, guides, practice books | Level or class, subject |
| `workbook` | Workbooks and worksheets | Partly used workbooks, printed sets | "Pages written in: none / some / many" |
| `reader` | Readers and storybooks | Graded readers, story sets, comics | Age range, language |
| `science_kit` | Science and lab kits | Microscopes, chemistry and physics kits, models | Parts checklist; all parts present? Safety note |
| `maths_kit` | Maths materials | Abacus, geometry sets, fraction kits, blocks | Parts checklist |
| `art_craft` | Art and craft supplies | Unused paints, craft kits | Sealed or opened |
| `vocational` | Vocational and project materials | Tailoring, gardening and food-processing supplies (Group 3 subjects) | Linked NIOS subject |
| `games_puzzles` | Educational games and puzzles | Board games, jigsaws, flash cards | Pieces complete? |
| `stationery` | Stationery bundles | Notebooks, geometry boxes, bags | — |
| `device` | Devices and electronics | Tablets, calculators, e-readers | **Give or Lend only.** "Factory reset done" tick required. Serial number never shown |
| `sports_activity` | Sports and activity gear | Cricket kits, skates, instruments | Size or age |

**Condition:** `new`, `like_new`, `good`, `fair` (usable, signs of use), `for_parts`. Optional "has writing or highlighting".

**Not allowed** (a category list, banned words and reports enforce this):
- medicines, food, chemicals beyond sealed kit parts, sharp tools for young children, weapons
- pirated or photocopied books and PDFs, exam papers or answers
- NIOS documents (ID cards, admit cards, marksheets)
- anything showing a child's personal details
- items unrelated to learning

### 2.3 Listing
- Title, category, category fields, condition, description, quantity (1–20), bundle flag (for example "Level B complete set: 6 books").
- 1–5 photos. The server re-encodes them, which removes location data. Guidance: no children's faces, name labels, house numbers or school stamps.
- Type (give, swap or lend), with `loan_weeks` for loans and `swap_wants` for swaps.
- Handover options (at least one) and up to 3 suggested **public places**.
- The circle (one of the owner's active circles).
- Lifetime: 60 days, then a "Still available?" reminder and renewal. Can be paused, resumed or closed at any time.
- Suggestions: "Your child finished Level A; list the A101–A104 books?" and "Find in my circle" beside each NIOS book on the Courses tab.

### 2.4 Browsing and requesting
- Browse within the circle with filters: category, level, subject or code, type, condition, handover option, keyword.
- Each card shows photos, title, condition, the owner's **first name**, badges (✔ ID verified, completed exchanges, member since), locality and approximate distance, and the time posted.
- **Request:** pick a handover option, add a message and, for swaps, an offer.
- The owner sees all requests (first name, locality, badges, history) and **accepts one**. The listing becomes **reserved**, and other requests move to a **queue** in request order.
- If the accepted family cancels, doesn't show, or doesn't confirm an offer within **48 h**, the **next family in the queue** is offered the item automatically.
- **Saved alerts:** "Tell me when a B103 book is listed in my circle."

### 2.5 Handover options
| Code | Option | What's shared, and when |
|---|---|---|
| `public_place` | Meet at a public place (default): station entrance, mall help desk, library, park gate | Only the place and time. Same public-places rule as meetups |
| `circle_meetup` | Hand over at an upcoming meetup of the circle | The meetup's place and time, which members already see |
| `doorstep_pickup` | The asker collects from the owner's building | The owner's address, **only after acceptance**, only to that family. Default **"building gate or lobby only"**. Deleted 7 days after close |
| `doorstep_drop` | The owner delivers to the asker | The asker's address after acceptance, with the same rules |
| `courier` | The owner posts it (India Post, courier, Porter) | The asker's address after acceptance. Who pays postage is agreed in chat, outside the app. Tracking details are required before "sent"; the asker confirms "received" |

**Confirming the handover:** the requester gets a **4-digit code** and tells it to the owner, who enters it to mark the item handed over. Courier handovers use "sent" and "received" instead. Both sides can then leave a review.

### 2.6 Privacy: what each side sees
| Information | Public listing | After a request | After acceptance | After close |
|---|---|---|---|---|
| First name and badges | ✔ | ✔ | ✔ | ✔ |
| Locality and approximate distance | ✔ | ✔ | ✔ | ✔ |
| Surname | ✖ | ✖ | ✖ | ✖ |
| Building or address | ✖ | ✖ | Doorstep and courier only, to that family | Deleted 7 days after close |
| Phone | ✖ | ✖ | Only if **both** opt in; withdrawable | Deleted 7 days after close |
| Email | ✖ | ✖ | ✖ | ✖ |
| Child's name, age, photo | ✖ | ✖ | ✖ | ✖ |

### 2.7 Trust
- **Badges:** ID verified (everyone, since it's required), completed exchanges, "replies quickly", member since.
- **Reviews:** thumbs up or down plus quick tags. Neither side sees the other's review until both have submitted, or 7 days have passed. No public star ratings.
- **Safety tips before every handover:** daylight, busy places, an adult hands over (never a child alone), check the item. Doorstep handovers require ticking a checklist.
- **Scam warnings:** never share OTPs, never pay in advance, ignore links.

---

## 3. Release scope and milestones

One release in 5 milestones; each can be checked on its own.

| Milestone | Contents | Rough size |
|---|---|---|
| **M1 · Foundations and listings** | Migration; `exchangeRules`; listings (create, edit, pause, resume, renew, close); photos; browse inside the circle; Wanted posts; eligibility checks; Exchange rules confirmation | 3–4 days |
| **M2 · Requests, queue and chat** | Request, accept or decline; queue with automatic offer to the next family; chat with contact details hidden; system lines; cancel | 3–4 days |
| **M3 · Handover and contact sharing** | Handover options; place and time agreement; handover code; doorstep address sharing; opt-in phone sharing; deletion after close; courier sent and received | 2–3 days |
| **M4 · Swap, lending and reviews** | Swap offers; loans (due dates, extensions, returns, overdue); reviews and badges | 2–3 days |
| **M5 · Safety, admin, notifications, polish** | Reports and auto-hold; admin Exchange tab; suspensions; notifications; scheduled jobs; limits; links from other tabs; empty states; mobile | 3 days |

Total: about **13–17 working days**, including tests and browser checks.

---

## 4. Who can use Exchange

The checks run in this order, each with a clear message. They're written as pure functions in `exchangeRules.ts`, following the pattern of `membershipRules.ts` and `feedRules.ts`, with unit tests.

1. Signed in with a **parent** account. Tutor, provider and admin accounts get 403.
2. Account not deleted and not blocked.
3. `verification_status = 'verified'`, otherwise "Verify your ID to use Exchange".
4. Community guidelines accepted (the existing step), plus a one-time **Exchange rules** confirmation (`users.exchange_rules_accepted_at`).
5. **Active member** of the listing's circle. Pending, removed or left members can't see or act. Unknown or other-circle IDs return **404**.
6. Not **suspended from Exchange** (`users.exchange_suspended_until` in the future).

**Leaving or being removed from a circle:** that family's listings in the circle close, open requests are cancelled, the other side is told, and active loans are flagged to admin.

---

## 5. Database

**Migration:** `supabase/migrations/20261213000036_exchange.sql`. Pick the next free number when building; 035 is the latest today.

Conventions, as in the existing migrations:
- `id uuid primary key default gen_random_uuid()`, plus `created_at` and `updated_at timestamptz not null default now()`.
- RLS on, with deny-all policies for `anon` and `authenticated`; the backend uses the service role.
- `check` constraints for enums and text lengths.
- After applying: `notify pgrst, 'reload schema';`

### 5.1 `exchange_listings`
| Column | Type and rule |
|---|---|
| `circle_id` | → `communities(id)` on delete cascade |
| `owner_id` | → `users(id)` on delete cascade |
| `kind` | `give` \| `swap` \| `lend` \| `wanted` |
| `category` | One of the category codes in 2.2 |
| `title` | 3–120 chars |
| `description` | ≤ 2000 chars |
| `nios_subject_code`, `nios_level` | Optional; required when `category = 'nios_textbook'` |
| `book_language`, `edition` | Optional |
| `condition` | `new` \| `like_new` \| `good` \| `fair` \| `for_parts`; empty only for `wanted` |
| `has_writing` | boolean, optional |
| `parts_complete` | boolean, optional |
| `parts_note` | ≤ 300 chars |
| `device_reset_confirmed` | boolean; required to be true when `category = 'device'` |
| `quantity` | 1–20, default 1 |
| `quantity_remaining` | 0–20 |
| `is_bundle` | boolean |
| `loan_weeks` | 1–8; required when `kind = 'lend'`, otherwise empty |
| `swap_wants` | ≤ 300 chars, for `swap` only |
| `handover_options` | `text[]`, at least 1, from `public_place`, `circle_meetup`, `doorstep_pickup`, `doorstep_drop`, `courier` |
| `suggested_places` | `jsonb`, up to 3 `{ name, landmark }` |
| `wanted_listing_id` | Optional link to a `wanted` post being answered |
| `status` | `available` \| `reserved` \| `handed_over` \| `lent` \| `closed` \| `paused` \| `expired` \| `held` \| `removed` |
| `held_reason`, `removed_reason`, `removed_by` | |
| `expires_at` | 60 days after posting or renewal |
| `closed_at` | |

Indexes: `(circle_id, status, created_at desc)`, `(owner_id, status)`, `(circle_id, category)`, `(circle_id, nios_subject_code)`.

Devices may only be `give` or `lend` (a check constraint).

### 5.2 `exchange_listing_photos`
`listing_id` (cascade), `storage_path`, `position` (0–4), unique (listing, position).

Storage bucket **`exchange-photos`**: private, 5 MB, `image/jpeg`, `image/png`, `image/webp`. Served by short-lived signed links, the same approach as `community-post-photos`.

### 5.3 `exchange_requests`
| Column | Type and rule |
|---|---|
| `listing_id` | cascade |
| `requester_id` | → users; unique (listing, requester) |
| `handover_option` | Must be one of the listing's options (checked in code) |
| `message` | ≤ 500 chars |
| `swap_offer_listing_id` | Optional → `exchange_listings` |
| `swap_offer_text` | ≤ 300 chars |
| `status` | `pending` \| `queued` \| `offered` \| `accepted` \| `declined` \| `cancelled_by_requester` \| `cancelled_by_owner` \| `expired` \| `completed` \| `no_show_requester` \| `no_show_owner` \| `not_as_described` |
| `queue_position` | int |
| `offered_at`, `offer_expires_at` | 48 h to confirm |
| `accepted_at`, `completed_at`, `closed_at` | |
| `cancel_reason` | ≤ 300 chars |
| `agreed_place` | `jsonb { name, landmark }` |
| `agreed_time` | timestamptz |
| `handover_plan_proposed_by` | parent id |
| `handover_code_hash` | Hash of the 4-digit code |
| `handover_code_attempts` | int, at most 5 |
| `courier_name`, `tracking_ref` | |
| `sent_at`, `received_at` | |
| `doorstep_checklist_owner_at`, `doorstep_checklist_requester_at` | Must both be set before a doorstep handover can be completed |

Indexes: `(listing_id, status, created_at)`, `(requester_id, status)`.

### 5.4 `exchange_messages`
`request_id` (cascade), `sender_id`, `body` (≤ 1000 chars, **stored after contact details are hidden**), `had_contact_redacted` (boolean), `had_scam_warning` (boolean), `is_system` (boolean; for automatic lines such as "Handover time agreed: Sat 10:00 at Ghatkopar station East gate"), `status` (`visible` \| `held` \| `removed`), `read_at`.

Index: `(request_id, created_at)`.

### 5.5 `exchange_contact_shares`
| Column | Notes |
|---|---|
| `request_id`, `parent_id` | unique (request, parent, kind) |
| `kind` | `phone` \| `address` |
| `value` | The phone (copied from `users.phone`) or the address entered for this exchange. Set to empty when deleted |
| `address_detail_level` | `gate_only` \| `full`, for addresses |
| `shared_at`, `revoked_at`, `expires_at`, `purged_at` | `expires_at` is 7 days after the request closes |

Visibility rules, applied in `contact.service.ts`:
- **Phone:** shown only if both parents on the request have an active (not withdrawn, not deleted) phone row.
- **Address:** shown only to the other party of an **accepted** request whose handover option is `doorstep_pickup`, `doorstep_drop` or `courier`.

### 5.6 `exchange_loans`
`request_id` (unique), `due_at`, `extensions` (0–2), `extension_requested_at`, `extension_requested_weeks`, `returned_marked_by_borrower_at`, `return_confirmed_by_owner_at`, `status` (`active` \| `returned` \| `overdue` \| `escalated` \| `problem_reported`), `last_reminder_at`, `problem_note` (≤ 500 chars).

### 5.7 `exchange_reviews`
`request_id`, `reviewer_id`, `reviewee_id`, `thumbs` (`up` \| `down`), `tags` (`text[]` from `as_described`, `on_time`, `friendly`, `good_condition`, `late`, `not_as_described`, `rude`), `note` (≤ 300 chars, admin-only), `revealed_at`. Unique (request, reviewer).

### 5.8 `exchange_alerts`
`parent_id`, `circle_id`, `category` (optional), `nios_subject_code` (optional), `keywords` (≤ 80 chars, optional), `active` (boolean), `last_notified_at`. At most 10 per parent.

### 5.9 `exchange_admin_access_log`
`admin_label`, `request_id`, `reason`, `created_at`. Records every time an admin opens a reported chat.

### 5.10 Changes to existing tables
- **`users`:** add `exchange_rules_accepted_at`, `exchange_suspended_until`, `exchange_suspension_reason`.
- **`community_reports`:**
  - extend `target_type` with `exchange_listing`, `exchange_message`, `exchange_member`;
  - extend `reason` with `not_as_described`, `no_show`, `unsafe_item`, `asked_for_money`;
  - `community_id` is the listing's circle, so the existing admin reports queue keeps working.
- **`community_notifications`:**
  - extend `type` with `exchange_request`, `exchange_accepted`, `exchange_declined`, `exchange_offered`, `exchange_message`, `exchange_handover_reminder`, `exchange_handover_check`, `exchange_cancelled`, `loan_due_soon`, `loan_overdue`, `loan_extension`, `exchange_alert_match`, `listing_expiring`, `listing_paused`, `listing_removed`, `exchange_review_ready`;
  - add `exchange_listing_id` and `exchange_request_id` (cascade);
  - extend `link_tab` with `exchange`.
- **`community_blocks`** is unused (blocking was removed). It can be dropped in this migration if the product owner agrees.

### 5.11 Database functions for actions that must not race
Same pattern as `meetup_rsvp()`: `security definer`, row locks (`for update`), granted to `service_role` only.

| Function | Does |
|---|---|
| `exchange_accept_request(p_owner uuid, p_request uuid)` | Checks the owner and that the listing is `available`. Sets the request to `accepted`, the listing to `reserved`, and other `pending` requests to `queued` with positions in request order. Returns the updated rows |
| `exchange_release(p_listing uuid, p_reason text)` | Used on cancellation, no-show, not as described, or an expired offer. Offers the item to the next queued request (`offered`, 48 h window) or returns the listing to `available` |
| `exchange_confirm_offer(p_requester uuid, p_request uuid)` | `offered` → `accepted` within the window |
| `exchange_complete_handover(p_owner uuid, p_request uuid, p_code text)` | Checks the code hash and attempts (fails after 5). Sets the request to `completed` and decrements `quantity_remaining`. The listing becomes `handed_over` (give or swap, nothing left), `lent` (creates the loan row), or stays `available` if copies remain |

---

## 6. Backend module

### 6.1 Files: `src/modules/exchange/`
| File | Contents |
|---|---|
| `exchange.routes.ts` | Parent routes, all `authenticate('parent')`, mounted under `/parents` (same as `feed.routes.ts`) |
| `exchange.controller.ts` | Thin handlers |
| `exchange.schemas.ts` | Request validation (zod), using `validate({ params, query, body })` |
| `exchange.types.ts` | Response shapes |
| `exchangeRules.ts` (+ `.test.ts`) | Pure rules: eligibility, allowed status changes, handover option checks, loan dates and extensions, queue order, limits, category rules (devices, NIOS books) |
| `contactRedaction.ts` (+ `.test.ts`) | Hides contact details: Indian mobiles (+91, 0-prefix, spaces or dashes, digits written as words), landlines, emails, UPI IDs, WhatsApp, Telegram and other links. Returns `{ text, redacted, scamWarning }` |
| `listings.service.ts` | Create, edit, pause, resume, renew, close; browse with filters and paging; detail; photo upload and delete |
| `requests.service.ts` | Request, accept, decline, cancel, queue, confirm an offer, no-show, not as described |
| `chat.service.ts` | Messages (hidden contacts, scam check), system lines, read state |
| `handover.service.ts` | Propose and accept a place and time (public-place check), doorstep checklist, code generation, check and completion, courier sent and received |
| `contact.service.ts` | Share or withdraw phone and address; the mutual phone check; deletion |
| `loans.service.ts` | Due dates, extension request and approval, return marked and confirmed, problem report |
| `reviews.service.ts` | Submit a review; reveal when both are in or after 7 days; badge counts |
| `alerts.service.ts` | Saved searches; matching new listings |
| `exchangeNotifications.ts` | Uses `notify()` from `communities/notifications.service.ts` |
| `exchangeJobs.ts` | Scheduled jobs (section 11); started from `server.ts` with `startCircleNotificationJobs()` |
| `photos.ts` | Re-encodes with `sharp` (removes location data, max 1600px, webp) and uploads to `exchange-photos` |
| `admin/exchange.admin.service.ts`, `admin/exchange.admin.routes.ts` | Admin tools (section 9); mounted in `modules/admin/admin.routes.ts` |

New dependency: **`sharp`**, for re-encoding photos.

### 6.2 Parent endpoints (`/api/v1/parents/me/exchange/...`)
| Method and path | Purpose |
|---|---|
| `GET /overview` | The parent's circles, eligibility (with the reason if blocked), counts: my listings, open requests, active loans, unread messages |
| `POST /rules/accept` | One-time Exchange rules confirmation |
| `GET /listings?circleId&kind&category&level&subject&condition&handover&q&cursor` | Browse within one circle |
| `GET /listings/:listingId` | Detail. The owner also sees requests and the queue |
| `POST /listings` | Create |
| `PATCH /listings/:listingId` | Edit (not while reserved or lent, except description and photos) |
| `POST /listings/:listingId/pause` · `/resume` · `/renew` · `/close` | Manage a listing |
| `POST /photos` (raw image body) | Upload; returns `{ photoId, path }` |
| `DELETE /photos/:photoId` | Remove a photo |
| `GET /mine` | My listings with requests |
| `POST /listings/:listingId/requests` | Request (handover option, message, swap offer) |
| `GET /requests?scope=active\|queued\|history` | My requests |
| `GET /requests/:requestId` | Request detail: both sides, plan, contact card, loan, review state |
| `POST /requests/:requestId/accept` · `/decline` | Owner |
| `POST /requests/:requestId/confirm-offer` | Requester, when offered from the queue |
| `POST /requests/:requestId/cancel` | Either side, with a reason |
| `POST /requests/:requestId/no-show` | Either side, after the agreed time |
| `POST /requests/:requestId/not-as-described` | Requester, at the handover or within 3 days |
| `GET /requests/:requestId/messages?before` · `POST …/messages` | Chat |
| `POST /requests/:requestId/handover-plan` | Propose `{ place, time }`, or `{ accept: true }` |
| `POST /requests/:requestId/doorstep-checklist` | Tick the safety checklist |
| `GET /requests/:requestId/handover-code` | Requester only |
| `POST /requests/:requestId/complete` | Owner enters `{ code }` |
| `POST /requests/:requestId/courier-sent` · `/received` | Courier handovers |
| `POST /requests/:requestId/contact/phone` · `DELETE …` | Opt in or out of phone sharing |
| `POST /requests/:requestId/contact/address` · `DELETE …` | Share or withdraw an address `{ address, detailLevel }` |
| `POST /loans/:loanId/extend` · `/approve-extension` · `/returned` · `/confirm-return` · `/report-problem` | Loans |
| `POST /requests/:requestId/review` | Review |
| `GET /alerts` · `POST /alerts` · `DELETE /alerts/:alertId` | Saved searches |
| `POST /reports` | Report `{ targetType, targetId, reason, details }` |

### 6.3 Admin endpoints (`/api/v1/admin/exchange/...`)
| Method and path | Purpose |
|---|---|
| `GET /overview` | Counts: active listings, exchanges completed this week, active and overdue loans, open reports, held items |
| `GET /listings?circleId&status&category&q` | Search |
| `POST /listings/:id/hold` · `/restore` · `/remove` | With a reason; the owner is notified |
| `GET /requests/:id/chat` | **Only for reported exchanges**; writes `exchange_admin_access_log` |
| `GET /loans?status=overdue\|escalated\|problem_reported` | Loans needing attention |
| `POST /families/:parentId/suspend` `{ days \| permanent, reason }` · `/unsuspend` | Suspensions |
| `POST /requests/:id/reset-code` | Unlock a handover code after 5 wrong tries |

Exchange reports appear in the **existing** admin reports queue, filterable by the new target types.

### 6.4 Limits
| Action | Limit |
|---|---|
| New listings | 10 per day; 40 open at once |
| Open requests (pending, queued, offered) | 5 at a time |
| Accepted at once (as requester) | 3 |
| Active loans as borrower | 3 |
| Messages | 60 per hour per exchange |
| Photo uploads | 20 per hour |
| Handover code attempts | 5, then locked; admin resets |
| Saved alerts | 10 per parent |
| No-shows | 2 in 60 days → no new requests for 14 days |

---

## 7. Status changes

### Listing
```
available ──accept──▶ reserved ──code ok──▶ handed_over (give/swap) ─▶ closed
    ▲            │                    └────▶ lent ──return confirmed──▶ available or closed (owner's choice)
    │            └─cancel / no-show / not as described / offer expired──▶ next in queue (stays reserved) or available
available ⇄ paused
available ──60 days──▶ expired ──renew──▶ available
any (not removed) ──3 reports or a child-safety report──▶ held ──admin──▶ previous status | removed
```

### Request
```
pending ──owner accepts──▶ accepted ──code ok / received──▶ completed
   │ └──another family accepted──▶ queued ──item released──▶ offered ──confirm in 48 h──▶ accepted
   │                                                             └──no reply──▶ expired (next family)
   ├──owner declines──▶ declined
   └──requester cancels──▶ cancelled_by_requester
accepted ──cancel──▶ cancelled_by_owner / cancelled_by_requester
accepted ──no-show──▶ no_show_requester / no_show_owner
accepted ──item not as described──▶ not_as_described
```

### Loan
```
active ──borrower marks returned + owner confirms──▶ returned
active ──day after due──▶ overdue ──14 days──▶ escalated (admin)
active / overdue ──report problem──▶ problem_reported (admin)
active ──extension asked + approved (max 2)──▶ active (new due date)
```

Every status change:
1. writes a **system line** in the chat, so both sides see the same history;
2. sends a **notification** to the other side (section 10).

---

## 8. Privacy and security

| Area | How it's built |
|---|---|
| **What a listing shows** | Owner's first name, circle, locality (from the PIN code), approximate distance between PIN-code centres, badges. Never surname, phone, email, address or anything about the child |
| **Chat** | Contact details are hidden **before saving**, replaced with "[contact hidden — use 'Share my phone' if you both agree]". A banner explains why chat is safer. Links can't be clicked |
| **Scam warnings** | Words such as "advance", "courier charges", "OTP", "pay", "UPI", "bank", "transfer" add a warning line for both sides: "GharShalaHub Exchange is free. Never pay in advance or share an OTP." |
| **Phone sharing** | Two steps: "Share my phone", a notice ("Most families finish in chat. Share only if you need to."), then confirm. Numbers appear in the contact card **only when both have opted in**. Withdrawing hides the number at once. Deleted 7 days after close |
| **Address** | Entered for each exchange, never saved on the profile. Default **"Building gate or lobby only"**; full address optional. Visible only to the other party of the **accepted** doorstep or courier request. Withdrawn automatically on cancellation; deleted 7 days after close |
| **Doorstep safety** | Both sides must tick the checklist (an adult hands over, gate or lobby, daylight, check the item) before a doorstep handover can be completed |
| **Photos** | Re-encoded with `sharp` (no location data). Guidance on upload. Private bucket with signed links (short expiry) |
| **Access** | Every query checks active membership of the listing's circle on the server. IDs alone grant nothing; other-circle and unknown IDs return 404 |
| **Admin access** | Admins read a chat **only when the exchange has been reported**. Every view is logged in `exchange_admin_access_log` |
| **Data retention** | Contact details deleted 7 days after close. Chats deleted 90 days after close unless reported. Listings and requests kept for history and badges, with no contact details |
| **Account deletion** | Closes listings, cancels requests (the other side is notified), deletes contact details and photos |
| **Parent accounts only** | Every route uses `authenticate('parent')`; tutor and provider tokens are rejected |

---

## 9. Moderation and admin

### Reports
- From a listing, a chat message, or a member within an exchange.
- Reasons: `not_as_described`, `no_show`, `unsafe_item`, `asked_for_money`, `harassment`, `scam`, `privacy`, `child_safety`, `spam`, `inappropriate`, `other`.
- **Auto-hold** (same rule as posts): **3 different reporters, or any child-safety report**.
  - A held **listing** is hidden from browsing, and its open requests are paused (not cancelled).
  - A held **message** is hidden from both sides.
- The reporter is told: "Thanks, the GharShalaHub team will review this."

### Admin console: new **Exchange** tab (`AdminExchangePanel.tsx`)
- **Overview:** counts (6.3).
- **Listings:** search, filter, view, hold, restore, remove with a reason.
- **Reports:** the existing reports panel filtered to Exchange items, including the chat for reported exchanges (access logged).
- **Loans needing attention:** overdue, escalated and problem loans, with both families' details visible to admin.
- **Families:** suspend for 7, 30 or 90 days or permanently, with a reason; lift suspensions. Suspending closes listings and cancels requests, and both sides are notified.
- **Handover code locked:** reset the attempts.

---

## 10. Notifications

These go in the existing in-app bell (`CircleNotificationBell.tsx`), with `link_tab = 'exchange'` opening the right listing or chat.

| Type | To | When |
|---|---|---|
| `exchange_request` | Owner | New request |
| `exchange_accepted` / `exchange_declined` | Requester | Owner's decision |
| `exchange_offered` | Next family in the queue | The item was released to them (48 h to confirm) |
| `exchange_message` | Other side | New message (grouped, at most 1 every 10 minutes per chat) |
| `exchange_handover_reminder` | Both | 2 h before the agreed time |
| `exchange_handover_check` | Both | 24 h after the agreed time, if not completed |
| `exchange_cancelled` | Other side | Cancellation, no-show or not as described |
| `loan_due_soon` / `loan_overdue` | Borrower, plus owner for overdue | 3 days before, on the due date, and after |
| `loan_extension` | Owner, then borrower | Extension asked, then answered |
| `exchange_alert_match` | Alert owner | New listing matches (at most 1 per hour) |
| `listing_expiring` / `listing_paused` | Owner | 7 days before expiry; paused for no replies |
| `listing_removed` | Owner | Admin removed or held a listing |
| `exchange_review_ready` | Both | After completion: leave a review; later, reviews revealed |

---

## 11. Scheduled jobs

`exchangeJobs.ts`, every 15 minutes, started from `server.ts`.

| Job | Action |
|---|---|
| Offer timeout | `offered` with `offer_expires_at` passed → `expired`, then `exchange_release()` |
| Owner not responding | Pending requests unanswered for 48 h → remind the owner; 7 days → pause the listing and tell the requesters |
| Handover reminder | 2 h before `agreed_time` → both |
| Missed handover | 24 h after `agreed_time` with no completion → ask both "Did the handover happen?" (Done / No-show / Cancel) |
| Loans | 3 days before and on the due date → remind; day after → `overdue`; 14 days later → `escalated` (admin) |
| Listing expiry | 7 days before → "Still available?"; at `expires_at` → `expired` |
| Contact purge | `expires_at` passed → set `value` to empty and record `purged_at` |
| Chat purge | 90 days after close, not reported → delete messages |
| Alert matches | New listings since the last run → match saved alerts → combined notification |
| Review reveal | 7 days after completion → reveal a single submitted review |
| Suspension end | `exchange_suspended_until` passed → clear the suspension |

---

## 12. Special cases

| Case | Handling |
|---|---|
| Owner doesn't respond | Reminder at 48 h; listing paused at 7 days; requesters told |
| Requester doesn't show | Owner marks a no-show; the item goes to the next family in the queue. 2 no-shows in 60 days → 14-day break from requesting |
| Owner doesn't show | Requester marks a no-show; counted on the owner's record; same limit |
| Item not as described | Decline at the handover (no review penalty), or "Report a problem" within 3 days |
| Several families want it | Queue in request order; the owner may pick someone else (for example nearer) |
| Offered item not confirmed | Expires after 48 h; the next family is offered it |
| Swap partner backs out | Both items go back to available. Cancellation more than 24 h before the agreed time is not counted as a no-show |
| Loan not returned | Reminders, then overdue, then escalated to admin at 14 days. The borrower can't borrow again until it's resolved. No money involved |
| Loan returned damaged or lost | The owner reports a problem; admin follows up; noted on the borrower's record |
| Courier lost | Tracking required before "sent"; both prompted to settle it; repeated cases go to admin |
| Handover code wrong 5 times | Locked; admin resets. Can be cancelled meanwhile |
| Multiple copies | `quantity_remaining` goes down per completed handover; the listing stays available until it reaches 0 |
| Several children | Requests may say "for my Level B child"; never a name |
| Family moves PIN code | Listings stay in the circle until the family leaves it |
| Leaves or removed from circle | Listings closed, requests cancelled, loans flagged to admin, other side notified |
| Account deleted or blocked by admin | Listings hidden, requests cancelled, contacts deleted, other side notified |
| Suspended from Exchange | Listings closed, requests cancelled; can still read their own history |
| Listing goes stale | Expires at 60 days; one tap to renew |
| Duplicate or spam listings | Similar-title check per owner; daily limits; admin can remove |
| Prohibited item | Category rules and banned words at creation; reports; admin removes |
| Money asked for | Warning line in chat; `asked_for_money` report reason; repeat offenders suspended |
| Contact details pasted in chat | Hidden automatically; a notice suggests the opt-in phone share |
| Tutor or provider tries Exchange | Rejected (parent accounts only) |
| A child uses the parent's account | Exchange rules state it's for adults; doorstep checklist requires an adult to hand over |
| Copyright | Physical originals only; no PDFs or photocopies |

---

## 13. Frontend (`gharshala-ui`)

### 13.1 API client: `src/lib/api/exchange.ts`
Typed functions for every endpoint in 6.2, following `circleFeed.ts` and `circleMeetups.ts`; exported from `src/lib/api/index.ts`. Admin functions go in `src/lib/api/admin.ts` (or a new `adminExchange.ts`).

### 13.2 Components (`src/components/`)
| Component | Contents |
|---|---|
| `ExchangeSection.tsx` | Replaces the "coming soon" preview for the `exchange` tab in `FamilyDashboard.tsx`. Gates (verify ID, join a circle, accept the rules), a circle picker, and sub-tabs **Browse · Wanted · My listings · My requests · Loans** |
| `ExchangeRulesGate.tsx` | One-time rules: free only, circle only, public places, privacy, no payments, adults hand over |
| `ExchangeBrowse.tsx` | Filters and the listing grid; empty state "Be the first to share in your circle" |
| `ExchangeListingCard.tsx` | Photo, title, condition, type, first name, badges, locality and distance |
| `ExchangeListingDetail.tsx` | Photos, details, handover options and places. **Request** button, or the queue position if already reserved. Report |
| `ExchangeListingForm.tsx` | Steps: type → category (NIOS book picker) → details and condition → photos (guidance) → handover options and public places → review |
| `ExchangeWanted.tsx` | Wanted posts and "I have this" |
| `ExchangeRequestDialog.tsx` | Handover option, message, swap offer |
| `ExchangeMyListings.tsx` | My listings, requests, accept or decline, the queue, pause, renew, close |
| `ExchangeMyRequests.tsx` | Active, queued and history; confirm an offer |
| `ExchangeConversation.tsx` | Chat with system lines and the hidden-contact and scam notices; **plan** card (place and time); **contact** card (phone opt-in, address share); doorstep checklist; **handover code** (requester) or **enter code** (owner); courier fields; cancel, no-show, report |
| `ExchangeLoans.tsx` | Borrowed and lent; due dates; extend; mark returned; confirm return; report a problem |
| `ExchangeReviewDialog.tsx` | Thumbs and tags |
| `ExchangeAlerts.tsx` | Saved searches |
| `AdminExchangePanel.tsx` | Admin tab (section 9); added to `AdminDashboard.tsx` |

### 13.3 Links from other parts of the app
- **Notification bell:** handle `link_tab = 'exchange'` and open the listing or conversation.
- **Circle space (`CircleSpace.tsx`):** an "Exchange in this circle" strip (latest 4, plus "See all").
- **Meetups (`CircleMeetups.tsx`):** "Bring for exchange" when the handover option is a circle meetup.
- **Courses tab (`FamilyDashboard.tsx`):** "Find in my circle" beside each NIOS book; "List outgrown books" when a level is finished.
- **Dashboard tab label:** count of unread messages and open requests.
- **Coming Soon page:** unchanged (it already lists "Study material exchange").

### 13.4 Design
- Existing clay styles and the Circles component patterns.
- Mobile first; the chat is full screen on phones; buttons at least 44px.
- Status labels (Available, Reserved, Lent, Overdue, Held) always show colour **plus** icon and text.
- Plain wording throughout.

---

## 14. Testing

| Level | Covers |
|---|---|
| **Unit (`node:test`)** | `exchangeRules`: eligibility order, every allowed and blocked status change, queue order, loan dates and extensions, limits, category rules. `contactRedaction`: about 40 cases (Indian number formats, numbers in words, emails, UPI IDs, links) and false positives such as "B103", "10:30", "Class 5", "₹" |
| **Service tests** | The accept, release, confirm-offer and complete functions under concurrency (two accepts at once, two confirms); contact visibility (mutual phone, address only to the accepted party, withdraw, purge); circle-only access returns 404; parent-only routes reject tutor and provider tokens |
| **Backend checks** | `npm run typecheck && npm test && npm run build` |
| **UI checks** | `npx tsc --noEmit`, `npm test` |
| **Browser checks** | Mocked `**/api/v1/**`, desktop 1280 and mobile 390: gates, browse and filters, create (with NIOS picker), request, accept, queue offer, chat with hidden contacts and scam warning, plan, doorstep checklist, handover code, phone opt-in, address share, courier, loans, review, report, admin tab |
| **Live check** | Only with the product owner's permission, after the migration is applied: one listing and one request between two test parents in one circle, then cleaned up |

---

## 15. Rollout

1. **Feature switches:**
   - backend `EXCHANGE_ENABLED` (default `false`); routes return 404 when off;
   - UI `VITE_EXCHANGE_ENABLED`; when off, the current preview stays;
   - optional `EXCHANGE_CIRCLES`, a comma-separated allow-list of circle IDs for a first pilot (for example the Bhandup circle).
2. The product owner applies migration `036` in the Supabase SQL editor, then runs `notify pgrst, 'reload schema';`. Bucket `exchange-photos` is created by the migration, or on first upload as the feed does.
3. Backend deploy, with `sharp` added to `package.json`.
4. UI deploy with the switch on for the pilot circle, then all circles.
5. For the first 2 weeks, watch the admin Exchange tab, reports and overdue loans.

---

## 16. Assumptions to confirm before starting
1. **Several circles:** a listing goes in one circle, chosen by the owner. No cross-posting.
2. **Lending:** 1–8 weeks; at most 2 extensions; after return, the owner chooses whether to make it available again.
3. **Devices:** Give or Lend only, with a "factory reset done" tick.
4. **Swap:** included. The other side offers one of their listings or describes what they'd give.
5. **Wanted posts:** circle only. "I have this" creates a draft listing linked to the post.
6. **Digital resources** (parents' own notes): not in this release.
7. **`community_blocks` table:** drop it in the Exchange migration (unused since blocking was removed)?
8. **Email notifications:** not in this release (in-app only, like Circles).

---

## 17. Later ideas (not in this release)
- Selling with price caps (currently **not allowed**).
- Visibility beyond the circle (nearby families within X km, or everyone with courier).
- Blocking (currently **not included**).
- Drop-off partner points (tutor centres, libraries) with collection codes.
- Parents' own digital notes (with copyright rules).
- Email notifications, and community stats for launch areas.
- Combining items from several listings into one request.

---

## 18. Build checklist

**M1 · Foundations and listings**
- [ ] Migration `036`: all tables, constraints, indexes, RLS, bucket, functions, extensions to existing tables
- [ ] `exchangeRules.ts` and tests
- [ ] `listings.service.ts`, `photos.ts` (`sharp`), routes, schemas
- [ ] `GET /overview`, `POST /rules/accept`
- [ ] UI: `ExchangeSection`, `ExchangeRulesGate`, `ExchangeBrowse`, `ExchangeListingCard`, `ExchangeListingDetail`, `ExchangeListingForm`, `ExchangeWanted`, API client
- [ ] Browser check at desktop and mobile

**M2 · Requests, queue and chat**
- [ ] `requests.service.ts`, the accept, release and confirm-offer functions, concurrency tests
- [ ] `contactRedaction.ts` and tests; `chat.service.ts`
- [ ] UI: `ExchangeRequestDialog`, `ExchangeMyListings`, `ExchangeMyRequests`, `ExchangeConversation` (chat)

**M3 · Handover and contact sharing**
- [ ] `handover.service.ts` (plan, public-place check, doorstep checklist, code, complete function, courier)
- [ ] `contact.service.ts` (phone mutual opt-in, address, withdraw)
- [ ] UI: plan, contact and code cards in the conversation

**M4 · Swap, lending and reviews**
- [ ] Swap offer flow
- [ ] `loans.service.ts`; UI `ExchangeLoans`
- [ ] `reviews.service.ts`; badges; UI `ExchangeReviewDialog`

**M5 · Safety, admin, notifications, polish**
- [ ] Reports with the new target types and auto-hold
- [ ] Admin service, routes and `AdminExchangePanel`; access log; suspensions
- [ ] Notifications and bell links; `exchangeJobs.ts`
- [ ] Limits; saved alerts (`ExchangeAlerts`)
- [ ] Links from the circle space, meetups and Courses tab
- [ ] Feature switches; full test run (backend and UI); browser checks; plan updated with anything that changed
