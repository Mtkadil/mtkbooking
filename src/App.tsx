import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { Calendar, ClipboardList, Scissors, X } from 'lucide-react';
import { ClientBookingView } from './components/ClientBookingView';
import { ConfirmDialog } from './components/ConfirmDialog';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { StaffDashboardView } from './components/StaffDashboardView';
import {
  deleteBookingFromFirestore,
  isAdminUser,
  saveBookingToFirestore,
  saveChairToFirestore,
  saveReminderLogToFirestore,
  saveReminderSettingsToFirestore,
  seedInitialFirestoreStateIfEmpty,
  subscribeFirestoreForAuthenticatedUser,
  updateBookingInFirestore,
} from './lib/firebaseClient';
import {
  createGoogleCalendar,
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  getInMemoryAccessToken,
  initGoogleAuth,
  listGoogleCalendars,
  sendEmailViaGmail,
  signInWithGoogleWorkspace,
  signOutGoogleWorkspace,
  type GoogleCalendarSummary,
} from './lib/googleWorkspace';
import {
  buildReminderEmailContent,
  DEFAULT_CHAIRS,
  DEFAULT_REMINDER_SETTINGS,
  DEFAULT_SERVICES,
  DEFAULT_SHOP_HOURS,
  formatDateISO,
  formatItalianDate,
  getDueEmailReminders,
} from './lib/scheduler';
import type {
  AppStatePayload,
  Booking,
  BusyInterval,
  Chair,
  ChairId,
  DueReminderTask,
  ReminderSettings,
} from './lib/types';

type AppMode = 'client' | 'staff';

interface PendingConfirmState {
  title: string;
  description: string;
  details: string[];
  confirmLabel: string;
  tone: 'primary' | 'danger';
  action: () => Promise<void>;
}

export default function App() {
  const [mode, setMode] = useState<AppMode>('client');
  const [appState, setAppState] = useState<AppStatePayload>({
    chairs: DEFAULT_CHAIRS,
    services: DEFAULT_SERVICES,
    bookings: [],
    reminderLogs: [],
    reminderSettings: DEFAULT_REMINDER_SETTINGS,
    shopHours: DEFAULT_SHOP_HOURS,
    lastUpdatedAt: new Date().toISOString(),
  });
  const [isLoadingState, setIsLoadingState] = useState(true);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  const [staffDate, setStaffDate] = useState<string>(() => {
    const dt = new Date();
    if (dt.getDay() === 0) dt.setDate(dt.getDate() + 1);
    return formatDateISO(dt);
  });

  // Google Workspace state (token cached strictly in memory inside googleWorkspace.ts)
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [googleConnected, setGoogleConnected] = useState(false);
  const [googleCalendars, setGoogleCalendars] = useState<GoogleCalendarSummary[]>([]);
  const [isLoggingInGoogle, setIsLoggingInGoogle] = useState(false);
  const [isSyncingGoogle, setIsSyncingGoogle] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [externalBusyByDate, setExternalBusyByDate] = useState<
    Record<string, BusyInterval[]>
  >({});

  const [confirmState, setConfirmState] = useState<PendingConfirmState | null>(null);
  const [isConfirmBusy, setIsConfirmBusy] = useState(false);

  const dispatchingRef = useRef(false);

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch('/api/state');
      if (!res.ok) throw new Error('Errore caricamento agenda del salone');
      const data = (await res.json()) as AppStatePayload;
      setAppState(data);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : 'Errore di connessione al server.'
      );
    } finally {
      setIsLoadingState(false);
    }
  }, []);

  useEffect(() => {
    fetchState();
  }, [fetchState]);

  // Real-time Server-Sent Events synchronization across tabs/devices
  useEffect(() => {
    const evtSource = new EventSource('/api/events');
    evtSource.addEventListener('state-update', () => {
      fetchState();
    });
    return () => {
      evtSource.close();
    };
  }, [fetchState]);

  // Initialize Firebase Google Auth listener
  useEffect(() => {
    const unsubscribe = initGoogleAuth(
      (user, _token) => {
        setGoogleUser(user);
        setGoogleConnected(true);
      },
      (user) => {
        setGoogleUser(user);
        setGoogleConnected(false);
        setGoogleCalendars([]);
      }
    );
    return () => unsubscribe();
  }, []);

  // Firestore real-time listeners (strictly attached only after auth is ready and user is authenticated)
  useEffect(() => {
    if (!googleUser || !googleUser.emailVerified) return;

    seedInitialFirestoreStateIfEmpty({
      user: googleUser,
      chairs: appState.chairs,
      reminderSettings: appState.reminderSettings,
    }).catch((err) => {
      setBannerError(
        err instanceof Error ? err.message : 'Errore inizializzazione Firestore.'
      );
    });

    const unsubscribe = subscribeFirestoreForAuthenticatedUser({
      user: googleUser,
      onChairs: (fsChairs) => {
        if (fsChairs.length > 0) {
          setAppState((prev) => ({ ...prev, chairs: fsChairs }));
        }
      },
      onBookings: (fsBookings) => {
        if (fsBookings.length === 0) return;
        setAppState((prev) => {
          const byId = new Map(prev.bookings.map((b) => [b.id, b]));
          for (const fb of fsBookings) {
            byId.set(fb.id, fb);
          }
          return { ...prev, bookings: Array.from(byId.values()) };
        });
      },
      onReminderSettings: (fsSettings) => {
        setAppState((prev) => ({ ...prev, reminderSettings: fsSettings }));
      },
      onReminderLogs: (fsLogs) => {
        if (fsLogs.length === 0) return;
        setAppState((prev) => {
          const byId = new Map(prev.reminderLogs.map((l) => [l.id, l]));
          for (const fl of fsLogs) {
            byId.set(fl.id, fl);
          }
          const merged = Array.from(byId.values()).sort((a, b) =>
            b.sentAt.localeCompare(a.sentAt)
          );
          return { ...prev, reminderLogs: merged.slice(0, 100) };
        });
      },
      onError: (err) => {
        setBannerError(err.message);
      },
    });

    return () => unsubscribe();
  }, [googleUser]);

  const syncGoogleForDates = useCallback(
    async (datesToSync: string[], chairsOverride?: Chair[]) => {
      const token = getInMemoryAccessToken();
      if (!token) return;

      const chairsList = chairsOverride || appState.chairs;
      const mappedChairs = chairsList.filter((c) => Boolean(c.googleCalendarId));
      if (mappedChairs.length === 0) return;

      const timeZone =
        Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome';

      setIsSyncingGoogle(true);
      try {
        const nextBusy: Record<string, BusyInterval[]> = {};
        for (const dateISO of datesToSync) {
          const url = new URL('/api/availability', window.location.origin);
          url.searchParams.set('date', dateISO);
          url.searchParams.set('timeZone', timeZone);

          const res = await fetch(url.toString(), {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          });

          if (res.status === 401) {
            await signOutGoogleWorkspace();
            setGoogleUser(null);
            setGoogleConnected(false);
            setGoogleCalendars([]);
            throw new Error(
              'Sessione Google scaduta: accedi nuovamente per sincronizzare Google Calendar.'
            );
          }

          const data = await res.json();
          if (!res.ok) {
            throw new Error(
              data.error || 'Errore durante la sincronizzazione con Google Calendar.'
            );
          }
          nextBusy[dateISO] = (data.externalBusy || []) as BusyInterval[];
        }
        setExternalBusyByDate((prev) => ({ ...prev, ...nextBusy }));
        setLastSyncedAt(new Date().toISOString());
      } catch (err) {
        setBannerError(
          err instanceof Error
            ? err.message
            : 'Errore durante la sincronizzazione con Google Calendar.'
        );
      } finally {
        setIsSyncingGoogle(false);
      }
    },
    [appState.chairs]
  );

  // Periodic real-time Google Calendar polling while connected
  useEffect(() => {
    if (!googleConnected) return;
    const todayISO = formatDateISO(new Date());
    const dates = Array.from(new Set([todayISO, staffDate]));
    syncGoogleForDates(dates);

    const timer = setInterval(() => {
      syncGoogleForDates(dates);
    }, 30000);

    return () => clearInterval(timer);
  }, [googleConnected, staffDate, syncGoogleForDates]);

  const handleGoogleSignIn = async () => {
    if (isLoggingInGoogle) return;
    setIsLoggingInGoogle(true);
    setBannerError(null);
    try {
      const authResult = await signInWithGoogleWorkspace();
      if (!authResult) {
        return;
      }
      const { user, accessToken } = authResult;
      setGoogleUser(user);
      setGoogleConnected(true);
      const cals = await listGoogleCalendars(accessToken);
      setGoogleCalendars(cals);
      setBannerSuccess(`Connesso a Google Calendar e Gmail (${user.email})`);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : 'Accesso con Google non riuscito.'
      );
    } finally {
      setIsLoggingInGoogle(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await signOutGoogleWorkspace();
    setGoogleUser(null);
    setGoogleConnected(false);
    setGoogleCalendars([]);
    setExternalBusyByDate({});
    setLastSyncedAt(null);
  };

  // Automatic background Gmail reminder dispatcher (only when user opted-in via confirmation)
  const dispatchEmailTask = useCallback(
    async (task: DueReminderTask, token: string) => {
      const chair = appState.chairs.find((c) => c.id === task.booking.chairId);
      const { subject, htmlBody, textBody } = buildReminderEmailContent({
        booking: task.booking,
        chair,
        type: task.type,
      });

      try {
        const { messageId } = await sendEmailViaGmail({
          accessToken: token,
          to: task.booking.clientEmail,
          subject,
          htmlBody,
          textBody,
        });

        const logRes = await fetch('/api/reminders/log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookingId: task.booking.id,
            bookingCode: task.booking.code,
            recipientEmail: task.booking.clientEmail,
            clientName: task.booking.clientName,
            type: task.type,
            status: 'sent',
            gmailMessageId: messageId,
          }),
        });
        if (logRes.ok && googleUser && isAdminUser(googleUser)) {
          const logJson = await logRes.json();
          if (logJson.log) {
            await saveReminderLogToFirestore(logJson.log, googleUser.uid);
          }
        }
        return true;
      } catch (err) {
        const failRes = await fetch('/api/reminders/log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookingId: task.booking.id,
            bookingCode: task.booking.code,
            recipientEmail: task.booking.clientEmail,
            clientName: task.booking.clientName,
            type: task.type,
            status: 'failed',
            errorMessage: err instanceof Error ? err.message : 'Errore invio Gmail',
          }),
        });
        if (failRes.ok && googleUser && isAdminUser(googleUser)) {
          const failJson = await failRes.json();
          if (failJson.log) {
            await saveReminderLogToFirestore(failJson.log, googleUser.uid).catch(
              () => {}
            );
          }
        }
        return false;
      }
    },
    [appState.chairs, googleUser]
  );

  useEffect(() => {
    if (!googleConnected || !appState.reminderSettings.autoDispatchEnabled) return;

    const runAutoDispatch = async () => {
      const token = getInMemoryAccessToken();
      if (!token || dispatchingRef.current) return;

      const due = getDueEmailReminders({
        bookings: appState.bookings,
        reminderLogs: appState.reminderLogs,
        settings: appState.reminderSettings,
        nowMs: Date.now(),
      });

      if (due.length === 0) return;
      dispatchingRef.current = true;
      try {
        for (const task of due) {
          await dispatchEmailTask(task, token);
        }
        await fetchState();
      } finally {
        dispatchingRef.current = false;
      }
    };

    runAutoDispatch();
    const timer = setInterval(runAutoDispatch, 30000);
    return () => clearInterval(timer);
  }, [
    googleConnected,
    appState.reminderSettings,
    appState.bookings,
    appState.reminderLogs,
    dispatchEmailTask,
    fetchState,
  ]);

  const askConfirmation = (config: PendingConfirmState) => {
    setConfirmState(config);
  };

  const executeConfirmedAction = async () => {
    if (!confirmState) return;
    setIsConfirmBusy(true);
    try {
      await confirmState.action();
      setConfirmState(null);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : 'Operazione non riuscita.'
      );
    } finally {
      setIsConfirmBusy(false);
    }
  };

  // Client booking creation (confirms before calling Google Calendar / Gmail APIs when connected)
  const handleCreateClientBooking = async (input: {
    serviceId: string;
    preferredChairId: ChairId | 'any';
    date: string;
    startTime: string;
    clientName: string;
    clientEmail: string;
    clientPhone: string;
    notes: string;
    emailReminderOptIn: boolean;
  }): Promise<{ booking: Booking; chair: Chair; emailDispatched: boolean } | null> => {
    const token = getInMemoryAccessToken();

    const performBooking = async (): Promise<{
      booking: Booking;
      chair: Chair;
      emailDispatched: boolean;
    }> => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const timeZone =
        Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome';

      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...input,
          source: 'client_web',
          timeZone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Errore durante la creazione della prenotazione.');
      }

      let booking = data.booking as Booking;
      const chair = data.chair as Chair;
      let emailDispatched = false;

      if (token) {
        const calendarId = chair.googleCalendarId || 'primary';
        try {
          const gEvent = await createGoogleCalendarEvent({
            accessToken: token,
            calendarId,
            booking,
            chair,
          });
          const patchRes = await fetch(`/api/bookings/${booking.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              googleEventId: gEvent.eventId,
              googleCalendarId: calendarId,
              googleHtmlLink: gEvent.htmlLink,
            }),
          });
          if (patchRes.ok) {
            const patched = await patchRes.json();
            booking = patched.booking as Booking;
          }
        } catch (err) {
          setBannerError(
            err instanceof Error
              ? `Appuntamento salvato in salone, ma sincronizzazione Google Calendar non riuscita: ${err.message}`
              : 'Errore sincronizzazione Google Calendar.'
          );
        }

        if (input.emailReminderOptIn && appState.reminderSettings.autoConfirmEmail) {
          emailDispatched = await dispatchEmailTask(
            {
              booking,
              type: 'confirmation',
              scheduledLabel: 'Conferma immediata',
            },
            token
          );
        }
      }

      if (googleUser && googleUser.emailVerified) {
        await saveBookingToFirestore(booking, googleUser.uid);
      }

      await fetchState();
      return { booking, chair, emailDispatched };
    };

    if (token) {
      return new Promise((resolve, reject) => {
        askConfirmation({
          title: 'Confermare appuntamento e sincronizzazione Google?',
          description:
            'Verrà creato un evento su Google Calendar con promemoria email automatici e inviata una email di conferma tramite Gmail.',
          details: [
            `Cliente: ${input.clientName} (${input.clientEmail})`,
            `Data e orario: ${formatItalianDate(input.date)} alle ${input.startTime}`,
          ],
          confirmLabel: 'Conferma e Sincronizza',
          tone: 'primary',
          action: async () => {
            try {
              const result = await performBooking();
              resolve(result);
            } catch (err) {
              reject(err);
              throw err;
            }
          },
        });
      });
    }

    return performBooking();
  };

  const handleDeleteOrCancelBooking = async (booking: Booking) => {
    const token = getInMemoryAccessToken();
    const hasGoogleEvent = Boolean(booking.googleEventId && booking.googleCalendarId);

    askConfirmation({
      title: `Eliminare l'appuntamento ${booking.code}?`,
      description: hasGoogleEvent
        ? 'Questa azione rimuoverà la prenotazione dal salone e cancellerà il relativo evento da Google Calendar.'
        : 'Questa azione rimuoverà definitivamente la prenotazione e libererà subito la poltrona.',
      details: [
        `Cliente: ${booking.clientName}`,
        `Data: ${formatItalianDate(booking.date)} · ${booking.startTime}–${booking.endTime}`,
      ],
      confirmLabel: 'Conferma Eliminazione',
      tone: 'danger',
      action: async () => {
        if (hasGoogleEvent && token && booking.googleCalendarId && booking.googleEventId) {
          await deleteGoogleCalendarEvent({
            accessToken: token,
            calendarId: booking.googleCalendarId,
            eventId: booking.googleEventId,
          });
        }
        const res = await fetch(`/api/bookings/${booking.id}`, {
          method: 'DELETE',
        });
        if (!res.ok) {
          throw new Error('Impossibile eliminare la prenotazione.');
        }
        if (googleUser && googleUser.emailVerified) {
          if (isAdminUser(googleUser)) {
            await deleteBookingFromFirestore(booking.id);
          } else {
            await updateBookingInFirestore(booking.id, { status: 'cancelled' });
          }
        }
        await fetchState();
        setBannerSuccess(`Appuntamento ${booking.code} eliminato.`);
      },
    });
  };

  const handleCreateStaffBooking = async (input: {
    chairId: ChairId;
    serviceId: string;
    date: string;
    startTime: string;
    clientName: string;
    clientEmail: string;
    clientPhone: string;
    notes: string;
    isBlock: boolean;
    durationMinutes: number;
  }) => {
    const token = getInMemoryAccessToken();
    const chair = appState.chairs.find((c) => c.id === input.chairId);

    const saveStaffEntry = async () => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const timeZone =
        Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome';

      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          serviceId: input.serviceId,
          preferredChairId: input.chairId,
          date: input.date,
          startTime: input.startTime,
          clientName: input.clientName,
          clientEmail: input.clientEmail,
          clientPhone: input.clientPhone,
          notes: input.notes,
          status: input.isBlock ? 'blocked' : 'confirmed',
          source: input.isBlock ? 'staff_block' : 'staff_walkin',
          durationOverrideMinutes: input.durationMinutes,
          emailReminderOptIn: Boolean(input.clientEmail),
          timeZone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Errore salvataggio poltrona.');
      }

      const created = data.booking as Booking;
      const assignedChair = data.chair as Chair;

      let savedStaffBooking = created;
      if (token) {
        const calendarId = assignedChair.googleCalendarId || 'primary';
        const gEvent = await createGoogleCalendarEvent({
          accessToken: token,
          calendarId,
          booking: created,
          chair: assignedChair,
        });
        const patchRes = await fetch(`/api/bookings/${created.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            googleEventId: gEvent.eventId,
            googleCalendarId: calendarId,
            googleHtmlLink: gEvent.htmlLink,
          }),
        });
        if (patchRes.ok) {
          const patchedJson = await patchRes.json();
          savedStaffBooking = (patchedJson.booking as Booking) || created;
        }
      }

      if (googleUser && googleUser.emailVerified) {
        await saveBookingToFirestore(savedStaffBooking, googleUser.uid);
      }

      await fetchState();
      setBannerSuccess(
        input.isBlock
          ? `Blocco salvato su ${assignedChair.name}.`
          : `Appuntamento walk-in registrato su ${assignedChair.name}.`
      );
    };

    if (token) {
      askConfirmation({
        title: input.isBlock
          ? 'Bloccare orario anche su Google Calendar?'
          : 'Creare appuntamento su Google Calendar?',
        description: `L'operazione aggiornerà l'agenda della ${chair?.name} e creerà un evento su Google Calendar.`,
        details: [
          `Poltrona: ${chair?.name} (${chair?.barberName})`,
          `Data e ora: ${formatItalianDate(input.date)} alle ${input.startTime}`,
          `Voce: ${input.clientName}`,
        ],
        confirmLabel: 'Conferma e Sincronizza',
        tone: 'primary',
        action: saveStaffEntry,
      });
      return;
    }

    await saveStaffEntry();
  };

  const handleMarkCompleted = async (booking: Booking) => {
    const res = await fetch(`/api/bookings/${booking.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    });
    if (res.ok) {
      if (googleUser && isAdminUser(googleUser)) {
        await updateBookingInFirestore(booking.id, { status: 'completed' });
      }
      await fetchState();
    }
  };

  const handleMapChairCalendar = async (
    chairId: ChairId,
    calendarId: string | null,
    calendarName: string | null
  ) => {
    const res = await fetch(`/api/chairs/${chairId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        googleCalendarId: calendarId,
        googleCalendarName: calendarName,
      }),
    });
    if (res.ok) {
      const updated = await res.json();
      const updatedChair = updated.chair as Chair;
      if (googleUser && isAdminUser(googleUser)) {
        await saveChairToFirestore(updatedChair);
      }
      const nextChairs = appState.chairs.map((c) =>
        c.id === chairId ? updatedChair : c
      );
      await fetchState();
      if (calendarId) {
        await syncGoogleForDates([staffDate], nextChairs);
      }
    }
  };

  const handleCreateThreeChairCalendars = async () => {
    const token = getInMemoryAccessToken();
    if (!token) return;

    askConfirmation({
      title: 'Creare 3 calendari dedicati in Google Calendar?',
      description:
        'Verranno creati 3 nuovi calendari secondari nel tuo account Google e collegati automaticamente alle rispettive poltrone.',
      details: [
        'Brera Barba — Poltrona 1 (Marco Rinaldi)',
        'Brera Barba — Poltrona 2 (Luca Ferretti)',
        'Brera Barba — Poltrona 3 (Matteo Conti)',
      ],
      confirmLabel: 'Crea 3 Calendari',
      tone: 'primary',
      action: async () => {
        for (const chair of appState.chairs) {
          const created = await createGoogleCalendar(
            token,
            `Brera Barba — ${chair.name} (${chair.barberName})`,
            `Calendario appuntamenti ${chair.name} - ${chair.specialty}`
          );
          const chairUpdateRes = await fetch(`/api/chairs/${chair.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              googleCalendarId: created.id,
              googleCalendarName: created.summary,
            }),
          });
          if (chairUpdateRes.ok && googleUser && isAdminUser(googleUser)) {
            const updatedChairJson = await chairUpdateRes.json();
            if (updatedChairJson.chair) {
              await saveChairToFirestore(updatedChairJson.chair as Chair);
            }
          }
        }
        const refreshedList = await listGoogleCalendars(token);
        setGoogleCalendars(refreshedList);
        await fetchState();
        setBannerSuccess('3 calendari Google creati e associati alle poltrone.');
      },
    });
  };

  const handleSendManualReminder = async (task: DueReminderTask) => {
    const token = getInMemoryAccessToken();
    if (!token) return;

    askConfirmation({
      title: 'Inviare email di promemoria tramite Gmail?',
      description:
        'Verrà inviata immediatamente una email dal tuo account Gmail al cliente selezionato.',
      details: [
        `Destinatario: ${task.booking.clientName} (${task.booking.clientEmail})`,
        `Tipo: ${task.scheduledLabel}`,
        `Appuntamento: ${formatItalianDate(task.booking.date)} alle ${task.booking.startTime}`,
      ],
      confirmLabel: 'Invia Email',
      tone: 'primary',
      action: async () => {
        const ok = await dispatchEmailTask(task, token);
        await fetchState();
        if (ok) {
          setBannerSuccess(`Email inviata a ${task.booking.clientEmail}`);
        } else {
          throw new Error('Invio email tramite Gmail non riuscito.');
        }
      },
    });
  };

  const handleDispatchAllDueReminders = async (tasks: DueReminderTask[]) => {
    const token = getInMemoryAccessToken();
    if (!token || tasks.length === 0) return;

    askConfirmation({
      title: `Inviare ${tasks.length} email di promemoria tramite Gmail?`,
      description:
        'Tutti i promemoria in scadenza verranno spediti dal tuo account Gmail ai rispettivi clienti.',
      details: tasks
        .slice(0, 5)
        .map(
          (t) => `${t.booking.clientName} (${t.booking.clientEmail}) — ${t.scheduledLabel}`
        ),
      confirmLabel: `Invia ${tasks.length} Email`,
      tone: 'primary',
      action: async () => {
        for (const t of tasks) {
          await dispatchEmailTask(t, token);
        }
        await fetchState();
        setBannerSuccess(`${tasks.length} email di promemoria elaborate.`);
      },
    });
  };

  const handleUpdateReminderSettings = async (patch: Partial<ReminderSettings>) => {
    if (patch.autoDispatchEnabled === true) {
      askConfirmation({
        title: 'Attivare invio automatico promemoria Gmail?',
        description:
          'Quando Google è connesso, il sistema invierà automaticamente le email di conferma e i promemoria 24h e 2h prima senza ulteriori conferme.',
        details: [
          'Nessuna email duplicata: ogni invio viene registrato nel log.',
          'Puoi disattivare l’invio automatico in qualsiasi momento.',
        ],
        confirmLabel: 'Attiva Invio Automatico',
        tone: 'primary',
        action: async () => {
          const settingsRes = await fetch('/api/settings/reminders', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch),
          });
          if (settingsRes.ok && googleUser && isAdminUser(googleUser)) {
            const settingsJson = await settingsRes.json();
            if (settingsJson.reminderSettings) {
              await saveReminderSettingsToFirestore(settingsJson.reminderSettings);
            }
          }
          await fetchState();
        },
      });
      return;
    }

    const settingsRes = await fetch('/api/settings/reminders', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (settingsRes.ok && googleUser && isAdminUser(googleUser)) {
      const settingsJson = await settingsRes.json();
      if (settingsJson.reminderSettings) {
        await saveReminderSettingsToFirestore(settingsJson.reminderSettings);
      }
    }
    await fetchState();
  };

  const navigateClientSection = (anchorId?: string) => {
    setMode('client');
    if (anchorId) {
      setTimeout(() => {
        document
          .getElementById(anchorId)
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
  };

  return (
    <div className="min-h-screen bg-[#f7f7f5] text-[#141517] pb-20 md:pb-0">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 border-b border-zinc-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-4 py-3.5 sm:px-6 lg:px-8">
          {/* Zone 1: Single text wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              navigateClientSection();
            }}
            className="font-display text-xl font-bold tracking-tight text-zinc-900 whitespace-nowrap shrink-0"
          >
            Brera Barba
          </a>

          {/* Zone 2: Clean single-line text nav links */}
          <nav
            aria-label="Navigazione principale"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-600"
          >
            <button
              type="button"
              onClick={() => navigateClientSection('prenota-studio')}
              className={`hover:text-zinc-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'client' ? 'text-zinc-900 underline underline-offset-4' : ''
              }`}
            >
              Prenota
            </button>
            <button
              type="button"
              onClick={() => navigateClientSection('poltrone-live-heading')}
              className="hover:text-zinc-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Le 3 Poltrone
            </button>
            <button
              type="button"
              onClick={() => navigateClientSection('mie-prenotazioni')}
              className="hover:text-zinc-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Appuntamenti
            </button>
            <button
              type="button"
              onClick={() => setMode('staff')}
              className={`hover:text-zinc-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'staff' ? 'text-zinc-900 underline underline-offset-4' : ''
              }`}
            >
              Gestione Staff
            </button>
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() =>
                mode === 'client'
                  ? setMode('staff')
                  : navigateClientSection('prenota-studio')
              }
              className="rounded-lg bg-[#141517] px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {mode === 'client' ? 'Area Staff' : 'Vista Cliente'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main id="top" className="mx-auto max-w-7xl px-4 pt-6 sm:px-6 lg:px-8 lg:pt-8">
        {/* Notifications */}
        {bannerError && (
          <div
            role="alert"
            className="mb-6 flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
          >
            <span>{bannerError}</span>
            <button
              type="button"
              aria-label="Chiudi avviso errore"
              onClick={() => setBannerError(null)}
              className="rounded p-1 hover:bg-red-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {bannerSuccess && (
          <div
            role="status"
            className="mb-6 flex items-center justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950"
          >
            <span>{bannerSuccess}</span>
            <button
              type="button"
              aria-label="Chiudi notifica"
              onClick={() => setBannerSuccess(null)}
              className="rounded p-1 hover:bg-emerald-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {isLoadingState ? (
          <div className="space-y-6">
            <div className="h-72 animate-pulse rounded-2xl bg-zinc-200" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="h-36 animate-pulse rounded-xl bg-zinc-200" />
              <div className="h-36 animate-pulse rounded-xl bg-zinc-200" />
              <div className="h-36 animate-pulse rounded-xl bg-zinc-200" />
              <div className="h-36 animate-pulse rounded-xl bg-zinc-200" />
            </div>
          </div>
        ) : mode === 'client' ? (
          <ClientBookingView
            chairs={appState.chairs}
            services={appState.services}
            bookings={appState.bookings}
            externalBusyByDate={externalBusyByDate}
            shopHours={appState.shopHours}
            googleConnected={googleConnected}
            isSyncingGoogle={isSyncingGoogle}
            onCreateBooking={handleCreateClientBooking}
            onCancelBooking={handleDeleteOrCancelBooking}
          />
        ) : (
          <StaffDashboardView
            chairs={appState.chairs}
            services={appState.services}
            bookings={appState.bookings}
            reminderLogs={appState.reminderLogs}
            reminderSettings={appState.reminderSettings}
            externalBusyByDate={externalBusyByDate}
            selectedDate={staffDate}
            onSelectDate={setStaffDate}
            googleUser={googleUser}
            googleConnected={googleConnected}
            googleCalendars={googleCalendars}
            isLoggingInGoogle={isLoggingInGoogle}
            isSyncingGoogle={isSyncingGoogle}
            lastSyncedAt={lastSyncedAt}
            onGoogleSignIn={handleGoogleSignIn}
            onGoogleSignOut={handleGoogleSignOut}
            onSyncGoogleNow={(d) => syncGoogleForDates([d])}
            onMapChairCalendar={handleMapChairCalendar}
            onCreateThreeChairCalendars={handleCreateThreeChairCalendars}
            onCreateStaffBooking={handleCreateStaffBooking}
            onMarkCompleted={handleMarkCompleted}
            onDeleteBooking={handleDeleteOrCancelBooking}
            onSendManualReminder={handleSendManualReminder}
            onDispatchAllDueReminders={handleDispatchAllDueReminders}
            onUpdateReminderSettings={handleUpdateReminderSettings}
          />
        )}
      </main>

      {/* Clean Footer */}
      <footer className="border-t border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 px-4 py-6 text-xs text-zinc-500 sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <p>Brera Barba · Via Solferino 18, 20121 Milano · Lun–Sab 09:00–20:00</p>
          <div className="flex items-center gap-4">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setMode(mode === 'client' ? 'staff' : 'client')}
              className="font-medium text-zinc-700 hover:text-zinc-900 cursor-pointer"
            >
              {mode === 'client' ? 'Passa a Gestione Staff' : 'Torna a Vista Cliente'}
            </button>
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Tab Bar (< 15% viewport height) */}
      <nav
        aria-label="Navigazione rapida mobile"
        className="fixed bottom-0 left-0 right-0 z-40 grid h-14 grid-cols-3 border-t border-zinc-200 bg-white/95 backdrop-blur-md md:hidden"
      >
        <button
          type="button"
          onClick={() => navigateClientSection('prenota-studio')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
            mode === 'client' ? 'text-[#165B33]' : 'text-zinc-500'
          }`}
        >
          <Scissors className="h-4 w-4" />
          <span>Prenota</span>
        </button>
        <button
          type="button"
          onClick={() => navigateClientSection('mie-prenotazioni')}
          className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-zinc-600 cursor-pointer"
        >
          <Calendar className="h-4 w-4" />
          <span>Appuntamenti</span>
        </button>
        <button
          type="button"
          onClick={() => setMode('staff')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
            mode === 'staff' ? 'text-[#165B33]' : 'text-zinc-500'
          }`}
        >
          <ClipboardList className="h-4 w-4" />
          <span>Staff</span>
        </button>
      </nav>

      <OfflineIndicator />

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        details={confirmState?.details || []}
        confirmLabel={confirmState?.confirmLabel || 'Conferma'}
        tone={confirmState?.tone || 'primary'}
        busy={isConfirmBusy}
        onConfirm={executeConfirmedAction}
        onCancel={() => {
          if (!isConfirmBusy) setConfirmState(null);
        }}
      />
    </div>
  );
}
