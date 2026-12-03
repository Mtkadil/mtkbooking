# Security Specification — Brera Barba Firestore Rules

## Data Invariants
1. **Master Chair Invariant**: Only the 3 salon chairs (`poltrona-1`, `poltrona-2`, `poltrona-3`) can be configured or booked; any unknown `chairId` or malformed path ID is rejected.
2. **Booking Identity & PII Isolation**: Every `/bookings/{bookingId}` document stores PII (`clientName`, `clientEmail`, `clientPhone`) and MUST carry `ownerId == request.auth.uid` on creation. Non-admin users can only `get`, `list` (with `resource.data.ownerId == request.auth.uid`), `create`, or cancel their own booking (`status == 'confirmed' -> 'cancelled'`).
3. **Terminal State Locking**: Once a booking reaches `completed`, `cancelled`, or `blocked`, non-admin users cannot update or reactivate it.
4. **Admin Bootstrapping & Spoofing Guard**: Admin access is granted only when `request.auth.token.email_verified == true && request.auth.token.email == 'mtkadil@gmail.com'` or an explicit `/admins/$(request.auth.uid)` record exists. Self-creation of `/admins/{uid}` is forbidden (`allow write: if false`).
5. **Temporal Integrity**: `createdAt`, `updatedAt`, and `sentAt` must equal `request.time` on writes, and `createdAt`/`ownerId` are immutable on update.
6. **Strict Schema & No Ghost Fields**: Every collection validates required keys (`hasAll`) and allowed keys (`hasOnly`), strict string sizes, and enum/regex boundaries matching `firebase-blueprint.json`.

## Dirty Dozen Adversarial Payloads
1. **Unauthenticated Booking Create**: `auth = null` attempting `create /bookings/bk-1`. Expected: `PERMISSION_DENIED`.
2. **Unverified Email Admin Spoof**: `auth = { uid: 'u1', token: { email: 'mtkadil@gmail.com', email_verified: false } }` attempting `list /bookings`. Expected: `PERMISSION_DENIED`.
3. **Cross-Tenant OwnerId Spoofing**: Authenticated user `u1` creating `/bookings/bk-2` with `ownerId: 'u2'`. Expected: `PERMISSION_DENIED`.
4. **Shadow / Ghost Field Injection**: Authenticated user `u1` creating `/bookings/bk-3` with extra field `isAdminApproved: true`. Expected: `PERMISSION_DENIED`.
5. **Client Self-Privilege Escalation**: Authenticated user `u1` creating `/admins/u1` with `{ role: 'admin' }`. Expected: `PERMISSION_DENIED`.
6. **PII Blanket Read / Query Scraping**: Non-admin user `u1` executing `get /bookings/bk-other` or unbounded `list /bookings`. Expected: `PERMISSION_DENIED`.
7. **Path ID Poisoning**: Creating `/bookings/invalid..id/slash` or a 200-char document ID. Expected: `PERMISSION_DENIED`.
8. **Value / Resource Poisoning**: Creating `/bookings/bk-4` with a 1,000-character `clientName` or `notes > 500` chars. Expected: `PERMISSION_DENIED`.
9. **Client Price/Chair Tampering on Update**: Owner `u1` updating `/bookings/bk-1` to change `priceEur: 0` or `chairId: 'poltrona-2'`. Expected: `PERMISSION_DENIED`.
10. **Terminal State Resurrection**: Owner `u1` updating a `cancelled` or `completed` booking back to `confirmed`. Expected: `PERMISSION_DENIED`.
11. **Fake Client Timestamp Injection**: Creating `/bookings/bk-5` with `createdAt` different from `request.time`. Expected: `PERMISSION_DENIED`.
12. **Unauthorized ReminderLog / Settings Access**: Non-admin user `u1` reading or writing `/settings/reminders` or `/reminderLogs/log-1`. Expected: `PERMISSION_DENIED`.
