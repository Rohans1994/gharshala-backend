# Custom subject curriculum (AI-generated chapters and projects)

Status: in progress · Owner: GharShalaHub · Migration: `20261221000041_custom_subject_curriculum.sql`

## Problem

When a parent adds their own subject in the quiz (e.g. "Chess", "French", "Carnatic Music"), the app has
no syllabus for it. Only the name is saved (inside the timetable's quiz answers). Weekday topics,
Tests-tab lessons and weekend projects are three different generic templates that do not match each
other, and nothing is stored in the backend.

## Decisions (agreed with the product owner)

| Topic | Decision |
|---|---|
| Storage | Each child's custom subjects and their chapters are stored in backend tables. |
| Start | The curriculum is generated automatically and used **right away**; no parent approval step. |
| Parent edits | Parents can edit a chapter (title, summary, project title). |
| Regeneration | **2 regenerations per subject**. A failed or template-only plan can be retried without using one. |
| Categories | **No subject categories.** One general reference note (Indian school stages + teaching fundamentals) for every subject. |
| Shared library | **Not now.** No sharing of curricula between families. |
| Chapter continuation | **Same as other subjects**: chapters are spread evenly over the plan's target weeks (week-based pacing), not driven by completed chapters. |
| Placement quiz / adapting from test scores | **Not now.** |
| Tests | Same as other subjects: tests are generated from the chapter's contents and scored against the correct answers. |

## Matching the child's standard

- NIOS level → class equivalent → NCF (2022/2023) stage, plus the child's actual age:
  - Level A (≈ Class 1–3) and Level B (≈ Class 4–5) → Foundational/Preparatory: play- and activity-based, concrete before abstract, short tasks.
  - Level C (≈ Class 6–8) → Middle: concepts, experiments, reasoning, simple research.
  - Secondary (Class 9–10) → Secondary: analysis, independent projects.
- The child is assumed to be a beginner in the subject (no placement quiz).

## Size of the plan

`chapters = round(targetWeeks × sessionsPerWeek ÷ 3)`, kept between 8 and 16. `sessionsPerWeek` is the
number of weekday sessions the timetable gives the subject (default 2). Each chapter is taught through
the four session types of the study rules: learn (an adult introduces it), practice, revise, explore.
The last chapter is a showcase project.

## Generation (backend, Claude first, Gemini as fallback)

1. **Outline** (one call): per chapter a title, summary, 2–3 learning goals ("can do" statements that
   progress from remember/understand to apply/create), key ideas, kind (theory / skill / practical).
2. **Chapter details** (batches of 4 chapters): a plan for each session type, whether an adult must lead
   it and safety notes, one weekend project (title, steps, low-cost materials, outcome, success
   checklist) and 3–5 check questions.
3. **Checks before saving**: format, chapter count, no duplicate titles, goals present, every chapter has
   a project and questions. Practicals mentioning tools, heat, flames, cooking, chemicals or electricity
   are **always** marked adult-led with a safety note (enforced in code, not left to the AI).
4. **Fallback**: if no AI provider is configured or the outline fails, a template plan is saved
   (`source = template`) so the timetable still works; it can be retried for free.

Generation runs in the background: the request returns immediately with `status = generating`; the app
polls until the plan is `ready` (the outline is usable as soon as it is saved, `status = detailing`).

Wording in the app: "AI-drafted plan". The app never claims board approval; custom subjects are
enrichment and do not count towards NIOS exams.

## Data model

- `custom_subjects`: kid, parent, `subject_code` (`CUSTOM-<NAME>`, same code the Tests tab already uses),
  name, stage, child age, chapter count, status (generating / detailing / ready / failed), source
  (ai / template), provider, regenerations used, generation input, timestamps. Unique per kid + code.
- `custom_subject_chapters`: chapter number, title, summary, goals, key ideas, kind, session plan,
  adult-led, safety notes, project, check questions, edited-by-parent flag.
- Tests and chapter progress reuse `lesson_tests`, `kid_test_attempts`, `kid_lesson_progress` with the
  subject code `CUSTOM-<NAME>` and the real chapter number.

## API (`/api/v1/custom-subjects`, parent token)

| Method | Path | Purpose |
|---|---|---|
| GET | `/kids/:kidId` | The child's custom subjects with chapters |
| POST | `/kids/:kidId` | Ensure a curriculum exists for a subject (starts generation if new) |
| POST | `/kids/:kidId/:subjectId/regenerate` | Regenerate (max 2 per subject) |
| PATCH | `/kids/:kidId/:subjectId/chapters/:chapterNumber` | Parent edit of a chapter |

## App changes

- **Timetable**: weekday topics come from the stored chapter list, paced over the target weeks like NIOS
  subjects. A chapter marked adult-led makes that subject's sessions adult-led that week.
- **Weekend**: the current chapter's project, with the same unlock rules as NIOS projects.
- **Courses tab**: the subject's chapters, projects and a curriculum panel (status, edit, regenerate).
- **Tests tab**: the same chapters; the backend writes test questions from the stored chapter content.

## Phases

1. Storage, automatic outline generation, parent editing, 2-regeneration limit, timetable on the stored chapters.
2. Chapter details and projects; Tests tab on the same chapters; week-based chapter pacing (as other subjects).
3. Tests created from the chapter contents and scored by correct answers (as other subjects).

Out of scope for now: shared library, placement quiz, adapting from test scores, subject categories.
