/**
 * Phase 0 Security TDD specification for Firestore rules (/firestore.rules).
 * Validates all 12 "Dirty Dozen" adversarial payloads against the Eight Pillars.
 * Run against the Firebase Firestore Emulator with @firebase/rules-unit-testing.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  actor: { uid: string; emailVerified: boolean } | null;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Cross-tenant report read by non-owner',
    actor: { uid: 'userB', emailVerified: true },
    operation: 'get',
    path: '/users/userA/trackerReports/dev1__chr1',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified email workspace create',
    actor: { uid: 'userA', emailVerified: false },
    operation: 'create',
    path: '/users/userA',
    payload: { ownerId: 'userA', displayName: 'Player' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Shadow ghost field injection (isAdmin)',
    actor: { uid: 'userA', emailVerified: true },
    operation: 'create',
    path: '/users/userA',
    payload: { ownerId: 'userA', displayName: 'Player', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Owner UID spoofing on device create',
    actor: { uid: 'userA', emailVerified: true },
    operation: 'create',
    path: '/users/userA/devices/dev1',
    payload: { ownerId: 'userB', deviceId: 'dev1', name: 'PC1', platform: 'desktop' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Orphaned tracker report referencing nonexistent device',
    actor: { uid: 'userA', emailVerified: true },
    operation: 'create',
    path: '/users/userA/trackerReports/ghost__chr1',
    payload: { ownerId: 'userA', deviceId: 'ghost', characterId: 'chr1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Path ID poisoning with invalid characters',
    actor: { uid: 'userA', emailVerified: true },
    operation: 'create',
    path: '/users/userA/devices/bad id!@#',
    payload: { ownerId: 'userA', deviceId: 'bad id!@#', name: 'PC1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Client-forged timestamp instead of serverTimestamp',
    actor: { uid: 'userA', emailVerified: true },
    operation: 'create',
    path: '/users/userA/devices/dev1',
    payload: { ownerId: 'userA', deviceId: 'dev1', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Immutable createdAt/deviceId mutation on report update',
    actor: { uid: 'userA', emailVerified: true },
    operation: 'update',
    path: '/users/userA/trackerReports/dev1__chr1',
    payload: { deviceId: 'dev2', adena: 100 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Value poisoning with invalid type on whitelisted adena field',
    actor: { uid: 'userA', emailVerified: true },
    operation: 'update',
    path: '/users/userA/trackerReports/dev1__chr1',
    payload: { adena: '999999' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Unbounded consumables array (> 24 items)',
    actor: { uid: 'userA', emailVerified: true },
    operation: 'update',
    path: '/users/userA/trackerReports/dev1__chr1',
    payload: {
      consumables: Array.from({ length: 30 }, (_, i) => ({
        name: `Item ${i}`,
        count: 1,
        isLow: false,
      })),
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Malformed consumables element (string instead of map)',
    actor: { uid: 'userA', emailVerified: true },
    operation: 'update',
    path: '/users/userA/trackerReports/dev1__chr1',
    payload: { consumables: ['corrupted'] },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Blanket list scrape on /users collection',
    actor: { uid: 'userA', emailVerified: true },
    operation: 'list',
    path: '/users',
    expected: 'PERMISSION_DENIED',
  },
];
