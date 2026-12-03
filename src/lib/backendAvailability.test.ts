import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAvailabilityResponse,
  extractBearerToken,
  GoogleCalendarAuthError,
  parseGoogleEventsToBusyIntervals,
  queryGoogleCalendarsForDate,
  verifySlotAvailabilityForBooking,
  type FetchLike,
} from './backendAvailability';
import { DEFAULT_CHAIRS, DEFAULT_SHOP_HOURS } from './scheduler';
import type { Booking, Chair } from './types';

function makeChairWithCalendar(id: Chair['id'], calId: string | null): Chair {
  const base = DEFAULT_CHAIRS.find((c) => c.id === id)!;
  return {
    ...base,
    googleCalendarId: calId,
    googleCalendarName: calId ? `Cal ${base.name}` : null,
  };
}

function makeBooking(overrides: Partial<Booking>): Booking {
  return {
    id: 'b-test',
    code: 'BB-900',
    chairId: 'poltrona-1',
    serviceId: 'taglio-sartoriale',
    serviceName: 'Taglio Sartoriale',
    durationMinutes: 30,
    priceEur: 28,
    date: '2026-12-04',
    startTime: '10:00',
    endTime: '10:30',
    clientName: 'Mario Rossi',
    clientEmail: 'mario@example.it',
    clientPhone: '',
    notes: '',
    status: 'confirmed',
    source: 'client_web',
    emailReminderOptIn: true,
    createdAt: '2026-12-03T12:00:00Z',
    updatedAt: '2026-12-03T12:00:00Z',
    ...overrides,
  };
}

test('extractBearerToken validates Bearer header safely', () => {
  assert.equal(extractBearerToken('Bearer ya29.abc123'), 'ya29.abc123');
  assert.equal(extractBearerToken('bearer   tok  '), 'tok');
  assert.equal(extractBearerToken('Basic abc'), null);
  assert.equal(extractBearerToken(undefined), null);
});

test('parseGoogleEventsToBusyIntervals parses Europe/Rome timed and all-day events accurately', () => {
  const busy = parseGoogleEventsToBusyIntervals({
    chairId: 'poltrona-2',
    targetDateISO: '2026-12-04',
    timeZone: 'Europe/Rome',
    shopHours: DEFAULT_SHOP_HOURS,
    events: [
      {
        id: 'ev-1',
        summary: 'Taglio esterno',
        status: 'confirmed',
        start: { dateTime: '2026-12-04T10:00:00+01:00' },
        end: { dateTime: '2026-12-04T11:00:00+01:00' },
      },
      {
        id: 'ev-cancelled',
        summary: 'Annullato',
        status: 'cancelled',
        start: { dateTime: '2026-12-04T12:00:00+01:00' },
        end: { dateTime: '2026-12-04T13:00:00+01:00' },
      },
    ],
  });

  assert.equal(busy.length, 1);
  assert.equal(busy[0].chairId, 'poltrona-2');
  assert.equal(busy[0].startMinutes, 600); // 10:00
  assert.equal(busy[0].endMinutes, 660); // 11:00
});

test('queryGoogleCalendarsForDate queries all mapped chairs and handles 401 auth errors', async () => {
  const chairs: Chair[] = [
    makeChairWithCalendar('poltrona-1', 'cal-1@group.calendar.google.com'),
    makeChairWithCalendar('poltrona-2', 'cal-2@group.calendar.google.com'),
    makeChairWithCalendar('poltrona-3', null),
  ];

  const requestedUrls: string[] = [];
  const mockFetch: FetchLike = async (url) => {
    requestedUrls.push(url);
    if (url.includes('cal-1')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [
            {
              id: 'g1',
              summary: 'Appuntamento Google P1',
              start: { dateTime: '2026-12-04T15:00:00+01:00' },
              end: { dateTime: '2026-12-04T15:30:00+01:00' },
            },
          ],
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ items: [] }),
    };
  };

  const res = await queryGoogleCalendarsForDate({
    accessToken: 'test-token',
    chairs,
    dateISO: '2026-12-04',
    timeZone: 'Europe/Rome',
    shopHours: DEFAULT_SHOP_HOURS,
    fetchImpl: mockFetch,
  });

  assert.equal(requestedUrls.length, 2);
  assert.deepEqual(res.queriedChairIds, ['poltrona-1', 'poltrona-2']);
  assert.equal(res.busyIntervals.length, 1);
  assert.equal(res.busyIntervals[0].chairId, 'poltrona-1');

  const unauthorizedFetch: FetchLike = async () => ({
    ok: false,
    status: 401,
    json: async () => ({ error: { message: 'Invalid Credentials' } }),
  });

  await assert.rejects(
    () =>
      queryGoogleCalendarsForDate({
        accessToken: 'expired',
        chairs,
        dateISO: '2026-12-04',
        timeZone: 'Europe/Rome',
        shopHours: DEFAULT_SHOP_HOURS,
        fetchImpl: unauthorizedFetch,
      }),
    GoogleCalendarAuthError
  );
});

test('verifySlotAvailabilityForBooking permits booking when >= 1 chair is free and blocks when all 3 are busy', () => {
  const localBookings: Booking[] = [
    makeBooking({ id: 'b1', chairId: 'poltrona-1', startTime: '15:00', endTime: '15:30' }),
    makeBooking({ id: 'b2', chairId: 'poltrona-2', startTime: '15:00', endTime: '15:30' }),
  ];

  // Poltrona 3 is still free -> should allow and assign poltrona-3
  const okRes = verifySlotAvailabilityForBooking({
    dateISO: '2026-12-04',
    startTime: '15:00',
    durationMinutes: 30,
    preferredChairId: 'any',
    chairs: DEFAULT_CHAIRS,
    bookings: localBookings,
    googleBusyIntervals: [],
    shopHours: DEFAULT_SHOP_HOURS,
  });
  assert.equal(okRes.allowed, true);
  assert.equal(okRes.assignedChair?.id, 'poltrona-3');

  // Now Poltrona 3 is occupied in Google Calendar -> all 3 busy -> must reject
  const blockedRes = verifySlotAvailabilityForBooking({
    dateISO: '2026-12-04',
    startTime: '15:00',
    durationMinutes: 30,
    preferredChairId: 'any',
    chairs: DEFAULT_CHAIRS,
    bookings: localBookings,
    googleBusyIntervals: [
      {
        chairId: 'poltrona-3',
        startMinutes: 900, // 15:00
        endMinutes: 930, // 15:30
        source: 'google_calendar',
        label: 'Google Event',
      },
    ],
    shopHours: DEFAULT_SHOP_HOURS,
  });
  assert.equal(blockedRes.allowed, false);
  assert.equal(blockedRes.reason, 'no_chair_available');

  // Availability response reflects available: false at 15:00
  const availability = buildAvailabilityResponse({
    dateISO: '2026-12-04',
    durationMinutes: 30,
    preferredChairId: 'any',
    chairs: DEFAULT_CHAIRS,
    bookings: localBookings,
    googleBusyIntervals: [
      {
        chairId: 'poltrona-3',
        startMinutes: 900,
        endMinutes: 930,
        source: 'google_calendar',
      },
    ],
    shopHours: DEFAULT_SHOP_HOURS,
    googleSynced: true,
  });
  const slot15 = availability.slots.find((s) => s.time === '15:00');
  assert.equal(slot15?.available, false);
  assert.equal(slot15?.availableChairCount, 0);
});
