import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  BLUEPRINT_LIMITS,
  BOOKING_ALLOWED_KEYS,
  BOOKING_REQUIRED_KEYS,
  clampBookingPayload,
  isValidDocumentId,
} from './src/lib/firebaseValidation';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rulesText = fs.readFileSync(rulesPath, 'utf-8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf-8'));

interface SimAuth {
  uid: string;
  token: {
    email?: string;
    email_verified?: boolean;
  };
}

function isVerified(auth: SimAuth | null): boolean {
  return auth !== null && auth.token.email_verified === true;
}

function isAdminAuth(auth: SimAuth | null): boolean {
  return isVerified(auth) && auth!.token.email === 'mtkadil@gmail.com';
}

function simulateBookingCreate(
  auth: SimAuth | null,
  bookingId: string,
  payload: Record<string, unknown>,
  serverTimeMarker: symbol
): 'ALLOW' | 'PERMISSION_DENIED' {
  if (!isVerified(auth)) return 'PERMISSION_DENIED';
  if (!isValidDocumentId(bookingId)) return 'PERMISSION_DENIED';

  const keys = Object.keys(payload);
  for (const req of BOOKING_REQUIRED_KEYS) {
    if (!keys.includes(req)) return 'PERMISSION_DENIED';
  }
  for (const key of keys) {
    if (!(BOOKING_ALLOWED_KEYS as readonly string[]).includes(key)) {
      return 'PERMISSION_DENIED';
    }
  }

  if (payload.id !== bookingId) return 'PERMISSION_DENIED';
  if (payload.ownerId !== auth!.uid) return 'PERMISSION_DENIED';
  if (payload.createdAt !== serverTimeMarker || payload.updatedAt !== serverTimeMarker) {
    return 'PERMISSION_DENIED';
  }
  if (
    typeof payload.clientName !== 'string' ||
    payload.clientName.length < 1 ||
    payload.clientName.length > BLUEPRINT_LIMITS.CLIENT_NAME_MAX_LEN
  ) {
    return 'PERMISSION_DENIED';
  }
  if (
    typeof payload.notes !== 'string' ||
    payload.notes.length > BLUEPRINT_LIMITS.NOTES_MAX_LEN
  ) {
    return 'PERMISSION_DENIED';
  }
  if (
    !(
      (payload.status === 'confirmed' && payload.source === 'client_web') ||
      isAdminAuth(auth)
    )
  ) {
    return 'PERMISSION_DENIED';
  }
  return 'ALLOW';
}

const SERVER_TIME = Symbol('request.time');

function validBookingBase(uid: string): Record<string, unknown> {
  return {
    id: 'bk-100',
    code: 'BB-501',
    ownerId: uid,
    chairId: 'poltrona-1',
    serviceId: 'taglio-sartoriale',
    serviceName: 'Taglio Sartoriale',
    durationMinutes: 30,
    priceEur: 28,
    date: '2026-12-05',
    startTime: '10:00',
    endTime: '10:30',
    clientName: 'Marco Rossi',
    clientEmail: 'marco@example.it',
    clientPhone: '+39 340 1234567',
    notes: '',
    status: 'confirmed',
    source: 'client_web',
    emailReminderOptIn: true,
    createdAt: SERVER_TIME,
    updatedAt: SERVER_TIME,
  };
}

test('firestore.rules enforces Eight Pillars structural invariants and blueprint coverage', () => {
  assert.ok(rulesText.includes("rules_version = '2';"));
  assert.ok(rulesText.includes('match /{document=**} {\n      allow read, write: if false;'));
  assert.ok(rulesText.includes('request.auth.token.email_verified == true'));
  assert.ok(rulesText.includes('isValidChair('));
  assert.ok(rulesText.includes('isValidBooking('));
  assert.ok(rulesText.includes('isValidReminderSettings('));
  assert.ok(rulesText.includes('isValidReminderLog('));

  const collections = Object.keys(blueprint.firestore);
  assert.deepEqual(collections, [
    '/chairs/{chairId}',
    '/bookings/{bookingId}',
    '/settings/{settingId}',
    '/reminderLogs/{logId}',
    '/admins/{uid}',
  ]);
  for (const col of collections) {
    assert.ok(rulesText.includes(`match ${col}`), `Missing rule block for ${col}`);
  }
});

test('Dirty Dozen adversarial payloads all return PERMISSION_DENIED', () => {
  const userAuth: SimAuth = {
    uid: 'user-1',
    token: { email: 'cliente@example.it', email_verified: true },
  };
  const unverifiedAdmin: SimAuth = {
    uid: 'spoof-1',
    token: { email: 'mtkadil@gmail.com', email_verified: false },
  };

  // 1. Unauthenticated create
  assert.equal(
    simulateBookingCreate(null, 'bk-100', validBookingBase('user-1'), SERVER_TIME),
    'PERMISSION_DENIED'
  );

  // 2. Unverified admin spoof
  assert.equal(isAdminAuth(unverifiedAdmin), false);
  assert.equal(
    simulateBookingCreate(unverifiedAdmin, 'bk-100', validBookingBase('user-1'), SERVER_TIME),
    'PERMISSION_DENIED'
  );

  // 3. Cross-tenant ownerId spoofing
  assert.equal(
    simulateBookingCreate(userAuth, 'bk-100', validBookingBase('other-user'), SERVER_TIME),
    'PERMISSION_DENIED'
  );

  // 4. Shadow / ghost field injection
  assert.equal(
    simulateBookingCreate(
      userAuth,
      'bk-100',
      { ...validBookingBase('user-1'), isAdminApproved: true },
      SERVER_TIME
    ),
    'PERMISSION_DENIED'
  );

  // 5. Client self-privilege escalation rule check
  assert.match(rulesText, /match \/admins\/\{uid\}[\s\S]*allow list, create, update, delete: if false;/);

  // 6. PII blanket read prevention check
  assert.doesNotMatch(rulesText, /allow (?:read|list|get):\s*if isSignedIn\(\);/);

  // 7. Path ID poisoning
  assert.equal(
    simulateBookingCreate(userAuth, 'bad/id..poison', validBookingBase('user-1'), SERVER_TIME),
    'PERMISSION_DENIED'
  );
  assert.equal(
    simulateBookingCreate(userAuth, 'a'.repeat(200), validBookingBase('user-1'), SERVER_TIME),
    'PERMISSION_DENIED'
  );

  // 8. Resource / value poisoning
  assert.equal(
    simulateBookingCreate(
      userAuth,
      'bk-100',
      { ...validBookingBase('user-1'), clientName: 'x'.repeat(250) },
      SERVER_TIME
    ),
    'PERMISSION_DENIED'
  );
  assert.equal(
    simulateBookingCreate(
      userAuth,
      'bk-100',
      { ...validBookingBase('user-1'), notes: 'n'.repeat(600) },
      SERVER_TIME
    ),
    'PERMISSION_DENIED'
  );

  // 9 & 10. Client price tampering and terminal state resurrection blocked by affectedKeys & status gate
  assert.match(
    rulesText,
    /existing\(\)\.status == 'confirmed' &&[\s\S]*incoming\(\)\.status == 'cancelled' &&[\s\S]*affectedKeys\(\)\.hasOnly\(\['status', 'updatedAt'\]\)/
  );

  // 11. Fake client timestamp injection
  assert.equal(
    simulateBookingCreate(
      userAuth,
      'bk-100',
      { ...validBookingBase('user-1'), createdAt: '2026-12-05T09:00:00Z' },
      SERVER_TIME
    ),
    'PERMISSION_DENIED'
  );

  // 12. Settings & ReminderLogs strictly admin-only
  assert.match(rulesText, /match \/settings\/\{settingId\}[\s\S]*allow get: if isAdmin\(\)/);
  assert.match(rulesText, /match \/reminderLogs\/\{logId\}[\s\S]*allow get: if isAdmin\(\)/);

  // Valid payload succeeds
  assert.equal(
    simulateBookingCreate(userAuth, 'bk-100', validBookingBase('user-1'), SERVER_TIME),
    'ALLOW'
  );
});

test('clampBookingPayload enforces blueprint maxLength bounds before Firestore writes', () => {
  const clamped = clampBookingPayload({
    clientName: '  ' + 'A'.repeat(200),
    clientEmail: 'e'.repeat(220),
    clientPhone: '9'.repeat(80),
    notes: 'N'.repeat(700),
  });
  assert.equal(clamped.clientName.length, BLUEPRINT_LIMITS.CLIENT_NAME_MAX_LEN);
  assert.equal(clamped.clientEmail.length, BLUEPRINT_LIMITS.CLIENT_EMAIL_MAX_LEN);
  assert.equal(clamped.clientPhone.length, BLUEPRINT_LIMITS.CLIENT_PHONE_MAX_LEN);
  assert.equal(clamped.notes.length, BLUEPRINT_LIMITS.NOTES_MAX_LEN);
});
