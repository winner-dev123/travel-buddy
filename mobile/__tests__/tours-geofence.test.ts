// req: GUIDE-005
import {
  distanceMeters,
  MAX_ACCURACY_M,
  stopToTrigger,
  type Fence,
} from '@/features/tours/geofence';

// Points a given distance north of Lisbon's Praça do Comércio.
const ORIGIN = { lat: 38.7075, lng: -9.1364 };
const north = (metres: number) => ({ lat: ORIGIN.lat + metres / 111_195, lng: ORIGIN.lng });

const fences: Fence[] = [
  { id: 's1', ...ORIGIN, radiusM: 40 },
  { id: 's2', ...north(60), radiusM: 40 },
];
const none = new Set<string>();

it('measures great-circle distances in metres', () => {
  expect(distanceMeters(ORIGIN, ORIGIN)).toBe(0);
  expect(distanceMeters(ORIGIN, north(100))).toBeCloseTo(100, 0);
  // Lisbon to Porto is about 274 km as the crow flies.
  expect(distanceMeters(ORIGIN, { lat: 41.1496, lng: -8.611 }) / 1000).toBeCloseTo(274, -1);
});

it('reaches a stop inside its radius and not outside it', () => {
  expect(stopToTrigger({ ...north(25), accuracyM: 10 }, [fences[0]!], none)).toBe('s1');
  expect(stopToTrigger({ ...north(45), accuracyM: 10 }, [fences[0]!], none)).toBeNull();
});

it('does not add the accuracy to the radius, so a rough fix never reaches a stop early', () => {
  // 50 m away with ±30 m accuracy might be inside, but isn't known to be.
  expect(stopToTrigger({ ...north(-50), accuracyM: 30 }, fences, none)).toBeNull();
});

it('ignores imprecise fixes', () => {
  expect(stopToTrigger({ ...ORIGIN, accuracyM: MAX_ACCURACY_M + 1 }, fences, none)).toBeNull();
  expect(stopToTrigger({ ...ORIGIN, accuracyM: Number.NaN }, fences, none)).toBeNull();
  // More than twice the radius can't tell inside from outside a 40 m stop.
  expect(stopToTrigger({ ...ORIGIN, accuracyM: 81 }, fences, none)).toBeNull();
  expect(stopToTrigger({ ...ORIGIN, accuracyM: 80 }, fences, none)).toBe('s1');
});

it('takes a fix without an accuracy at face value', () => {
  expect(stopToTrigger({ ...ORIGIN, accuracyM: null }, fences, none)).toBe('s1');
});

it('triggers each stop once and picks the nearest when several are reached', () => {
  // 35 m north: inside both stops (35 m from s1, 25 m from s2); s2 is nearer.
  const fix = { ...north(35), accuracyM: 5 };
  expect(stopToTrigger(fix, fences, none)).toBe('s2');
  expect(stopToTrigger(fix, fences, new Set(['s2']))).toBe('s1');
  expect(stopToTrigger(fix, fences, new Set(['s1', 's2']))).toBeNull();
});

it('prefers the earlier stop on a tie', () => {
  const twins: Fence[] = [
    { id: 'a', ...ORIGIN, radiusM: 30 },
    { id: 'b', ...ORIGIN, radiusM: 30 },
  ];
  expect(stopToTrigger({ ...ORIGIN, accuracyM: 5 }, twins, none)).toBe('a');
});
