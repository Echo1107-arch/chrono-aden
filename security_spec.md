# Firestore Security Specification — Хронометр Адена (Multi-Device Cloud Tracker)

## 1. Data Invariants
1. **Strict Single-Tenant Owner Isolation**: Every document under `/users/{userId}`, `/users/{userId}/devices/{deviceId}`, and `/users/{userId}/trackerReports/{reportId}` belongs strictly to `userId == request.auth.uid` with `request.auth.token.email_verified == true`. No cross-user read, list, write, or delete is ever permitted.
2. **Master Gate Relational Integrity**:
   - A `SyncedDevice` cannot be created unless its parent `/users/{userId}` workspace exists.
   - A `SyncedTrackerReport` cannot be created unless both its parent `/users/{userId}` workspace AND its source `/users/{userId}/devices/{deviceId}` document exist.
3. **Immutable Identity & Audit Fields**: `ownerId`, `deviceId`, `characterId`, and `createdAt` can never be mutated after creation.
4. **Temporal Integrity**: `createdAt`, `updatedAt`, and `lastSeenAt` MUST strictly equal `request.time` (server timestamps).
5. **Bounded Payload & Anti-Poisoning**: All path IDs match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), all strings have strict `.size()` caps matching `firebase-blueprint.json`, `consumables` array is bounded to `<= 24` entries with validated element shape, and no unknown/shadow keys are permitted (`keys().hasOnly(...)` + `affectedKeys().hasOnly(...)`).
6. **Zero PII Exposure**: No email, phone, or password fields are stored in Firestore documents; all reads are strictly owner-only.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Read**: User B attempts `get` on `/users/userA/trackerReports/dev1__chr1`. Expected: `PERMISSION_DENIED`.
2. **Unverified Email Write**: Authenticated user with `email_verified: false` attempts to create `/users/{uid}`. Expected: `PERMISSION_DENIED`.
3. **Shadow Field Injection (Ghost Field)**: Owner attempts to create `/users/{uid}` with extra field `isAdmin: true`. Expected: `PERMISSION_DENIED`.
4. **Identity Spoofing on Create**: Owner creates `/users/{uid}/devices/dev1` with `ownerId: "victimUid"`. Expected: `PERMISSION_DENIED`.
5. **Orphaned Tracker Report**: Owner creates `/users/{uid}/trackerReports/ghost__chr1` referencing a non-existent `deviceId: "ghost"`. Expected: `PERMISSION_DENIED`.
6. **Path ID Poisoning**: Owner attempts to create a device with a 200-char or slash/space-containing ID `bad id!@#`. Expected: `PERMISSION_DENIED`.
7. **Forged Client Timestamp**: Owner creates a device with `createdAt: Timestamp(2020-01-01)` instead of `serverTimestamp()`. Expected: `PERMISSION_DENIED`.
8. **Immutable Field Mutation**: Owner updates a `SyncedTrackerReport` attempting to change `createdAt` or `deviceId`. Expected: `PERMISSION_DENIED`.
9. **Value Poisoning on Whitelisted Update Key**: Owner updates `SyncedTrackerReport.adena` to a string `"999999"` or negative number `-50`. Expected: `PERMISSION_DENIED`.
10. **Unbounded Array / Resource Exhaustion**: Owner writes `consumables` with 50 items (`> 24`) or a 500-char `characterName`. Expected: `PERMISSION_DENIED`.
11. **Malformed Array Element**: Owner writes `consumables: ["not-a-map"]` instead of `{ name, count, isLow }`. Expected: `PERMISSION_DENIED`.
12. **Blanket Collection / Root Scrape**: Any user attempts `list` on `/users` or reads `/test/connection`. Expected: `PERMISSION_DENIED`.
