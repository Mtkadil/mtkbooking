// Validation constants & helpers synchronized verbatim with firebase-blueprint.json & firestore.rules

export const BLUEPRINT_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_\-]+$/,
  ID_MAX_LEN: 128,
  CHAIR_ID_PATTERN: /^(poltrona-1|poltrona-2|poltrona-3)$/,
  CHAIR_ID_MAX_LEN: 32,
  CHAIR_NAME_MAX_LEN: 40,
  BARBER_NAME_MAX_LEN: 80,
  SPECIALTY_MAX_LEN: 140,
  AVATAR_URL_MAX_LEN: 300,
  CALENDAR_ID_MAX_LEN: 256,
  CALENDAR_NAME_MAX_LEN: 140,
  BOOKING_CODE_PATTERN: /^BB-[0-9]{3,5}$/,
  BOOKING_CODE_MAX_LEN: 16,
  SERVICE_ID_PATTERN: /^[a-zA-Z0-9_\-]+$/,
  SERVICE_ID_MAX_LEN: 64,
  SERVICE_NAME_MAX_LEN: 100,
  DURATION_MIN: 5,
  DURATION_MAX: 240,
  PRICE_MIN: 0,
  PRICE_MAX: 1000,
  DATE_PATTERN: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  TIME_PATTERN: /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/,
  CLIENT_NAME_MAX_LEN: 120,
  CLIENT_EMAIL_MAX_LEN: 160,
  CLIENT_PHONE_MAX_LEN: 40,
  NOTES_MAX_LEN: 500,
  GOOGLE_EVENT_ID_MAX_LEN: 256,
  GOOGLE_HTML_LINK_MAX_LEN: 500,
  ERROR_MESSAGE_MAX_LEN: 500,
} as const;

export const BOOKING_REQUIRED_KEYS = [
  'id',
  'code',
  'ownerId',
  'chairId',
  'serviceId',
  'serviceName',
  'durationMinutes',
  'priceEur',
  'date',
  'startTime',
  'endTime',
  'clientName',
  'clientEmail',
  'clientPhone',
  'notes',
  'status',
  'source',
  'emailReminderOptIn',
  'createdAt',
  'updatedAt',
] as const;

export const BOOKING_ALLOWED_KEYS = [
  ...BOOKING_REQUIRED_KEYS,
  'googleEventId',
  'googleCalendarId',
  'googleHtmlLink',
] as const;

export function sanitizeString(val: unknown, maxLength: number): string {
  return String(val ?? '')
    .trim()
    .slice(0, maxLength);
}

export function isValidDocumentId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length >= 1 &&
    id.length <= BLUEPRINT_LIMITS.ID_MAX_LEN &&
    BLUEPRINT_LIMITS.ID_PATTERN.test(id)
  );
}

export function clampBookingPayload<T extends Record<string, unknown>>(payload: T): T {
  const out: Record<string, unknown> = { ...payload };
  if ('clientName' in out) {
    out.clientName = sanitizeString(out.clientName, BLUEPRINT_LIMITS.CLIENT_NAME_MAX_LEN);
  }
  if ('clientEmail' in out) {
    out.clientEmail = sanitizeString(out.clientEmail, BLUEPRINT_LIMITS.CLIENT_EMAIL_MAX_LEN);
  }
  if ('clientPhone' in out) {
    out.clientPhone = sanitizeString(out.clientPhone, BLUEPRINT_LIMITS.CLIENT_PHONE_MAX_LEN);
  }
  if ('notes' in out) {
    out.notes = sanitizeString(out.notes, BLUEPRINT_LIMITS.NOTES_MAX_LEN);
  }
  if ('serviceName' in out) {
    out.serviceName = sanitizeString(out.serviceName, BLUEPRINT_LIMITS.SERVICE_NAME_MAX_LEN);
  }
  return out as T;
}
