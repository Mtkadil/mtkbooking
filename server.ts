import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  DEFAULT_CHAIRS,
  DEFAULT_REMINDER_SETTINGS,
  DEFAULT_SERVICES,
  DEFAULT_SHOP_HOURS,
  formatDateISO,
  minutesToTime,
  pickBestChairForSlot,
  timeToMinutes,
} from './src/lib/scheduler';
import type {
  AppStatePayload,
  Booking,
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

  app.post('/api/bookings', (req, res) => {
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
    } = body;

    if (!date || !startTime || !clientName || !String(clientName).trim()) {
      res.status(400).json({ error: 'Data, orario e nominativo sono obbligatori.' });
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

    const durationMinutes = Number(durationOverrideMinutes) || service.durationMinutes;
    const assignedChair = pickBestChairForSlot({
      dateISO: String(date),
      startTime: String(startTime),
      durationMinutes,
      preferredChairId: preferredChairId as ChairId | 'any',
      chairs: state.chairs,
      bookings: state.bookings,
    });

    if (!assignedChair) {
      res.status(409).json({
        error:
          'Lo slot selezionato non è più disponibile sulla poltrona scelta. Aggiorna gli orari.',
      });
      return;
    }

    const startMin = timeToMinutes(String(startTime));
    const endTime = minutesToTime(startMin + durationMinutes);
    const nowISO = new Date().toISOString();
    const randomCode = `BB-${Math.floor(500 + Math.random() * 499)}`;

    const newBooking: Booking = {
      id: `bk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      code: randomCode,
      chairId: assignedChair.id,
      serviceId: service.id,
      serviceName: service.name,
      durationMinutes,
      priceEur: service.priceEur,
      date: String(date),
      startTime: String(startTime),
      endTime,
      clientName: String(clientName).trim(),
      clientEmail: String(clientEmail).trim(),
      clientPhone: String(clientPhone).trim(),
      notes: String(notes).trim(),
      status: status === 'blocked' ? 'blocked' : 'confirmed',
      source,
      googleEventId,
      googleCalendarId,
      googleHtmlLink,
      emailReminderOptIn: Boolean(emailReminderOptIn),
      createdAt: nowISO,
      updatedAt: nowISO,
    };

    state.bookings = [...state.bookings, newBooking];
    saveStore(state);
    broadcastUpdate('booking_created');

    res.status(201).json({ booking: newBooking, chair: assignedChair });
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
      googleHtmlLink:
        patch.googleHtmlLink !== undefined ? patch.googleHtmlLink : current.googleHtmlLink,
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
      googleCalendarId:
        patch.googleCalendarId !== undefined
          ? patch.googleCalendarId
          : state.chairs[idx].googleCalendarId,
      googleCalendarName:
        patch.googleCalendarName !== undefined
          ? patch.googleCalendarName
          : state.chairs[idx].googleCalendarName,
      active: patch.active !== undefined ? Boolean(patch.active) : state.chairs[idx].active,
    };
    state.chairs[idx] = updated;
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

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Brera Barba server in ascolto su http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Errore avvio server:', err);
  process.exit(1);
});
