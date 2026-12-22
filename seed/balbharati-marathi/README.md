# Marathi (A111 / B111 / C111): Balbharati second-language books

NIOS publishes no Marathi book for OBE Levels A–C, so Marathi follows the official Maharashtra
Balbharati books for **Marathi as a second language in English-medium schools** (2026 syllabus,
https://books.ebalbharati.in/). Each level uses every class book it covers, in order:

| Level | Books (class) |
|---|---|
| A111 | शिकू मराठी आनंदाने 1, 2, 3 |
| B111 | शिकू मराठी आनंदाने 4, मराठी सुलभभारती 5 |
| C111 | शिकू मराठी आनंदाने 6, मराठी सुलभभारती 7, 8 |

**Rights:** the books belong to the Maharashtra State Bureau of Textbook Production and Curriculum
Research ("cannot be quoted without written permission"). Until permission is obtained only lesson
titles, their order and links to the official PDFs are used — no book text in the app or in AI prompts.

Files:
- `books.json`: lesson titles, printed pages and PDF pages of the 8 books (from the contents pages,
  checked against OCR of every lesson's first page).
- `projects.draft.json`: one AI-drafted weekend project per study unit (our own content, from the
  lesson titles only). `reviewed: false` until a Marathi teacher has checked them.

Rebuild:
1. `npm run draft:marathi-projects` (only new units; `-- --force` redrafts all)
2. `npm run build:marathi-catalog` → `src/data/balbharatiMarathiCatalog.ts` (backend and UI)

Units: consecutive lessons of one book are grouped so a level has about 2 study sessions of new
material a week at its ideal plan length (A 32, B 40, C 47 units) — see `scripts/balbharatiMarathiUnits.ts`.
Projects whose steps or materials mention tools, heat, water, climbing, swings … are marked adult-led.
