export type ChairId = 'poltrona-1' | 'poltrona-2' | 'poltrona-3';

export interface Chair {
  id: ChairId;
  number: 1 | 2 | 3;
  name: string;
  barberName: string;
  specialty: string;
  avatarUrl: string;
  googleCalendarId: string | null;
  googleCalendarName: string | null;
  active: boolean;
}

export interface ServiceItem {
  id: string;
  name: string;
  durationMinutes: number;
  priceEur: number;
  description: string;
}

export type BookingStatus = 'confirmed' | 'completed' | 'cancelled' | 'blocked';

export type BookingSource = 'client_web' | 'staff_walkin' | 'staff_block' | 'google_sync';

export interface Booking {
  id: string;
  code: string;
  chairId: ChairId;
  serviceId: string;
  serviceName: string;
  durationMinutes: number;
  priceEur: number;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  notes: string;
  status: BookingStatus;
  source: BookingSource;
  googleEventId?: string | null;
  googleCalendarId?: string | null;
  googleHtmlLink?: string | null;
  emailReminderOptIn: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ReminderType = 'confirmation' | 'reminder_24h' | 'reminder_2h';

export interface ReminderLog {
  id: string;
  bookingId: string;
  bookingCode: string;
  recipientEmail: string;
  clientName: string;
  type: ReminderType;
  status: 'sent' | 'failed';
  gmailMessageId?: string | null;
  errorMessage?: string | null;
  sentAt: string;
}

export interface ReminderSettings {
  autoConfirmEmail: boolean;
  reminder24h: boolean;
  reminder2h: boolean;
  autoDispatchEnabled: boolean;
}

export interface ShopHours {
  openTime: string; // "09:00"
  closeTime: string; // "20:00"
  slotStepMinutes: number; // 30
  closedWeekdays: number[]; // [0] = Sunday
}

export interface BusyInterval {
  chairId: ChairId;
  startMinutes: number;
  endMinutes: number;
  source: 'booking' | 'google_calendar' | 'block';
  label?: string;
}

export interface TimeSlotAvailability {
  time: string;
  startMinutes: number;
  freeChairIds: ChairId[];
  occupiedChairIds: ChairId[];
}

export interface DueReminderTask {
  booking: Booking;
  type: ReminderType;
  scheduledLabel: string;
}

export interface AppStatePayload {
  chairs: Chair[];
  services: ServiceItem[];
  bookings: Booking[];
  reminderLogs: ReminderLog[];
  reminderSettings: ReminderSettings;
  shopHours: ShopHours;
  lastUpdatedAt: string;
}
