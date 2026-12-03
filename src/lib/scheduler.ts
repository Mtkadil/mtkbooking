import type {
  Booking,
  BusyInterval,
  Chair,
  ChairId,
  DueReminderTask,
  ReminderLog,
  ReminderSettings,
  ReminderType,
  ServiceItem,
  ShopHours,
  TimeSlotAvailability,
} from './types';

export const DEFAULT_CHAIRS: Chair[] = [
  {
    id: 'poltrona-1',
    number: 1,
    name: 'Poltrona 1',
    barberName: 'Marco Rinaldi',
    specialty: 'Taglio Classico & Barba Sartoriale',
    avatarUrl: '/src/assets/images/barber_marco_1796333191433.jpg',
    googleCalendarId: null,
    googleCalendarName: null,
    active: true,
  },
  {
    id: 'poltrona-2',
    number: 2,
    name: 'Poltrona 2',
    barberName: 'Luca Ferretti',
    specialty: 'Fade Moderni & Styling',
    avatarUrl: '/src/assets/images/barber_luca_1796333192214.jpg',
    googleCalendarId: null,
    googleCalendarName: null,
    active: true,
  },
  {
    id: 'poltrona-3',
    number: 3,
    name: 'Poltrona 3',
    barberName: 'Matteo Conti',
    specialty: 'Rasatura Tradizionale & Crop',
    avatarUrl: '/src/assets/images/barber_matteo_1796333191945.jpg',
    googleCalendarId: null,
    googleCalendarName: null,
    active: true,
  },
];

export const DEFAULT_SERVICES: ServiceItem[] = [
  {
    id: 'taglio-sartoriale',
    name: 'Taglio Sartoriale',
    durationMinutes: 30,
    priceEur: 28,
    description: 'Consulenza, taglio forbice e macchinetta, lavaggio e styling.',
  },
  {
    id: 'barba-panno',
    name: 'Barba & Panno Caldo',
    durationMinutes: 30,
    priceEur: 22,
    description: 'Definizione contorni a rasoio, panno caldo agli oli essenziali e balsamo.',
  },
  {
    id: 'completo',
    name: 'Taglio + Barba Completo',
    durationMinutes: 60,
    priceEur: 45,
    description: 'Trattamento completo capelli e barba con doppio panno caldo.',
  },
  {
    id: 'rasatura',
    name: 'Rasatura Tradizionale',
    durationMinutes: 45,
    priceEur: 32,
    description: 'Rasatura integrale a mano libera con schiuma calda e lozione lenitiva.',
  },
  {
    id: 'rifinitura',
    name: 'Rifinitura Rapida',
    durationMinutes: 15,
    priceEur: 15,
    description: 'Ritocco basette, collo e contorno barba tra un taglio e il successivo.',
  },
];

export const DEFAULT_SHOP_HOURS: ShopHours = {
  openTime: '09:00',
  closeTime: '20:00',
  slotStepMinutes: 30,
  closedWeekdays: [0], // Domenica chiuso
};

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  autoConfirmEmail: true,
  reminder24h: true,
  reminder2h: true,
  autoDispatchEnabled: false,
};

export function timeToMinutes(time: string): number {
  const [hStr, mStr] = time.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

export function minutesToTime(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getWeekdayFromISO(dateISO: string): number {
  const [y, m, d] = dateISO.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

export function intervalsOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number
): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function isShopClosedOnDate(dateISO: string, shopHours: ShopHours): boolean {
  const weekday = getWeekdayFromISO(dateISO);
  return shopHours.closedWeekdays.includes(weekday);
}

export function buildBusyIntervalsForDate(
  dateISO: string,
  bookings: Booking[],
  externalBusy: BusyInterval[] = []
): BusyInterval[] {
  const bookingIntervals: BusyInterval[] = bookings
    .filter((b) => b.date === dateISO && b.status !== 'cancelled')
    .map((b) => ({
      chairId: b.chairId,
      startMinutes: timeToMinutes(b.startTime),
      endMinutes: timeToMinutes(b.endTime),
      source: b.status === 'blocked' ? 'block' : 'booking',
      label: b.status === 'blocked' ? b.notes || 'Blocco staff' : b.clientName,
    }));

  return [...bookingIntervals, ...externalBusy];
}

export function computeChairAvailabilityForDate(params: {
  dateISO: string;
  durationMinutes: number;
  chairs: Chair[];
  bookings: Booking[];
  externalBusy?: BusyInterval[];
  shopHours?: ShopHours;
  preferredChairId?: ChairId | 'any';
  minStartMinutes?: number | null;
}): TimeSlotAvailability[] {
  const {
    dateISO,
    durationMinutes,
    chairs,
    bookings,
    externalBusy = [],
    shopHours = DEFAULT_SHOP_HOURS,
    preferredChairId = 'any',
    minStartMinutes = null,
  } = params;

  if (isShopClosedOnDate(dateISO, shopHours)) {
    return [];
  }

  const activeChairs = chairs.filter((c) => c.active);
  const targetChairs =
    preferredChairId === 'any'
      ? activeChairs
      : activeChairs.filter((c) => c.id === preferredChairId);

  if (targetChairs.length === 0) return [];

  const openMinutes = timeToMinutes(shopHours.openTime);
  const closeMinutes = timeToMinutes(shopHours.closeTime);
  const step = shopHours.slotStepMinutes;
  const busyIntervals = buildBusyIntervalsForDate(dateISO, bookings, externalBusy);

  const slots: TimeSlotAvailability[] = [];

  for (let start = openMinutes; start + durationMinutes <= closeMinutes; start += step) {
    if (minStartMinutes !== null && start < minStartMinutes) {
      continue;
    }
    const end = start + durationMinutes;
    const freeChairIds: ChairId[] = [];
    const occupiedChairIds: ChairId[] = [];

    for (const chair of targetChairs) {
      const hasConflict = busyIntervals.some(
        (interval) =>
          interval.chairId === chair.id &&
          intervalsOverlap(start, end, interval.startMinutes, interval.endMinutes)
      );
      if (hasConflict) {
        occupiedChairIds.push(chair.id);
      } else {
        freeChairIds.push(chair.id);
      }
    }

    slots.push({
      time: minutesToTime(start),
      startMinutes: start,
      freeChairIds,
      occupiedChairIds,
    });
  }

  return slots;
}

export function pickBestChairForSlot(params: {
  dateISO: string;
  startTime: string;
  durationMinutes: number;
  preferredChairId: ChairId | 'any';
  chairs: Chair[];
  bookings: Booking[];
  externalBusy?: BusyInterval[];
}): Chair | null {
  const {
    dateISO,
    startTime,
    durationMinutes,
    preferredChairId,
    chairs,
    bookings,
    externalBusy = [],
  } = params;

  const start = timeToMinutes(startTime);
  const end = start + durationMinutes;
  const busyIntervals = buildBusyIntervalsForDate(dateISO, bookings, externalBusy);
  const activeChairs = chairs.filter((c) => c.active);

  const isChairFree = (chairId: ChairId) =>
    !busyIntervals.some(
      (interval) =>
        interval.chairId === chairId &&
        intervalsOverlap(start, end, interval.startMinutes, interval.endMinutes)
    );

  if (preferredChairId !== 'any') {
    const chair = activeChairs.find((c) => c.id === preferredChairId);
    if (!chair) return null;
    return isChairFree(chair.id) ? chair : null;
  }

  const freeChairs = activeChairs.filter((c) => isChairFree(c.id));
  if (freeChairs.length === 0) return null;

  // Balance load across the 3 chairs by counting non-cancelled bookings on the same date
  const countsByChair = new Map<ChairId, number>();
  for (const chair of freeChairs) {
    const count = bookings.filter(
      (b) => b.date === dateISO && b.chairId === chair.id && b.status !== 'cancelled'
    ).length;
    countsByChair.set(chair.id, count);
  }

  freeChairs.sort((a, b) => {
    const diff = (countsByChair.get(a.id) ?? 0) - (countsByChair.get(b.id) ?? 0);
    if (diff !== 0) return diff;
    return a.number - b.number;
  });

  return freeChairs[0];
}

export function parseBookingDateTimeMs(dateISO: string, timeHHMM: string): number {
  const [y, m, d] = dateISO.split('-').map(Number);
  const [hh, mm] = timeHHMM.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0).getTime();
}

export function getDueEmailReminders(params: {
  bookings: Booking[];
  reminderLogs: ReminderLog[];
  settings: ReminderSettings;
  nowMs: number;
}): DueReminderTask[] {
  const { bookings, reminderLogs, settings, nowMs } = params;
  const sentSet = new Set(
    reminderLogs
      .filter((log) => log.status === 'sent')
      .map((log) => `${log.bookingId}::${log.type}`)
  );

  const tasks: DueReminderTask[] = [];

  for (const booking of bookings) {
    if (booking.status !== 'confirmed') continue;
    if (!booking.emailReminderOptIn) continue;
    if (!booking.clientEmail || !booking.clientEmail.includes('@')) continue;

    const apptMs = parseBookingDateTimeMs(booking.date, booking.startTime);
    const diffMs = apptMs - nowMs;
    const diffHours = diffMs / (1000 * 60 * 60);

    // Ignore appointments already in the past (> 15 min ago)
    if (diffMs < -15 * 60 * 1000) continue;

    if (
      settings.autoConfirmEmail &&
      !sentSet.has(`${booking.id}::confirmation`)
    ) {
      tasks.push({
        booking,
        type: 'confirmation',
        scheduledLabel: 'Conferma immediata',
      });
    }

    if (
      settings.reminder24h &&
      diffHours <= 24 &&
      diffHours > 2 &&
      !sentSet.has(`${booking.id}::reminder_24h`)
    ) {
      tasks.push({
        booking,
        type: 'reminder_24h',
        scheduledLabel: 'Promemoria 24h prima',
      });
    }

    if (
      settings.reminder2h &&
      diffHours <= 2 &&
      diffHours > 0 &&
      !sentSet.has(`${booking.id}::reminder_2h`)
    ) {
      tasks.push({
        booking,
        type: 'reminder_2h',
        scheduledLabel: 'Promemoria 2h prima',
      });
    }
  }

  return tasks;
}

export function buildReminderEmailContent(params: {
  booking: Booking;
  chair: Chair | undefined;
  type: ReminderType;
}): { subject: string; htmlBody: string; textBody: string } {
  const { booking, chair, type } = params;
  const chairLabel = chair ? `${chair.name} — ${chair.barberName}` : booking.chairId;
  const dateReadable = formatItalianDate(booking.date);

  const headingByType: Record<ReminderType, string> = {
    confirmation: 'Appuntamento Confermato',
    reminder_24h: 'Promemoria: il tuo appuntamento è domani',
    reminder_2h: 'Promemoria: ti aspettiamo tra circa 2 ore',
  };

  const subjectByType: Record<ReminderType, string> = {
    confirmation: `Brera Barba · Conferma prenotazione ${booking.code} (${dateReadable}, ${booking.startTime})`,
    reminder_24h: `Brera Barba · Promemoria appuntamento domani alle ${booking.startTime}`,
    reminder_2h: `Brera Barba · Tra poco è il tuo turno (${booking.startTime} · ${chairLabel})`,
  };

  const heading = headingByType[type];
  const subject = subjectByType[type];

  const textBody = [
    `Ciao ${booking.clientName},`,
    '',
    heading,
    `Codice prenotazione: ${booking.code}`,
    `Servizio: ${booking.serviceName} (${booking.durationMinutes} min · €${booking.priceEur})`,
    `Poltrona & Barbiere: ${chairLabel}`,
    `Data e orario: ${dateReadable} dalle ${booking.startTime} alle ${booking.endTime}`,
    `Indirizzo: Via Solferino 18, Brera, Milano`,
    '',
    'A presto,',
    'Brera Barba',
  ].join('\n');

  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 28px; background: #f7f7f5; color: #141517;">
      <div style="background: #ffffff; border: 1px solid #e4e4e7; border-radius: 12px; padding: 28px;">
        <div style="font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: #165B33; font-weight: 600; margin-bottom: 8px;">Brera Barba · Milano</div>
        <h1 style="font-size: 22px; margin: 0 0 12px; color: #141517;">${heading}</h1>
        <p style="margin: 0 0 20px; color: #3f3f46; line-height: 1.5;">Ciao <strong>${escapeHtml(booking.clientName)}</strong>, ecco i dettagli del tuo appuntamento sincronizzato in tempo reale:</p>
        <table style="width: 100%; border-collapse: collapse; font-size: 14px; margin-bottom: 20px;">
          <tr><td style="padding: 8px 0; border-bottom: 1px solid #f4f4f5; color: #71717a;">Codice</td><td style="padding: 8px 0; border-bottom: 1px solid #f4f4f5; font-weight: 600; text-align: right;">${escapeHtml(booking.code)}</td></tr>
          <tr><td style="padding: 8px 0; border-bottom: 1px solid #f4f4f5; color: #71717a;">Servizio</td><td style="padding: 8px 0; border-bottom: 1px solid #f4f4f5; font-weight: 600; text-align: right;">${escapeHtml(booking.serviceName)} (€${booking.priceEur})</td></tr>
          <tr><td style="padding: 8px 0; border-bottom: 1px solid #f4f4f5; color: #71717a;">Poltrona</td><td style="padding: 8px 0; border-bottom: 1px solid #f4f4f5; font-weight: 600; text-align: right;">${escapeHtml(chairLabel)}</td></tr>
          <tr><td style="padding: 8px 0; border-bottom: 1px solid #f4f4f5; color: #71717a;">Data</td><td style="padding: 8px 0; border-bottom: 1px solid #f4f4f5; font-weight: 600; text-align: right;">${escapeHtml(dateReadable)}</td></tr>
          <tr><td style="padding: 8px 0; color: #71717a;">Orario</td><td style="padding: 8px 0; font-weight: 600; text-align: right;">${escapeHtml(booking.startTime)} – ${escapeHtml(booking.endTime)}</td></tr>
        </table>
        <p style="margin: 0; font-size: 13px; color: #71717a;">Via Solferino 18, 20121 Milano · Per modifiche rispondi a questa email o accedi alla PWA Brera Barba.</p>
      </div>
    </div>
  `;

  return { subject, htmlBody, textBody };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatItalianDate(dateISO: string): string {
  const [y, m, d] = dateISO.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('it-IT', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function getNextDaysISO(startDate: Date, count: number): string[] {
  const days: string[] = [];
  for (let i = 0; i < count; i++) {
    const dt = new Date(startDate);
    dt.setDate(startDate.getDate() + i);
    days.push(formatDateISO(dt));
  }
  return days;
}
