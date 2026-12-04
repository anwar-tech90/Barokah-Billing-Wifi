# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants
1. Every document in `/users/{userId}` and its subcollections (`/workspaces/{workspaceKey}`, `/workspaces/{workspaceKey}/activities/{activityId}`) MUST belong to a verified authenticated user (`request.auth.uid == userId` and `request.auth.token.email_verified == true`), or a verified system admin.
2. Subcollections MUST check parent ownership via `get(/databases/$(database)/documents/users/$(userId)).data.ownerUid == request.auth.uid` on single-document operations (`get`, `create`, `update`, `delete`), while `list` checks `resource.data.ownerUid == request.auth.uid`.
3. `ownerUid`, `usernameKey`, and `createdAt` MUST remain immutable after creation (`createdAt == request.time` on create; `updatedAt == request.time` on create/update).
4. Every string, list, and path variable MUST enforce explicit size and format checks (`isValidId`, `.size() <= MAX`), including bounded `deposits` (`<= 1000`) and `managedUsers` (`<= 500`).
5. Activity logs are append-only by owners (`allow update: if false` for non-admin; `allow delete` only by owner/admin).

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read/write to `/users/uid1/workspaces/abrizam`.
2. Reading `/users/victimUid` as signed-in `attackerUid`.
3. Creating `/users/attackerUid` with `ownerUid: "victimUid"` (identity spoofing).
4. Creating `/users/attackerUid` with extra shadow field `isAdmin: true`.
5. Creating `/users/attackerUid/workspaces/abrizam` when parent `/users/attackerUid` does not exist.
6. Creating workspace with oversized `displayName` (> 120 chars) or non-array `customers`.
7. Creating workspace with forged client `createdAt` timestamp instead of `request.time`.
8. Updating workspace `ownerUid` or `createdAt` to mutate ownership/history.
9. Updating workspace without updating `updatedAt == request.time`.
10. Listing `/users/victimUid/workspaces` without matching `ownerUid == request.auth.uid`.
11. Injecting 1KB junk path variable into `workspaceKey` or `activityId`.
12. Creating activity log with invalid `category` enum value or updating an existing activity log (`update` denied).
