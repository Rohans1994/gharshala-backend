-- Science Lab: three more NIOS Level A experiments, for signed-in parents only.
-- Needs 20261219000038_science_labs.sql first.
-- Apply in the Supabase SQL editor. Then upload the how-to videos from gharshala-backend:
--   npm run upload:lab-videos -- day-night clean-hands save-the-pond

insert into public.science_labs
  (slug, stage_code, subject_code, lesson_number, title_en, title_hi, source_en, source_hi, blurb_en, blurb_hi,
   skills_en, skills_hi, minutes, entry_path, visibility, status, sort_order)
values
  ('day-night', 'LEVEL_A', 'A102', 6,
   'Why do we have day and night?', 'दिन और रात क्यों होते हैं?',
   'EVS · Lesson 6 · Sun-Moon-Stars, Day-Night and Seasons', 'पर्यावरण · पाठ 6 · सूर्य-चंद्रमा-तारे, दिन-रात और ऋतुएँ',
   'Spin the Earth in front of the Sun to see why India has day when the USA has night. Then move the Earth around the Sun to see how its tilt brings summer and winter.',
   'सूरज के सामने पृथ्वी घुमाओ और देखो कि भारत में दिन होने पर अमेरिका में रात क्यों होती है। फिर पृथ्वी को सूरज के चारों ओर घुमाकर देखो कि उसका झुकाव गर्मी और सर्दी कैसे लाता है।',
   array['Spin of the Earth', 'Day and night', 'Seasons game'],
   array['पृथ्वी का घूमना', 'दिन और रात', 'मौसम का खेल'],
   10, '/labs/day-night/index.html', 'members', 'published', 12),
  ('clean-hands', 'LEVEL_A', 'A102', 9,
   'Which wash removes the germs?', 'कौन-सी धुलाई कीटाणु हटाती है?',
   'EVS · Lesson 9 · Care and cleanliness of external organs', 'पर्यावरण · पाठ 9 · बाहरी अंगों की देखभाल और सफ़ाई',
   'Wash germy hands with water only or with soap, for 5 or 20 seconds, and count the germs left. Then help friends pick a toothbrush, comb, nail cutter and more.',
   'कीटाणु वाले हाथों को सिर्फ़ पानी से या साबुन से, 5 या 20 सेकंड धोओ, और बचे कीटाणु गिनो। फिर दोस्तों को टूथब्रश, कंघी, नेल कटर जैसी चीज़ें चुनने में मदद करो।',
   array['Predict and test', 'Soap and 20 seconds', 'Body care helper game'],
   array['अनुमान और जाँच', 'साबुन और 20 सेकंड', 'शरीर की देखभाल का खेल'],
   10, '/labs/clean-hands/index.html', 'members', 'published', 14),
  ('save-the-pond', 'LEVEL_A', 'A102', 5,
   'Can we save the pond?', 'क्या हम तालाब बचा सकते हैं?',
   'EVS · Lessons 4 and 5 · Environment and its conservation', 'पर्यावरण · पाठ 4 और 5 · पर्यावरण और उसका संरक्षण',
   'A pond is sick from plastic, a dirty drain and soap. Choose what to fix, guess if it will become healthy, and watch fish, frogs and lotus come back.',
   'प्लास्टिक, गंदी नाली और साबुन से एक तालाब बीमार है। चुनो क्या ठीक करना है, अनुमान लगाओ कि वह स्वस्थ होगा या नहीं, और मछलियों, मेंढकों और कमल को लौटते देखो।',
   array['Pollution and its causes', 'Saving a pond', 'Green helper game'],
   array['प्रदूषण और उसके कारण', 'तालाब बचाना', 'हरित सहायक खेल'],
   10, '/labs/save-the-pond/index.html', 'members', 'published', 16)
on conflict (slug) do nothing;

notify pgrst, 'reload schema';
