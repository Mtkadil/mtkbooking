import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type { Booking, BusyInterval, Chair, ChairId } from './types';
import { timeToMinutes } from './scheduler';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.calendars',
  'https://www.googleapis.com/auth/gmail.send',
] as const;

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({
  prompt: 'consent',
});

let isSigningIn = false;
// In-memory cache ONLY (never localStorage or sessionStorage)
let cachedAccessToken: string | null = null;

export function initGoogleAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: (user: User | null) => void
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.(user);
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.(null);
    }
  });
}

export async function signInWithGoogleWorkspace(): Promise<{
  user: User;
  accessToken: string;
} | null> {
  if (isSigningIn) return null;
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Impossibile ottenere il token di accesso per Google Calendar e Gmail.'
      );
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request'
    ) {
      return null;
    }
    if (code === 'auth/popup-blocked') {
      throw new Error(
        'Finestra popup bloccata dal browser. Consenti i popup per questo sito e riprova.'
      );
    }
    if (code === 'auth/network-request-failed') {
      throw new Error(
        'Errore di rete durante l’accesso con Google. Controlla la connessione e riprova.'
      );
    }
    if (code === 'auth/unauthorized-domain') {
      throw new Error(
        'Questo dominio non è autorizzato per l’autenticazione Google in Firebase.'
      );
    }
    throw err;
  } finally {
    isSigningIn = false;
  }
}

export function getInMemoryAccessToken(): string | null {
  return cachedAccessToken;
}

export async function signOutGoogleWorkspace(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
}

export interface GoogleCalendarSummary {
  id: string;
  summary: string;
  primary?: boolean;
  accessRole?: string;
  backgroundColor?: string;
  timeZone?: string;
}

export async function listGoogleCalendars(
  accessToken: string
): Promise<GoogleCalendarSummary[]> {
  const res = await fetch(
    'https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=writer',
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      err?.error?.message || `Errore lettura calendari Google (${res.status})`
    );
  }
  const data = await res.json();
  return (data.items || []) as GoogleCalendarSummary[];
}

export async function createGoogleCalendar(
  accessToken: string,
  summary: string,
  description: string,
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome'
): Promise<GoogleCalendarSummary> {
  const res = await fetch('https://www.googleapis.com/calendar/v3/calendars', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      summary,
      description,
      timeZone,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      err?.error?.message || `Errore creazione calendario Google (${res.status})`
    );
  }
  return (await res.json()) as GoogleCalendarSummary;
}

interface GoogleEventItem {
  id: string;
  summary?: string;
  status?: string;
  htmlLink?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

export async function fetchGoogleCalendarBusyIntervals(params: {
  accessToken: string;
  calendarId: string;
  chairId: ChairId;
  dateISO: string;
}): Promise<{ busy: BusyInterval[]; eventIds: string[] }> {
  const { accessToken, calendarId, chairId, dateISO } = params;
  const dayStart = new Date(`${dateISO}T00:00:00`);
  const dayEnd = new Date(`${dateISO}T23:59:59`);

  const url = new URL(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      calendarId
    )}/events`
  );
  url.searchParams.set('singleEvents', 'true');
  url.searchParams.set('orderBy', 'startTime');
  url.searchParams.set('timeMin', dayStart.toISOString());
  url.searchParams.set('timeMax', dayEnd.toISOString());

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      err?.error?.message || `Errore sincronizzazione eventi (${res.status})`
    );
  }

  const data = await res.json();
  const items = (data.items || []) as GoogleEventItem[];
  const busy: BusyInterval[] = [];
  const eventIds: string[] = [];

  for (const item of items) {
    if (item.status === 'cancelled') continue;
    eventIds.push(item.id);

    if (item.start?.dateTime && item.end?.dateTime) {
      const startDt = new Date(item.start.dateTime);
      const endDt = new Date(item.end.dateTime);
      const startMin = startDt.getHours() * 60 + startDt.getMinutes();
      const endMin = endDt.getHours() * 60 + endDt.getMinutes();
      if (endMin > startMin) {
        busy.push({
          chairId,
          startMinutes: startMin,
          endMinutes: endMin,
          source: 'google_calendar',
          label: item.summary || 'Impegnato su Google Calendar',
        });
      }
    } else if (item.start?.date) {
      // All-day event blocks full working day
      busy.push({
        chairId,
        startMinutes: timeToMinutes('09:00'),
        endMinutes: timeToMinutes('20:00'),
        source: 'google_calendar',
        label: item.summary || 'Giornata intera su Google Calendar',
      });
    }
  }

  return { busy, eventIds };
}

export async function createGoogleCalendarEvent(params: {
  accessToken: string;
  calendarId: string;
  booking: Booking;
  chair: Chair;
}): Promise<{ eventId: string; htmlLink: string | null }> {
  const { accessToken, calendarId, booking, chair } = params;
  const timeZone =
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome';

  const startDate = new Date(`${booking.date}T${booking.startTime}:00`);
  const endDate = new Date(`${booking.date}T${booking.endTime}:00`);

  const summary =
    booking.status === 'blocked'
      ? `[Blocco ${chair.name}] ${booking.notes || 'Pausa Staff'}`
      : `${booking.serviceName} — ${booking.clientName} (${chair.name})`;

  const descriptionLines = [
    `Codice Prenotazione: ${booking.code}`,
    `Poltrona: ${chair.name} (${chair.barberName})`,
    `Servizio: ${booking.serviceName} (${booking.durationMinutes} min · €${booking.priceEur})`,
    booking.clientPhone ? `Telefono: ${booking.clientPhone}` : '',
    booking.notes ? `Note: ${booking.notes}` : '',
  ].filter(Boolean);

  const payload: Record<string, unknown> = {
    summary,
    location: 'Brera Barba, Via Solferino 18, Milano',
    description: descriptionLines.join('\n'),
    start: {
      dateTime: startDate.toISOString(),
      timeZone,
    },
    end: {
      dateTime: endDate.toISOString(),
      timeZone,
    },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'email', minutes: 24 * 60 },
        { method: 'email', minutes: 120 },
        { method: 'popup', minutes: 30 },
      ],
    },
  };

  if (booking.clientEmail && booking.status !== 'blocked') {
    payload.attendees = [
      {
        email: booking.clientEmail,
        displayName: booking.clientName,
      },
    ];
  }

  const sendUpdates = booking.clientEmail && booking.status !== 'blocked' ? 'all' : 'none';
  const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
    calendarId
  )}/events?sendUpdates=${sendUpdates}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      err?.error?.message || `Errore creazione evento Calendar (${res.status})`
    );
  }

  const created = await res.json();
  return {
    eventId: created.id as string,
    htmlLink: (created.htmlLink as string) || null,
  };
}

export async function deleteGoogleCalendarEvent(params: {
  accessToken: string;
  calendarId: string;
  eventId: string;
}): Promise<void> {
  const { accessToken, calendarId, eventId } = params;
  const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
    calendarId
  )}/events/${encodeURIComponent(eventId)}?sendUpdates=all`;

  const res = await fetch(url, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok && res.status !== 404 && res.status !== 410) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      err?.error?.message || `Errore eliminazione evento Calendar (${res.status})`
    );
  }
}

function toBase64UrlUTF8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sendEmailViaGmail(params: {
  accessToken: string;
  to: string;
  subject: string;
  htmlBody: string;
  textBody: string;
}): Promise<{ messageId: string }> {
  const { accessToken, to, subject, htmlBody, textBody } = params;
  const boundary = `brera_barba_${Date.now().toString(36)}`;
  const encodedSubject = `=?UTF-8?B?${btoa(
    String.fromCharCode(...new TextEncoder().encode(subject))
  )}?=`;

  const mimeLines = [
    `To: ${to}`,
    `Subject: ${encodedSubject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    textBody,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    htmlBody,
    '',
    `--${boundary}--`,
  ];

  const raw = toBase64UrlUTF8(mimeLines.join('\r\n'));

  const res = await fetch(
    'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw }),
    }
  );

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      err?.error?.message || `Errore invio email tramite Gmail (${res.status})`
    );
  }

  const data = await res.json();
  return { messageId: (data.id as string) || 'sent' };
}
