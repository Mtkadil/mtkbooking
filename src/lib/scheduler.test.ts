import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeChairAvailabilityForDate,
  DEFAULT_CHAIRS,
  DEFAULT_REMINDER_SETTINGS,
  getDueEmailReminders,
  pickBestChairForSlot,
  timeToMinutes,
  minutesToTime,
} from './scheduler';
import type { Booking, BusyInterval, ReminderLog } from './types';

function makeBooking(overrides: Partial<Booking>): Booking {
  return {
    id: 'bk-1',
    code: 'BB-101',
    chairId: 'poltrona-1',
    serviceId: 'taglio-sartoriale',
    serviceName: 'Taglio Sartoriale',
    durationMinutes: 30,
    priceEur: 28,
    date: '2026-12-04', // Friday
    startTime: '10:00',
    endTime: '10:30',
    clientName: 'Giovanni Rossi',
    clientEmail: 'giovanni@example.com',
    clientPhone: '+39 333 1112223',
    notes: '',
    status: 'confirmed',
    source: 'client_web',
    emailReminderOptIn: true,
    createdAt: '2026-12-03T10:00:00Z',
    updatedAt: '2026-12-03T10:00:00Z',
    ...overrides,
  };
}

test('time conversion round-trips accurately', () => {
  assert.equal(timeToMinutes('09:30'), 570);
  assert.equal(minutesToTime(570), '09:30');
  assert.equal(minutesToTime(1200), '20:00');
});

test('3-chair availability accounts for local bookings, staff blocks, and Google Calendar events', () => {
  const bookings: Booking[] = [
    makeBooking({ id: 'b1', chairId: 'poltrona-1', startTime: '10:00', endTime: '10:30' }),
    makeBooking({ id: 'b2', chairId: 'poltrona-2', startTime: '10:00', endTime: '11:00', status: 'blocked' }),
    makeBooking({ id: 'b3', chairId: 'poltrona-3', startTime: '10:00', endTime: '10:30', status: 'cancelled' }),
  ];

  const googleBusy: BusyInterval[] = [
    {
      chairId: 'poltrona-3',
      startMinutes: timeToMinutes('11:00'),
      endMinutes: timeToMinutes('12:00'),
      source: 'google_calendar',
      label: 'Evento Google',
    },
  ];

  const slots = computeChairAvailabilityForDate({
    dateISO: '2026-12-04',
    durationMinutes: 30,
    chairs: DEFAULT_CHAIRS,
    bookings,
    externalBusy: googleBusy,
  });

  const slot1000 = slots.find((s) => s.time === '10:00');
  assert.ok(slot1000);
  // poltrona-1 booked, poltrona-2 blocked, poltrona-3 cancelled (so free!)
  assert.deepEqual(slot1000.freeChairIds, ['poltrona-3']);
  assert.deepEqual(slot1000.occupiedChairIds, ['poltrona-1', 'poltrona-2']);

  const slot1100 = slots.find((s) => s.time === '11:00');
  assert.ok(slot1100);
  // poltrona-3 occupied via Google Calendar busy interval
  assert.deepEqual(slot1100.freeChairIds, ['poltrona-1', 'poltrona-2']);
});

test('closed Sunday returns zero slots', () => {
  const slots = computeChairAvailabilityForDate({
    dateISO: '2026-12-06', // Sunday
    durationMinutes: 30,
    chairs: DEFAULT_CHAIRS,
    bookings: [],
  });
  assert.equal(slots.length, 0);
});

test('pickBestChairForSlot load-balances across the 3 chairs when any chair is selected', () => {
  const bookings: Booking[] = [
    makeBooking({ id: 'b1', chairId: 'poltrona-1', startTime: '09:00', endTime: '09:30' }),
    makeBooking({ id: 'b2', chairId: 'poltrona-1', startTime: '09:30', endTime: '10:00' }),
    makeBooking({ id: 'b3', chairId: 'poltrona-2', startTime: '09:00', endTime: '09:30' }),
  ];

  const picked = pickBestChairForSlot({
    dateISO: '2026-12-04',
    startTime: '14:00',
    durationMinutes: 30,
    preferredChairId: 'any',
    chairs: DEFAULT_CHAIRS,
    bookings,
  });

  assert.equal(picked?.id, 'poltrona-3');
});

test('due email reminders detect confirmation, 24h, and 2h windows without duplicates', () => {
  const bookingTomorrow = makeBooking({
    id: 'bk-24h',
    date: '2026-12-04',
    startTime: '14:00',
    endTime: '14:30',
  });
  const bookingSoon = makeBooking({
    id: 'bk-2h',
    date: '2026-12-03',
    startTime: '15:30',
    endTime: '16:00',
  });

  const existingLogs: ReminderLog[] = [
    {
      id: 'log-1',
      bookingId: 'bk-24h',
      bookingCode: 'BB-101',
      recipientEmail: 'giovanni@example.com',
      clientName: 'Giovanni Rossi',
      type: 'confirmation',
      status: 'sent',
      sentAt: '2026-12-03T10:00:00Z',
    },
  ];

  // Current time: Dec 3, 2026 14:00 local
  const nowMs = new Date(2026, 11, 3, 14, 0, 0, 0).getTime();

  const due = getDueEmailReminders({
    bookings: [bookingTomorrow, bookingSoon],
    reminderLogs: existingLogs,
    settings: DEFAULT_REMINDER_SETTINGS,
    nowMs,
  });

  // bk-24h should NOT trigger confirmation again, SHOULD trigger reminder_24h (exactly 24h away)
  assert.equal(
    due.some((t) => t.booking.id === 'bk-24h' && t.type === 'confirmation'),
    false
  );
  assert.equal(
    due.some((t) => t.booking.id === 'bk-24h' && t.type === 'reminder_24h'),
    true
  );

  // bk-2h is 1.5h away -> should trigger confirmation + reminder_2h
  assert.equal(
    due.some((t) => t.booking.id === 'bk-2h' && t.type === 'confirmation'),
    true
  );
  assert.equal(
    due.some((t) => t.booking.id === 'bk-2h' && t.type === 'reminder_2h'),
    true
  );
});
