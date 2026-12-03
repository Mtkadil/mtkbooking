import {
  computeChairAvailabilityForDate,
  isShopClosedOnDate,
  minutesToTime,
  pickBestChairForSlot,
  timeToMinutes,
} from './scheduler';
import type {
  Booking,
  BusyInterval,
  Chair,
  ChairId,
  ShopHours,
  TimeSlotAvailability,
} from './types';

export interface GoogleCalendarEventResource {
  id: string;
  summary?: string;
  status?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

export class GoogleCalendarAuthError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 401) {
    super(message);
    this.name = 'GoogleCalendarAuthError';
    this.statusCode = statusCode;
  }
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

export function formatDateAndMinutesInTimeZone(
  isoString: string,
  timeZone: string
): { dateISO: string; minutes: number } | null {
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return null;

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(dt);

  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }

  const hour = Number(map.hour === '24' ? '0' : map.hour);
  const minute = Number(map.minute);
  return {
    dateISO: `${map.year}-${map.month}-${map.day}`,
    minutes: hour * 60 + minute,
  };
}

export function parseGoogleEventsToBusyIntervals(params: {
  events: GoogleCalendarEventResource[];
  chairId: ChairId;
  targetDateISO: string;
  timeZone: string;
  shopHours: ShopHours;
}): BusyInterval[] {
  const { events, chairId, targetDateISO, timeZone, shopHours } = params;
  const busy: BusyInterval[] = [];
  const openMin = timeToMinutes(shopHours.openTime);
  const closeMin = timeToMinutes(shopHours.closeTime);

  for (const ev of events) {
    if (ev.status === 'cancelled') continue;

    if (ev.start?.dateTime && ev.end?.dateTime) {
      const startLocal = formatDateAndMinutesInTimeZone(ev.start.dateTime, timeZone);
      const endLocal = formatDateAndMinutesInTimeZone(ev.end.dateTime, timeZone);
      if (!startLocal || !endLocal) continue;

      const startMs = new Date(ev.start.dateTime).getTime();
      const endMs = new Date(ev.end.dateTime).getTime();
      if (endMs <= startMs) continue;

      // Event falls on or overlaps targetDateISO
      if (startLocal.dateISO === targetDateISO && endLocal.dateISO === targetDateISO) {
        if (endLocal.minutes > startLocal.minutes) {
          busy.push({
            chairId,
            startMinutes: startLocal.minutes,
            endMinutes: endLocal.minutes,
            source: 'google_calendar',
            label: ev.summary || 'Impegnato su Google Calendar',
          });
        }
      } else if (startLocal.dateISO <= targetDateISO && endLocal.dateISO >= targetDateISO) {
        const clippedStart =
          startLocal.dateISO === targetDateISO ? startLocal.minutes : openMin;
        const clippedEnd =
          endLocal.dateISO === targetDateISO ? endLocal.minutes : closeMin;
        if (clippedEnd > clippedStart) {
          busy.push({
            chairId,
            startMinutes: clippedStart,
            endMinutes: clippedEnd,
            source: 'google_calendar',
            label: ev.summary || 'Impegnato su Google Calendar',
          });
        }
      }
    } else if (ev.start?.date && ev.end?.date) {
      // Google all-day events use exclusive end date (YYYY-MM-DD)
      if (ev.start.date <= targetDateISO && targetDateISO < ev.end.date) {
        busy.push({
          chairId,
          startMinutes: openMin,
          endMinutes: closeMin,
          source: 'google_calendar',
          label: ev.summary || 'Giornata intera su Google Calendar',
        });
      }
    }
  }

  return busy;
}

export type FetchLike = (
  input: string,
  init?: { headers?: Record<string, string> }
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

export async function queryGoogleCalendarsForDate(params: {
  accessToken: string;
  chairs: Chair[];
  dateISO: string;
  timeZone: string;
  shopHours: ShopHours;
  fetchImpl?: FetchLike;
}): Promise<{
  busyIntervals: BusyInterval[];
  queriedChairIds: ChairId[];
}> {
  const {
    accessToken,
    chairs,
    dateISO,
    timeZone,
    shopHours,
    fetchImpl = fetch as unknown as FetchLike,
  } = params;

  const mappedChairs = chairs.filter((c) => c.active && Boolean(c.googleCalendarId));
  if (mappedChairs.length === 0) {
    return { busyIntervals: [], queriedChairIds: [] };
  }

  // Pad window +/- 24h so timezone boundaries are always captured, then filter accurately in target timeZone
  const [y, m, d] = dateISO.split('-').map(Number);
  const minWindow = new Date(Date.UTC(y, m - 1, d - 1, 0, 0, 0));
  const maxWindow = new Date(Date.UTC(y, m - 1, d + 1, 23, 59, 59));

  const results = await Promise.all(
    mappedChairs.map(async (chair) => {
      const calendarId = chair.googleCalendarId!;
      const url = new URL(
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
          calendarId
        )}/events`
      );
      url.searchParams.set('singleEvents', 'true');
      url.searchParams.set('orderBy', 'startTime');
      url.searchParams.set('timeMin', minWindow.toISOString());
      url.searchParams.set('timeMax', maxWindow.toISOString());

      const res = await fetchImpl(url.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      if (res.status === 401 || res.status === 403) {
        throw new GoogleCalendarAuthError(
          'Token Google Calendar scaduto o permessi insufficienti.',
          res.status
        );
      }

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        throw new Error(
          errBody?.error?.message ||
            `Errore interrogazione Google Calendar (${res.status})`
        );
      }

      const data = (await res.json()) as { items?: GoogleCalendarEventResource[] };
      const busy = parseGoogleEventsToBusyIntervals({
        events: data.items || [],
        chairId: chair.id,
        targetDateISO: dateISO,
        timeZone,
        shopHours,
      });

      return { chairId: chair.id, busy };
    })
  );

  return {
    busyIntervals: results.flatMap((r) => r.busy),
    queriedChairIds: results.map((r) => r.chairId),
  };
}

export interface SlotReservationCheckResult {
  allowed: boolean;
  assignedChair: Chair | null;
  reason?: 'shop_closed' | 'outside_hours' | 'no_chair_available';
  errorMessage?: string;
}

export function verifySlotAvailabilityForBooking(params: {
  dateISO: string;
  startTime: string;
  durationMinutes: number;
  preferredChairId: ChairId | 'any';
  chairs: Chair[];
  bookings: Booking[];
  googleBusyIntervals: BusyInterval[];
  shopHours: ShopHours;
}): SlotReservationCheckResult {
  const {
    dateISO,
    startTime,
    durationMinutes,
    preferredChairId,
    chairs,
    bookings,
    googleBusyIntervals,
    shopHours,
  } = params;

  if (isShopClosedOnDate(dateISO, shopHours)) {
    return {
      allowed: false,
      assignedChair: null,
      reason: 'shop_closed',
      errorMessage: 'Il salone è chiuso nella data selezionata.',
    };
  }

  const openMin = timeToMinutes(shopHours.openTime);
  const closeMin = timeToMinutes(shopHours.closeTime);
  const startMin = timeToMinutes(startTime);
  const endMin = startMin + durationMinutes;

  if (startMin < openMin || endMin > closeMin) {
    return {
      allowed: false,
      assignedChair: null,
      reason: 'outside_hours',
      errorMessage: `L'orario richiesto (${startTime}–${minutesToTime(
        endMin
      )}) è fuori dall'orario di apertura (${shopHours.openTime}–${
        shopHours.closeTime
      }).`,
    };
  }

  const assignedChair = pickBestChairForSlot({
    dateISO,
    startTime,
    durationMinutes,
    preferredChairId,
    chairs,
    bookings,
    externalBusy: googleBusyIntervals,
  });

  if (!assignedChair) {
    return {
      allowed: false,
      assignedChair: null,
      reason: 'no_chair_available',
      errorMessage:
        preferredChairId === 'any'
          ? 'Tutte e 3 le poltrone sono occupate in questa fascia oraria.'
          : 'La poltrona selezionata non è disponibile in questa fascia oraria.',
    };
  }

  return {
    allowed: true,
    assignedChair,
  };
}

export function buildAvailabilityResponse(params: {
  dateISO: string;
  durationMinutes: number;
  preferredChairId: ChairId | 'any';
  chairs: Chair[];
  bookings: Booking[];
  googleBusyIntervals: BusyInterval[];
  shopHours: ShopHours;
  googleSynced: boolean;
  minStartMinutes?: number | null;
}): {
  date: string;
  durationMinutes: number;
  googleSynced: boolean;
  slots: Array<
    TimeSlotAvailability & {
      available: boolean;
      availableChairCount: number;
    }
  >;
  externalBusy: BusyInterval[];
} {
  const rawSlots = computeChairAvailabilityForDate({
    dateISO: params.dateISO,
    durationMinutes: params.durationMinutes,
    chairs: params.chairs,
    bookings: params.bookings,
    externalBusy: params.googleBusyIntervals,
    shopHours: params.shopHours,
    preferredChairId: params.preferredChairId,
    minStartMinutes: params.minStartMinutes ?? null,
  });

  return {
    date: params.dateISO,
    durationMinutes: params.durationMinutes,
    googleSynced: params.googleSynced,
    slots: rawSlots.map((slot) => ({
      ...slot,
      available: slot.freeChairIds.length > 0,
      availableChairCount: slot.freeChairIds.length,
    })),
    externalBusy: params.googleBusyIntervals,
  };
}
