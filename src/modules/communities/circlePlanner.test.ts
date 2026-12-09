import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  circleName,
  cleanOfficeName,
  haversineKm,
  parseCsv,
  parsePincodeDirectoryCsv,
  planCircles,
  slugify,
  summariseCircle,
  type PincodeLocation,
} from './circlePlanner';
import { planCirclesBody, updateCircleBody } from './communities.schemas';

const loc = (pincode: string, latitude: number, longitude: number, officeName: string | null = null): PincodeLocation => ({
  pincode,
  officeName,
  district: 'Mumbai',
  state: 'Maharashtra',
  latitude,
  longitude,
  postOfficeCount: 1,
});

// Approximate centroids (synthetic fixtures for tests).
const ANDHERI = loc('400053', 19.1365, 72.8296, 'Andheri West');
const JUHU = loc('400049', 19.1075, 72.8263, 'Juhu');
const GOREGAON = loc('400062', 19.1663, 72.8526, 'Goregaon West');
const THANE = loc('400601', 19.1972, 72.9722, 'Thane');
const PUNE = loc('411001', 18.5196, 73.8553, 'Pune City');
const LOCATIONS = new Map([ANDHERI, JUHU, GOREGAON, THANE, PUNE].map((l) => [l.pincode, l]));

describe('PIN directory CSV', () => {
  it('parses quoted CSV fields and line endings', () => {
    assert.deepEqual(parseCsv('a,"b, c","d ""q"""\r\n1,2,3\n'), [
      ['a', 'b, c', 'd "q"'],
      ['1', '2', '3'],
    ]);
  });

  it('cleans post office names', () => {
    assert.equal(cleanOfficeName('Andheri West S.O'), 'Andheri West');
    assert.equal(cleanOfficeName('KHAR DANDA B.O'), 'Khar Danda');
    assert.equal(cleanOfficeName('Mumbai G.P.O.'), 'Mumbai GPO');
    assert.equal(cleanOfficeName('Kidwai Nagar S.O (Mumbai)'), 'Kidwai Nagar');
    assert.equal(cleanOfficeName('  '), null);
  });

  it('builds one centroid per PIN from delivery offices, skipping bad coordinates', () => {
    const csv = [
      'circlename,regionname,divisionname,officename,pincode,officetype,delivery,district,statename,latitude,longitude',
      'Maharashtra,Mumbai,Mumbai West,Versova B.O,400053,BO,Delivery,MUMBAI,MAHARASHTRA,19.1400,72.8200',
      'Maharashtra,Mumbai,Mumbai West,Andheri West S.O,400053,SO,Delivery,MUMBAI,MAHARASHTRA,19.1360,72.8300',
      'Maharashtra,Mumbai,Mumbai West,Andheri Ext B.O,400053,BO,Non Delivery,MUMBAI,MAHARASHTRA,19.2000,72.9000',
      'Maharashtra,Mumbai,Mumbai West,Nowhere B.O,400099,BO,Delivery,MUMBAI,MAHARASHTRA,NA,NA',
      'Maharashtra,Mumbai,Mumbai West,Ocean B.O,400098,BO,Delivery,MUMBAI,MAHARASHTRA,0,0',
    ].join('\n');
    const { locations, skippedRows } = parsePincodeDirectoryCsv(csv);
    assert.equal(skippedRows, 2);
    assert.equal(locations.length, 1);
    assert.deepEqual(locations[0], {
      pincode: '400053',
      officeName: 'Andheri West',
      district: 'Mumbai',
      state: 'Maharashtra',
      latitude: 19.138, // median of the two delivery offices
      longitude: 72.825,
      postOfficeCount: 3,
    });
  });

  it('rejects files without coordinates', () => {
    assert.throws(() => parsePincodeDirectoryCsv('officename,pincode\nX,400053\n'), /latitude and longitude/);
  });
});

describe('circle planning', () => {
  it('measures great-circle distance in km', () => {
    assert.ok(Math.abs(haversineKm(ANDHERI, JUHU) - 3.25) < 0.1);
    assert.ok(Math.abs(haversineKm(ANDHERI, PUNE) - 128) < 3); // straight line, not road distance
  });

  it('names and slugs circles', () => {
    assert.equal(circleName(ANDHERI), 'Andheri West Circle');
    assert.equal(circleName({ pincode: '400001', officeName: null, district: null }), 'PIN 400001 Circle');
    assert.equal(slugify('Andheri West-400053'), 'andheri-west-400053');
  });

  it('groups nearby families into one 10 km circle and keeps far areas separate', () => {
    const plan = planCircles({
      demand: [
        { pincode: '400053', families: 4 },
        { pincode: '400049', families: 2 },
        { pincode: '400062', families: 1 },
        { pincode: '400601', families: 3 },
        { pincode: '411001', families: 1 },
        { pincode: '999999', families: 2 }, // no coordinates
      ],
      locations: LOCATIONS,
      radiusKm: 10,
      minFamilies: 3,
    });
    assert.equal(plan.circles.length, 2);
    const [west, thane] = plan.circles;
    assert.equal(west.centerPincode, '400053');
    assert.equal(west.name, 'Andheri West Circle');
    assert.equal(west.slug, 'andheri-west-400053');
    assert.equal(west.families, 7);
    assert.deepEqual(west.demandPincodes.map((p) => p.pincode), ['400053', '400049', '400062']);
    assert.equal(thane.centerPincode, '400601');
    assert.equal(thane.families, 3);
    // Pune has 1 family: not enough for its own circle yet.
    assert.deepEqual(plan.waiting, [{ pincode: '411001', families: 1 }]);
    assert.deepEqual(plan.missingCoordinates, ['999999']);
  });

  it('skips areas already inside an existing circle', () => {
    const plan = planCircles({
      demand: [
        { pincode: '400053', families: 5 },
        { pincode: '400601', families: 4 },
      ],
      locations: LOCATIONS,
      existingCircles: [{ latitude: ANDHERI.latitude, longitude: ANDHERI.longitude, radiusKm: 10 }],
      minFamilies: 1,
    });
    assert.deepEqual(plan.alreadyCovered, ['400053']);
    assert.deepEqual(plan.circles.map((c) => c.centerPincode), ['400601']);
  });

  it('honours the radius', () => {
    const tight = planCircles({
      demand: [
        { pincode: '400053', families: 2 },
        { pincode: '400049', families: 2 },
      ],
      locations: LOCATIONS,
      radiusKm: 2,
      minFamilies: 1,
    });
    assert.equal(tight.circles.length, 2);
  });

  it('avoids slug clashes with existing circles', () => {
    const plan = planCircles({
      demand: [{ pincode: '400053', families: 3 }],
      locations: LOCATIONS,
      takenSlugs: new Set(['andheri-west-400053']),
    });
    assert.equal(plan.circles[0].slug, 'andheri-west-circle-400053-2');
  });
});

describe('circle statistics', () => {
  it('counts families and children by NIOS stage within the radius', () => {
    const point = (l: PincodeLocation, stages: ('LEVEL_A' | 'LEVEL_B' | 'SECONDARY_10')[]) => ({
      pincode: l.pincode,
      latitude: l.latitude,
      longitude: l.longitude,
      stages,
    });
    const stats = summariseCircle({ latitude: ANDHERI.latitude, longitude: ANDHERI.longitude, radiusKm: 10 }, [
      point(ANDHERI, ['LEVEL_A', 'LEVEL_B']),
      point(JUHU, ['LEVEL_A']),
      point(THANE, ['SECONDARY_10']), // about 16 km away
      point(GOREGAON, []),
    ]);
    assert.equal(stats.families, 3);
    assert.deepEqual(stats.stageCounts, { LEVEL_A: 2, LEVEL_B: 1, LEVEL_C: 0, SECONDARY_10: 0, NOT_SURE: 0 });
  });
});

describe('circle request validation', () => {
  it('defaults and bounds the planning options', () => {
    assert.deepEqual(planCirclesBody.parse({}), { radiusKm: 10, minFamilies: 3 });
    assert.deepEqual(planCirclesBody.parse({ radiusKm: '7.25', minFamilies: '2' }), { radiusKm: 7.3, minFamilies: 2 });
    assert.equal(planCirclesBody.safeParse({ radiusKm: 0 }).success, false);
    assert.equal(planCirclesBody.safeParse({ radiusKm: 80 }).success, false);
    assert.equal(planCirclesBody.safeParse({ minFamilies: 0 }).success, false);
  });

  it('accepts partial circle updates only', () => {
    assert.deepEqual(updateCircleBody.parse({ status: 'active', name: '  Sion & Dadar Circle ' }), {
      status: 'active',
      name: 'Sion & Dadar Circle',
    });
    assert.deepEqual(updateCircleBody.parse({ description: '' }), { description: null });
    assert.equal(updateCircleBody.safeParse({}).success, false);
    assert.equal(updateCircleBody.safeParse({ status: 'deleted' }).success, false);
    assert.equal(updateCircleBody.safeParse({ name: 'ab' }).success, false);
  });
});
