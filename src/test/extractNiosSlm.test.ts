/**
 * Unit tests for the NIOS SLM extractor parser, using a small synthetic book laid out the way
 * NIOS OBE SLM PDFs are (printed page number first on each page, Contents table, "Let's do and learn").
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extractBookFromPages } from '../../scripts/extractNiosSlm';

const pages: string[][] = [
  ['Open Basic Education (Adult) Environmental Studies Level - A (A 102)'],
  [
    'Sl. No. Title of Lesson Page No.',
    '1. Concept of Family and Interpersonal Relations 1',
    '2. Our Festivals 4',
    'Assessment Sheet - 1 6',
    'Contents',
  ],
  // Lesson 1 starts at printed page 1 = PDF page 3
  [
    '1',
    '1',
    'Concept of Family and',
    'Interpersonal Relations',
    'We will learn in this lesson',
    '\uF0B7 The concept of a family',
    '\uF0B7 The importance of relations in a family',
    'A man does not live alone. He has a family and a society to fulfill his needs for companionship.',
    '1.1 What is a Family?',
    'A family is the smallest unit of a society.',
  ],
  ['2', '1.2 Respect for Elders', 'Elders are the backbone of the family.'],
  [
    '3',
    'Exercise',
    '1. Who all are there in your family?',
    '2. Write two good things about a joint family.',
    "Let's do and learn",
    '1. Listen to the childhood instance of an elder and write it',
    'in your own words.',
    'ANSWERS',
    '1.1 (i) Two',
  ],
  ['4', '2', 'Our Festivals', '2.1 Holi', 'Holi is the festival of colours.'],
  ['5', 'Exercise', '1. Name two festivals.'],
  ['6', 'Assessment Sheet - 1', '1. Answer the questions.'],
];

describe('extractBookFromPages', () => {
  const book = extractBookFromPages('A102', 'https://example.test/evs.pdf', pages);

  it('detects the adult edition and the contents page', () => {
    assert.equal(book.edition, 'adult');
    assert.equal(book.needsOcr, false);
    assert.equal(book.tocPdfPage, 2);
    assert.deepEqual(book.nonLessonEntries, [{ label: 'Assessment Sheet - 1', printedPage: 6 }]);
  });

  it('maps lessons to real PDF page ranges using printed page numbers', () => {
    assert.equal(book.lessons.length, 2);
    const [l1, l2] = book.lessons;
    assert.equal(l1.title, 'Concept of Family and Interpersonal Relations');
    assert.equal(l1.pdfStartPage, 3);
    assert.equal(l1.pdfEndPage, 5);
    assert.equal(l1.titleVerifiedOnPage, true);
    assert.equal(l2.pdfStartPage, 6);
    assert.equal(l2.pdfEndPage, 7); // stops before the assessment sheet
  });

  it('extracts objectives, sections, exercises and the official activity', () => {
    const l1 = book.lessons[0];
    assert.deepEqual(l1.objectives, [
      'The concept of a family',
      'The importance of relations in a family',
    ]);
    assert.deepEqual(l1.sections, ['1.1 What is a Family?', '1.2 Respect for Elders']);
    assert.equal(l1.exerciseQuestionCount, 2);
    assert.equal(l1.officialActivities.length, 1);
    assert.equal(l1.officialActivities[0].kind, "Let's do and learn");
    assert.equal(l1.officialActivities[0].pdfPage, 5);
    assert.equal(
      l1.officialActivities[0].text,
      '1. Listen to the childhood instance of an elder and write it in your own words.'
    );
    assert.equal(book.lessons[1].officialActivities.length, 0);
  });

  it('handles title images, offset section numbering and "Come, let\'s do" activities', () => {
    const offsetBook = extractBookFromPages('B103', 'x', [
      ['Open Basic Education (Adult) MATHEMATICS Level - B'],
      ['Sl. No. Title of Lesson Page No.', '1. NUMBERS 1', '2. PERIMETER, AREAAND VOLUME 3', 'Contents'],
      ['1', '1', 'NUMBERS', 'From this lesson, you will learn:', '\uF0B7 Reading big numbers', '1.1 Place Value', 'Text.'],
      ['2', 'Exercise', '1. Write 345 in words.'],
      // Lesson 2: title is an image (absent), sections use the "6.x" prefix
      ['3', 'From this lesson, you will learn', '\uF0B7 Meaning of perimeter', '6.1 Let us learn the meaning of perimeter', 'Text.'],
      ['4', '6.2 Area of a Rectangle', "Come, let's do and observe", 'Measure the length of your room with a rope.', 'Answers'],
    ]);
    const [l1, l2] = offsetBook.lessons;
    assert.equal(l1.objectives[0], 'Reading big numbers');
    assert.equal(l2.pdfStartPage, 5);
    assert.equal(l2.titleVerifiedOnPage, false);
    assert.deepEqual(l2.sections, ['6.1 Let us learn the meaning of perimeter', '6.2 Area of a Rectangle']);
    assert.equal(l2.officialActivities[0].kind, "Come, let's do and observe");
    assert.equal(l2.officialActivities[0].text, 'Measure the length of your room with a rope.');
  });

  it('flags scanned books for OCR instead of guessing', () => {
    const scanned = extractBookFromPages('C105', 'x', [[''], [''], ['']]);
    assert.equal(scanned.needsOcr, true);
    assert.equal(scanned.lessons.length, 0);
  });
});
