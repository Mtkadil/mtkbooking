import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  buildAvailabilityResponse,
  extractBearerToken,
  GoogleCalendarAuthError,
  queryGoogleCalendarsForDate,
  verifySlotAvailabilityForBooking,
} from './src/lib/backendAvailability';
import {
  DEFAULT_CHAIRS,
  DEFAULT_REMINDER_SETTINGS,
  DEFAULT_SERVICES,
  DEFAULT_SHOP_HOURS,
  formatDateISO,
  minutesToTime,
  timeToMinutes,
} from './src/lib/scheduler';
import type {
  AppStatePayload,
  Booking,
  BusyInterval,
  Chair,
  ChairId,
  ReminderLog,
  ReminderSettings,
} from './src/lib/types';

const PORT = 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

function createSeedState(): AppStatePayload {
  const now = new Date();
  // Ensure seed dates fall on open weekdays (if today is Sunday, shift seed to Monday)
  const todayDt = new Date(now);
  if (todayDt.getDay() === 0) todayDt.setDate(todayDt.getDate() + 1);
  const tomorrowDt = new Date(todayDt);
  tomorrowDt.setDate(todayDt.getDate() + 1);
  if (tomorrowDt.getDay() === 0) tomorrowDt.setDate(tomorrowDt.getDate() + 1);

  const todayISO = formatDateISO(todayDt);
  const tomorrowISO = formatDateISO(tomorrowDt);
  const stamp = now.toISOString();

  const seedBookings: Booking[] = [
    {
      id: 'seed-1',
      code: 'BB-401',
      chairId: 'poltrona-1',
      serviceId: 'taglio-sartoriale',
      serviceName: 'Taglio Sartoriale',
      durationMinutes: 30,
      priceEur: 28,
      date: todayISO,
      startTime: '10:00',
      endTime: '10:30',
      clientName: 'Alessandro Bianchi',
      clientEmail: 'a.bianchi@example.it',
      clientPhone: '+39 347 8120394',
      notes: 'Sfumatura media, riga laterale sinistra',
      status: 'confirmed',
      source: 'client_web',
      emailReminderOptIn: true,
      createdAt: stamp,
      updatedAt: stamp,
    },
    {
      id: 'seed-2',
      code: 'BB-402',
      chairId: 'poltrona-2',
      serviceId: 'completo',
      serviceName: 'Taglio + Barba Completo',
      durationMinutes: 60,
      priceEur: 45,
      date: todayISO,
      startTime: '11:00',
      endTime: '12:00',
      clientName: 'Federico Moretti',
      clientEmail: 'f.moretti@example.it',
      clientPhone: '+39 339 5041128',
      notes: 'Panno caldo doppio, olio al cedro',
      status: 'confirmed',
      source: 'client_web',
      emailReminderOptIn: true,
      createdAt: stamp,
      updatedAt: stamp,
    },
    {
      id: 'seed-3',
      code: 'BB-403',
      chairId: 'poltrona-3',
      serviceId: 'rasatura',
      serviceName: 'Rasatura Tradizionale',
      durationMinutes: 45,
      priceEur: 32,
      date: todayISO,
      startTime: '15:00',
      endTime: '15:45',
      clientName: 'Lorenzo Galli',
      clientEmail: 'l.galli@example.it',
      clientPhone: '+39 348 9201455',
      notes: 'Pelle sensibile',
      status: 'confirmed',
      source: 'staff_walkin',
      emailReminderOptIn: true,
      createdAt: stamp,
      updatedAt: stamp,
    },
    {
      id: 'seed-4',
      code: 'BB-404',
      chairId: 'poltrona-1',
      serviceId: 'barba-panno',
      serviceName: 'Barba & Panno Caldo',
      durationMinutes: 30,
      priceEur: 22,
      date: tomorrowISO,
      startTime: '10:30',
      endTime: '11:00',
      clientName: 'Davide Esposito',
      clientEmail: 'd.esposito@example.it',
      clientPhone: '+39 331 6678910',
      notes: '',
      status: 'confirmed',
      source: 'client_web',
      emailReminderOptIn: true,
      createdAt: stamp,
      updatedAt: stamp,
    },
    {
      id: 'seed-5',
      code: 'BB-405',
      chairId: 'poltrona-2',
      serviceId: 'taglio-sartoriale',
      serviceName: 'Taglio Sartoriale',
      durationMinutes: 30,
      priceEur: 28,
      date: tomorrowISO,
      startTime: '14:30',
      endTime: '15:00',
      clientName: 'Simone De Luca',
      clientEmail: 's.deluca@example.it',
      clientPhone: '+39 340 2198374',
      notes: 'Taper fade basso',
      status: 'confirmed',
      source: 'client_web',
      emailReminderOptIn: true,
      createdAt: stamp,
      updatedAt: stamp,
    },
  ];

  return {
    chairs: DEFAULT_CHAIRS,
    services: DEFAULT_SERVICES,
    bookings: seedBookings,
    reminderLogs: [],
    reminderSettings: DEFAULT_REMINDER_SETTINGS,
    shopHours: DEFAULT_SHOP_HOURS,
    lastUpdatedAt: stamp,
  };
}

function loadStore(): AppStatePayload {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as AppStatePayload;
      if (parsed && Array.isArray(parsed.chairs) && Array.isArray(parsed.bookings)) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Ripristino store predefinito:', err);
  }
  const initial = createSeedState();
  saveStore(initial);
  return initial;
}

function saveStore(state: AppStatePayload): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  state.lastUpdatedAt = new Date().toISOString();
  fs.writeFileSync(STORE_PATH, JSON.stringify(state, null, 2), 'utf-8');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  let state = loadStore();
  const sseClients = new Set<express.Response>();
  const googleBusyCache = new Map<
    string,
    { busy: BusyInterval[]; syncedAtMs: number }
  >();
  const GOOGLE_CACHE_TTL_MS = 60_000;

  function resolveSafeTimeZone(rawTz: unknown): string {
    if (typeof rawTz !== 'string' || !rawTz.trim()) return 'Europe/Rome';
    try {
      Intl.DateTimeFormat(undefined, { timeZone: rawTz.trim() });
      return rawTz.trim();
    } catch {
      return 'Europe/Rome';
    }
  }

  function isValidDateISO(val: unknown): val is string {
    return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val);
  }

  function isValidTimeHHMM(val: unknown): val is string {
    return typeof val === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(val);
  }

  function isValidChairPreference(val: unknown): val is ChairId | 'any' {
    return (
      val === 'any' ||
      val === 'poltrona-1' ||
      val === 'poltrona-2' ||
      val === 'poltrona-3'
    );
  }

  async function resolveGoogleBusyForDate(
    dateISO: string,
    timeZone: string,
    bearerToken: string | null
  ): Promise<{ busy: BusyInterval[]; googleSynced: boolean }> {
    const hasMappedCalendars = state.chairs.some(
      (c) => c.active && Boolean(c.googleCalendarId)
    );

    if (bearerToken && hasMappedCalendars) {
      const { busyIntervals } = await queryGoogleCalendarsForDate({
        accessToken: bearerToken,
        chairs: state.chairs,
        dateISO,
        timeZone,
        shopHours: state.shopHours,
      });
      googleBusyCache.set(dateISO, {
        busy: busyIntervals,
        syncedAtMs: Date.now(),
      });
      return { busy: busyIntervals, googleSynced: true };
    }

    const cached = googleBusyCache.get(dateISO);
    if (cached && Date.now() - cached.syncedAtMs <= GOOGLE_CACHE_TTL_MS) {
      return { busy: cached.busy, googleSynced: true };
    }

    return { busy: [], googleSynced: false };
  }

  function broadcastUpdate(reason: string) {
    const payload = JSON.stringify({
      reason,
      lastUpdatedAt: state.lastUpdatedAt,
    });
    for (const res of sseClients) {
      res.write(`event: state-update\ndata: ${payload}\n\n`);
    }
  }

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, chairs: state.chairs.length, bookings: state.bookings.length });
  });

  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(
      `event: connected\ndata: ${JSON.stringify({ lastUpdatedAt: state.lastUpdatedAt })}\n\n`
    );
    sseClients.add(res);

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  app.get('/api/state', (_req, res) => {
    res.json(state);
  });

  app.get('/api/availability', async (req, res) => {
    const {
      date,
      serviceId,
      durationMinutes: rawDuration,
      chairId = 'any',
      timeZone: rawTimeZone,
      minStartMinutes: rawMinStart,
    } = req.query;

    if (!isValidDateISO(date)) {
      res.status(400).json({ error: 'Parametro date non valido (atteso YYYY-MM-DD).' });
      return;
    }

    if (!isValidChairPreference(chairId)) {
      res.status(400).json({ error: 'Parametro chairId non valido.' });
      return;
    }

    const service =
      typeof serviceId === 'string'
        ? state.services.find((s) => s.id === serviceId)
        : undefined;
    const durationMinutes =
      Number(rawDuration) > 0 && Number(rawDuration) <= 240
        ? Math.round(Number(rawDuration))
        : service?.durationMinutes || 30;

    const minStartMinutes =
      rawMinStart !== undefined && !Number.isNaN(Number(rawMinStart))
        ? Number(rawMinStart)
        : null;

    const timeZone = resolveSafeTimeZone(rawTimeZone);
    const bearerToken = extractBearerToken(req.headers.authorization);

    try {
      const { busy, googleSynced } = await resolveGoogleBusyForDate(
        date,
        timeZone,
        bearerToken
      );

      const responsePayload = buildAvailabilityResponse({
        dateISO: date,
        durationMinutes,
        preferredChairId: chairId,
        chairs: state.chairs,
        bookings: state.bookings,
        googleBusyIntervals: busy,
        shopHours: state.shopHours,
        googleSynced,
        minStartMinutes,
      });

      res.json({
        ...responsePayload,
        mappedChairsCount: state.chairs.filter((c) => Boolean(c.googleCalendarId)).length,
      });
    } catch (err) {
      if (err instanceof GoogleCalendarAuthError) {
        googleBusyCache.delete(date);
        res.status(401).json({ error: err.message, code: 'GOOGLE_AUTH_REQUIRED' });
        return;
      }
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Errore durante la verifica disponibilità su Google Calendar.',
      });
    }
  });

  app.post('/api/bookings', async (req, res) => {
    const body = req.body || {};
    const {
      serviceId,
      preferredChairId = 'any',
      date,
      startTime,
      clientName,
      clientEmail = '',
      clientPhone = '',
      notes = '',
      status = 'confirmed',
      source = 'client_web',
      emailReminderOptIn = true,
      durationOverrideMinutes,
      googleEventId = null,
      googleCalendarId = null,
      googleHtmlLink = null,
      timeZone: rawTimeZone,
    } = body;

    if (!isValidDateISO(date) || !isValidTimeHHMM(startTime)) {
      res.status(400).json({ error: 'Formato data (YYYY-MM-DD) o orario (HH:MM) non valido.' });
      return;
    }

    if (!isValidChairPreference(preferredChairId)) {
      res.status(400).json({ error: 'Poltrona selezionata non valida.' });
      return;
    }

    if (!clientName || !String(clientName).trim()) {
      res.status(400).json({ error: 'Il nominativo è obbligatorio.' });
      return;
    }

    if (source === 'client_web' && (!clientEmail || !String(clientEmail).includes('@'))) {
      res.status(400).json({ error: 'Inserisci un indirizzo email valido per conferma e promemoria.' });
      return;
    }

    const service =
      state.services.find((s) => s.id === serviceId) ||
      (status === 'blocked'
        ? {
            id: 'staff-block',
            name: 'Blocco Orario Staff',
            durationMinutes: Number(durationOverrideMinutes) || 30,
            priceEur: 0,
            description: 'Indisponibilità poltrona',
          }
        : null);

    if (!service) {
      res.status(400).json({ error: 'Servizio selezionato non valido.' });
      return;
    }

    const durationMinutes =
      Number(durationOverrideMinutes) > 0 && Number(durationOverrideMinutes) <= 240
        ? Math.round(Number(durationOverrideMinutes))
        : service.durationMinutes;

    const timeZone = resolveSafeTimeZone(rawTimeZone);
    const bearerToken = extractBearerToken(req.headers.authorization);

    let googleBusyIntervals: BusyInterval[] = [];
    let googleSynced = false;
    try {
      const resolved = await resolveGoogleBusyForDate(date, timeZone, bearerToken);
      googleBusyIntervals = resolved.busy;
      googleSynced = resolved.googleSynced;
    } catch (err) {
      if (err instanceof GoogleCalendarAuthError) {
        googleBusyCache.delete(date);
        res.status(401).json({ error: err.message, code: 'GOOGLE_AUTH_REQUIRED' });
        return;
      }
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Impossibile verificare la disponibilità su Google Calendar.',
      });
      return;
    }

    const slotCheck = verifySlotAvailabilityForBooking({
      dateISO: date,
      startTime,
      durationMinutes,
      preferredChairId,
      chairs: state.chairs,
      bookings: state.bookings,
      googleBusyIntervals,
      shopHours: state.shopHours,
    });

    if (!slotCheck.allowed || !slotCheck.assignedChair) {
      const statusCode =
        slotCheck.reason === 'shop_closed' || slotCheck.reason === 'outside_hours'
          ? 400
          : 409;
      res.status(statusCode).json({
        error:
          slotCheck.errorMessage ||
          'Nessuna poltrona disponibile nella fascia oraria richiesta.',
        reason: slotCheck.reason,
        googleSynced,
      });
      return;
    }

    const assignedChair = slotCheck.assignedChair;
    const startMin = timeToMinutes(startTime);
    const endTime = minutesToTime(startMin + durationMinutes);
    const nowISO = new Date().toISOString();
    const randomCode = `BB-${Math.floor(500 + Math.random() * 499)}`;

    const safeHtmlLink =
      typeof googleHtmlLink === 'string' && googleHtmlLink.startsWith('https://')
        ? googleHtmlLink
        : null;

    const newBooking: Booking = {
      id: `bk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      code: randomCode,
      chairId: assignedChair.id,
      serviceId: service.id,
      serviceName: service.name,
      durationMinutes,
      priceEur: service.priceEur,
      date,
      startTime,
      endTime,
      clientName: String(clientName).trim(),
      clientEmail: String(clientEmail).trim(),
      clientPhone: String(clientPhone).trim(),
      notes: String(notes).trim(),
      status: status === 'blocked' ? 'blocked' : 'confirmed',
      source,
      googleEventId,
      googleCalendarId,
      googleHtmlLink: safeHtmlLink,
      emailReminderOptIn: Boolean(emailReminderOptIn),
      createdAt: nowISO,
      updatedAt: nowISO,
    };

    state.bookings = [...state.bookings, newBooking];
    saveStore(state);
    broadcastUpdate('booking_created');

    res.status(201).json({
      booking: newBooking,
      chair: assignedChair,
      googleSynced,
    });
  });

  app.patch('/api/bookings/:id', (req, res) => {
    const { id } = req.params;
    const idx = state.bookings.findIndex((b) => b.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Appuntamento non trovato.' });
      return;
    }

    const current = state.bookings[idx];
    const patch = req.body || {};

    const safeHtmlLink =
      patch.googleHtmlLink === null
        ? null
        : typeof patch.googleHtmlLink === 'string' &&
            patch.googleHtmlLink.startsWith('https://')
          ? patch.googleHtmlLink
          : current.googleHtmlLink;

    const updated: Booking = {
      ...current,
      status: patch.status ?? current.status,
      notes: patch.notes !== undefined ? String(patch.notes) : current.notes,
      googleEventId:
        patch.googleEventId !== undefined ? patch.googleEventId : current.googleEventId,
      googleCalendarId:
        patch.googleCalendarId !== undefined
          ? patch.googleCalendarId
          : current.googleCalendarId,
      googleHtmlLink: safeHtmlLink,
      updatedAt: new Date().toISOString(),
    };

    state.bookings[idx] = updated;
    saveStore(state);
    broadcastUpdate('booking_updated');
    res.json({ booking: updated });
  });

  app.delete('/api/bookings/:id', (req, res) => {
    const { id } = req.params;
    const exists = state.bookings.some((b) => b.id === id);
    if (!exists) {
      res.status(404).json({ error: 'Appuntamento non trovato.' });
      return;
    }
    state.bookings = state.bookings.filter((b) => b.id !== id);
    saveStore(state);
    broadcastUpdate('booking_deleted');
    res.json({ ok: true });
  });

  app.put('/api/chairs/:id', (req, res) => {
    const { id } = req.params;
    const idx = state.chairs.findIndex((c) => c.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Poltrona non trovata.' });
      return;
    }
    const patch = req.body || {};

    let nextCalendarId = state.chairs[idx].googleCalendarId;
    if (patch.googleCalendarId !== undefined) {
      if (patch.googleCalendarId === null || patch.googleCalendarId === '') {
        nextCalendarId = null;
      } else if (
        typeof patch.googleCalendarId === 'string' &&
        !/[\s/?#\\]/.test(patch.googleCalendarId) &&
        !patch.googleCalendarId.includes('..')
      ) {
        nextCalendarId = patch.googleCalendarId;
      } else {
        res.status(400).json({ error: 'Identificativo calendario Google non valido.' });
        return;
      }
    }

    const updated: Chair = {
      ...state.chairs[idx],
      barberName:
        patch.barberName !== undefined
          ? String(patch.barberName)
          : state.chairs[idx].barberName,
      specialty:
        patch.specialty !== undefined
          ? String(patch.specialty)
          : state.chairs[idx].specialty,
      googleCalendarId: nextCalendarId,
      googleCalendarName:
        patch.googleCalendarName !== undefined
          ? patch.googleCalendarName
          : state.chairs[idx].googleCalendarName,
      active: patch.active !== undefined ? Boolean(patch.active) : state.chairs[idx].active,
    };
    state.chairs[idx] = updated;
    googleBusyCache.clear();
    saveStore(state);
    broadcastUpdate('chair_updated');
    res.json({ chair: updated });
  });

  app.put('/api/settings/reminders', (req, res) => {
    const patch = req.body || {};
    const next: ReminderSettings = {
      autoConfirmEmail:
        patch.autoConfirmEmail !== undefined
          ? Boolean(patch.autoConfirmEmail)
          : state.reminderSettings.autoConfirmEmail,
      reminder24h:
        patch.reminder24h !== undefined
          ? Boolean(patch.reminder24h)
          : state.reminderSettings.reminder24h,
      reminder2h:
        patch.reminder2h !== undefined
          ? Boolean(patch.reminder2h)
          : state.reminderSettings.reminder2h,
      autoDispatchEnabled:
        patch.autoDispatchEnabled !== undefined
          ? Boolean(patch.autoDispatchEnabled)
          : state.reminderSettings.autoDispatchEnabled,
    };
    state.reminderSettings = next;
    saveStore(state);
    broadcastUpdate('reminder_settings_updated');
    res.json({ reminderSettings: next });
  });

  app.post('/api/reminders/log', (req, res) => {
    const body = req.body || {};
    const entry: ReminderLog = {
      id: `rem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      bookingId: String(body.bookingId || ''),
      bookingCode: String(body.bookingCode || ''),
      recipientEmail: String(body.recipientEmail || ''),
      clientName: String(body.clientName || ''),
      type: body.type || 'confirmation',
      status: body.status === 'failed' ? 'failed' : 'sent',
      gmailMessageId: body.gmailMessageId || null,
      errorMessage: body.errorMessage || null,
      sentAt: new Date().toISOString(),
    };

    state.reminderLogs = [entry, ...state.reminderLogs].slice(0, 100);
    saveStore(state);
    broadcastUpdate('reminder_logged');
    res.status(201).json({ log: entry });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      plugins: hmrDisabled
        ? [
            {
              name: 'disable-hmr-client-ws',
              enforce: 'post',
              transform(code, id) {
                const cleanId = id.split('?')[0].replace(/\\/g, '/');
                if (cleanId.endsWith('/vite/dist/client/client.mjs')) {
                  return code.replace(
                    /let wsTransport = createWebSocketModuleRunnerTransport\(\{[\s\S]*?\}\);/,
                    'let wsTransport = { connect: async () => {}, disconnect: async () => {}, send: () => {} };'
                  );
                }
              },
            },
          ]
        : [],
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        ws: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Brera Barba server in ascolto su http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Errore avvio server:', err);
  process.exit(1);
});
