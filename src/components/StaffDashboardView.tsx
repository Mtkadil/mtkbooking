import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CalendarPlus,
  Check,
  Clock,
  Lock,
  LogOut,
  Mail,
  Plus,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { GoogleCalendarSummary } from '../lib/googleWorkspace';
import {
  formatDateISO,
  formatItalianDate,
  getDueEmailReminders,
  minutesToTime,
  timeToMinutes,
} from '../lib/scheduler';
import type {
  Booking,
  BusyInterval,
  Chair,
  ChairId,
  DueReminderTask,
  ReminderLog,
  ReminderSettings,
  ServiceItem,
} from '../lib/types';
import { GoogleSignInButton } from './GoogleSignInButton';

interface StaffDashboardViewProps {
  chairs: Chair[];
  services: ServiceItem[];
  bookings: Booking[];
  reminderLogs: ReminderLog[];
  reminderSettings: ReminderSettings;
  externalBusyByDate: Record<string, BusyInterval[]>;
  selectedDate: string;
  onSelectDate: (dateISO: string) => void;
  googleUser: User | null;
  googleConnected: boolean;
  googleCalendars: GoogleCalendarSummary[];
  isLoggingInGoogle: boolean;
  isSyncingGoogle: boolean;
  lastSyncedAt: string | null;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onSyncGoogleNow: (dateISO: string) => Promise<void>;
  onMapChairCalendar: (
    chairId: ChairId,
    calendarId: string | null,
    calendarName: string | null
  ) => Promise<void>;
  onCreateThreeChairCalendars: () => Promise<void>;
  onCreateStaffBooking: (input: {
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
  }) => Promise<void>;
  onMarkCompleted: (booking: Booking) => Promise<void>;
  onDeleteBooking: (booking: Booking) => Promise<void>;
  onSendManualReminder: (task: DueReminderTask) => Promise<void>;
  onDispatchAllDueReminders: (tasks: DueReminderTask[]) => Promise<void>;
  onUpdateReminderSettings: (patch: Partial<ReminderSettings>) => Promise<void>;
}

type StaffTab = 'agenda' | 'calendari' | 'promemoria';

export const StaffDashboardView: React.FC<StaffDashboardViewProps> = ({
  chairs,
  services,
  bookings,
  reminderLogs,
  reminderSettings,
  externalBusyByDate,
  selectedDate,
  onSelectDate,
  googleUser,
  googleConnected,
  googleCalendars,
  isLoggingInGoogle,
  isSyncingGoogle,
  lastSyncedAt,
  onGoogleSignIn,
  onGoogleSignOut,
  onSyncGoogleNow,
  onMapChairCalendar,
  onCreateThreeChairCalendars,
  onCreateStaffBooking,
  onMarkCompleted,
  onDeleteBooking,
  onSendManualReminder,
  onDispatchAllDueReminders,
  onUpdateReminderSettings,
}) => {
  const [activeTab, setActiveTab] = useState<StaffTab>('agenda');
  const [showWalkInForm, setShowWalkInForm] = useState(false);

  // Staff walk-in / block form state
  const [walkInChairId, setWalkInChairId] = useState<ChairId>('poltrona-1');
  const [walkInType, setWalkInType] = useState<'walkin' | 'block'>('walkin');
  const [walkInServiceId, setWalkInServiceId] = useState<string>(
    services[0]?.id || 'taglio-sartoriale'
  );
  const [walkInTime, setWalkInTime] = useState('12:00');
  const [walkInDuration, setWalkInDuration] = useState(30);
  const [walkInName, setWalkInName] = useState('');
  const [walkInEmail, setWalkInEmail] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [walkInNotes, setWalkInNotes] = useState('');
  const [walkInError, setWalkInError] = useState<string | null>(null);
  const [isSavingWalkIn, setIsSavingWalkIn] = useState(false);

  const dayBookings = useMemo(() => {
    return bookings
      .filter((b) => b.date === selectedDate && b.status !== 'cancelled')
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
  }, [bookings, selectedDate]);

  const externalDayBusy = useMemo(
    () => externalBusyByDate[selectedDate] || [],
    [externalBusyByDate, selectedDate]
  );

  const dueReminders = useMemo(
    () =>
      getDueEmailReminders({
        bookings,
        reminderLogs,
        settings: reminderSettings,
        nowMs: Date.now(),
      }),
    [bookings, reminderLogs, reminderSettings]
  );

  const dayStats = useMemo(() => {
    const activeAppts = dayBookings.filter((b) => b.status !== 'blocked');
    const totalMinutes = dayBookings.reduce((acc, b) => acc + b.durationMinutes, 0);
    const revenue = activeAppts.reduce((acc, b) => acc + b.priceEur, 0);
    return {
      appointmentsCount: activeAppts.length,
      totalHoursLabel: `${(totalMinutes / 60).toFixed(1)} h`,
      revenueEur: revenue,
      dueRemindersCount: dueReminders.length,
    };
  }, [dayBookings, dueReminders]);

  const handleWalkInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setWalkInError(null);
    if (walkInType === 'walkin' && !walkInName.trim()) {
      setWalkInError('Inserisci il nominativo del cliente.');
      return;
    }

    const svc = services.find((s) => s.id === walkInServiceId);
    const duration =
      walkInType === 'block' ? walkInDuration : svc?.durationMinutes || 30;

    setIsSavingWalkIn(true);
    try {
      await onCreateStaffBooking({
        chairId: walkInChairId,
        serviceId: walkInServiceId,
        date: selectedDate,
        startTime: walkInTime,
        clientName:
          walkInType === 'block'
            ? walkInNotes.trim() || 'Pausa / Indisponibilità'
            : walkInName.trim(),
        clientEmail: walkInEmail.trim(),
        clientPhone: walkInPhone.trim(),
        notes: walkInNotes.trim(),
        isBlock: walkInType === 'block',
        durationMinutes: duration,
      });
      setShowWalkInForm(false);
      setWalkInName('');
      setWalkInEmail('');
      setWalkInPhone('');
      setWalkInNotes('');
    } catch (err) {
      setWalkInError(
        err instanceof Error ? err.message : 'Impossibile salvare lo slot.'
      );
    } finally {
      setIsSavingWalkIn(false);
    }
  };

  const shiftDate = (deltaDays: number) => {
    const [y, m, d] = selectedDate.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + deltaDays);
    onSelectDate(formatDateISO(dt));
  };

  return (
    <div className="space-y-8 pb-16">
      {/* Staff Workspace Header & Google Workspace Connection Bar */}
      <section className="rounded-2xl border border-zinc-200 bg-white p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-medium text-[#165B33]">
              Console Operativa · Gestione 3 Poltrone
            </p>
            <h1 className="mt-1 font-display text-3xl font-semibold text-zinc-900">
              Pannello Staff & Sincronizzazione
            </h1>
            <p className="mt-1 text-sm text-zinc-600">
              {googleConnected && googleUser
                ? `Connesso come ${googleUser.email}${
                    lastSyncedAt
                      ? ` · Ultima sincronizzazione ${new Date(
                          lastSyncedAt
                        ).toLocaleTimeString('it-IT', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}`
                      : ''
                  }`
                : 'Collega il tuo account Google per sincronizzare le 3 poltrone su Google Calendar e inviare promemoria Gmail automatici.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {googleConnected ? (
              <>
                <button
                  type="button"
                  onClick={() => onSyncGoogleNow(selectedDate)}
                  disabled={isSyncingGoogle}
                  className="inline-flex items-center gap-2 rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-sm font-medium text-zinc-900 hover:bg-zinc-50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw
                    className={`h-4 w-4 text-[#165B33] ${
                      isSyncingGoogle ? 'animate-spin' : ''
                    }`}
                  />
                  {isSyncingGoogle ? 'Sincronizzazione...' : 'Sincronizza Google'}
                </button>
                <button
                  type="button"
                  onClick={onGoogleSignOut}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3.5 py-2.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="h-4 w-4" />
                  Disconnetti
                </button>
              </>
            ) : (
              <GoogleSignInButton
                onClick={onGoogleSignIn}
                disabled={isLoggingInGoogle}
                label={isLoggingInGoogle ? 'Accesso in corso...' : 'Sign in with Google'}
              />
            )}
          </div>
        </div>

        {/* Staff Segmented Sub-navigation */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-zinc-100 pt-5">
          <div
            role="tablist"
            aria-label="Sezioni gestione staff"
            className="flex max-w-full flex-wrap gap-1 rounded-lg bg-zinc-100 p-1 sm:inline-flex"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'agenda'}
              onClick={() => setActiveTab('agenda')}
              className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer sm:px-4 ${
                activeTab === 'agenda'
                  ? 'bg-white text-zinc-900 shadow-sm'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Agenda 3 Poltrone
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'calendari'}
              onClick={() => setActiveTab('calendari')}
              className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer sm:px-4 ${
                activeTab === 'calendari'
                  ? 'bg-white text-zinc-900 shadow-sm'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Calendari Google
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'promemoria'}
              onClick={() => setActiveTab('promemoria')}
              className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer sm:px-4 ${
                activeTab === 'promemoria'
                  ? 'bg-white text-zinc-900 shadow-sm'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Promemoria Email ({dueReminders.length})
            </button>
          </div>

          {activeTab === 'agenda' && (
            <button
              type="button"
              onClick={() => setShowWalkInForm((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#165B33] px-4 py-2 text-xs font-medium text-white hover:bg-[#124A29] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Nuovo Appuntamento / Blocco
            </button>
          )}
        </div>
      </section>

      {/* KPI Summary Strip */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-zinc-200 bg-white p-5">
          <p className="text-xs text-zinc-500">Appuntamenti giorno</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-zinc-900 tabular-nums">
            {dayStats.appointmentsCount}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-5">
          <p className="text-xs text-zinc-500">Ore prenotate</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-zinc-900 tabular-nums">
            {dayStats.totalHoursLabel}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-5">
          <p className="text-xs text-zinc-500">Incasso previsto</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-zinc-900 tabular-nums">
            €{dayStats.revenueEur}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-5">
          <p className="text-xs text-zinc-500">Email in coda invio</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-[#165B33] tabular-nums">
            {dayStats.dueRemindersCount}
          </p>
        </div>
      </section>

      {/* TAB 1: AGENDA 3 POLTRONE */}
      {activeTab === 'agenda' && (
        <div className="space-y-6">
          {/* Date Controls */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-white px-5 py-3.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => shiftDate(-1)}
                className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Giorno prima
              </button>
              <button
                type="button"
                onClick={() => onSelectDate(formatDateISO(new Date()))}
                className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-900 hover:bg-zinc-50 cursor-pointer"
              >
                Oggi
              </button>
              <button
                type="button"
                onClick={() => shiftDate(1)}
                className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Giorno dopo
              </button>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-sm font-medium text-zinc-800 capitalize">
                {formatItalianDate(selectedDate)}
              </span>
              <input
                type="date"
                aria-label="Seleziona data agenda staff"
                value={selectedDate}
                onChange={(e) => e.target.value && onSelectDate(e.target.value)}
                className="rounded-lg border border-zinc-300 px-3 py-1.5 font-mono text-xs text-zinc-900"
              />
            </div>
          </div>

          {/* Walk-in / Block Drawer Form */}
          {showWalkInForm && (
            <form
              onSubmit={handleWalkInSubmit}
              className="rounded-xl border border-zinc-300 bg-white p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-zinc-900">
                  Inserimento rapido Staff ({formatItalianDate(selectedDate)})
                </h3>
                <div className="inline-flex rounded-lg bg-zinc-100 p-1">
                  <button
                    type="button"
                    onClick={() => setWalkInType('walkin')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                      walkInType === 'walkin'
                        ? 'bg-white text-zinc-900 shadow-sm'
                        : 'text-zinc-600'
                    }`}
                  >
                    Cliente Walk-in
                  </button>
                  <button
                    type="button"
                    onClick={() => setWalkInType('block')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                      walkInType === 'block'
                        ? 'bg-white text-zinc-900 shadow-sm'
                        : 'text-zinc-600'
                    }`}
                  >
                    Blocca Orario / Pausa
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label
                    htmlFor="staff-chair"
                    className="block text-xs font-medium text-zinc-700"
                  >
                    Poltrona
                  </label>
                  <select
                    id="staff-chair"
                    value={walkInChairId}
                    onChange={(e) => setWalkInChairId(e.target.value as ChairId)}
                    className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900"
                  >
                    {chairs.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} · {c.barberName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="staff-time"
                    className="block text-xs font-medium text-zinc-700"
                  >
                    Orario inizio
                  </label>
                  <input
                    id="staff-time"
                    type="time"
                    step={900}
                    min="09:00"
                    max="19:45"
                    value={walkInTime}
                    onChange={(e) => setWalkInTime(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-2 font-mono text-sm text-zinc-900"
                  />
                </div>

                {walkInType === 'walkin' ? (
                  <div>
                    <label
                      htmlFor="staff-service"
                      className="block text-xs font-medium text-zinc-700"
                    >
                      Servizio
                    </label>
                    <select
                      id="staff-service"
                      value={walkInServiceId}
                      onChange={(e) => setWalkInServiceId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900"
                    >
                      {services.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.durationMinutes} min)
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label
                      htmlFor="staff-duration"
                      className="block text-xs font-medium text-zinc-700"
                    >
                      Durata blocco
                    </label>
                    <select
                      id="staff-duration"
                      value={walkInDuration}
                      onChange={(e) => setWalkInDuration(Number(e.target.value))}
                      className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900"
                    >
                      <option value={15}>15 minuti</option>
                      <option value={30}>30 minuti</option>
                      <option value={45}>45 minuti</option>
                      <option value={60}>60 minuti</option>
                      <option value={120}>2 ore</option>
                    </select>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="staff-client-name"
                    className="block text-xs font-medium text-zinc-700"
                  >
                    {walkInType === 'block' ? 'Motivo blocco' : 'Nome cliente *'}
                  </label>
                  <input
                    id="staff-client-name"
                    type="text"
                    placeholder={
                      walkInType === 'block' ? 'Pausa pranzo / Formazione' : 'Nome e cognome'
                    }
                    value={walkInType === 'block' ? walkInNotes : walkInName}
                    onChange={(e) =>
                      walkInType === 'block'
                        ? setWalkInNotes(e.target.value)
                        : setWalkInName(e.target.value)
                    }
                    className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900"
                  />
                </div>
              </div>

              {walkInType === 'walkin' && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="staff-email"
                      className="block text-xs font-medium text-zinc-700"
                    >
                      Email cliente (per promemoria)
                    </label>
                    <input
                      id="staff-email"
                      type="email"
                      placeholder="cliente@email.it"
                      value={walkInEmail}
                      onChange={(e) => setWalkInEmail(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="staff-phone"
                      className="block text-xs font-medium text-zinc-700"
                    >
                      Telefono
                    </label>
                    <input
                      id="staff-phone"
                      type="tel"
                      placeholder="+39 ..."
                      value={walkInPhone}
                      onChange={(e) => setWalkInPhone(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="staff-notes"
                      className="block text-xs font-medium text-zinc-700"
                    >
                      Note interne
                    </label>
                    <input
                      id="staff-notes"
                      type="text"
                      placeholder="Dettagli servizio"
                      value={walkInNotes}
                      onChange={(e) => setWalkInNotes(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900"
                    />
                  </div>
                </div>
              )}

              {walkInError && (
                <p role="alert" className="text-xs font-medium text-red-700">
                  {walkInError}
                </p>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowWalkInForm(false)}
                  className="rounded-lg border border-zinc-300 px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                >
                  Chiudi
                </button>
                <button
                  type="submit"
                  disabled={isSavingWalkIn}
                  className="rounded-lg bg-[#165B33] px-4 py-2 text-xs font-medium text-white hover:bg-[#124A29] disabled:opacity-60 cursor-pointer"
                >
                  {isSavingWalkIn ? 'Salvataggio...' : 'Salva su Poltrona'}
                </button>
              </div>
            </form>
          )}

          {/* 3-Column Live Chair Grid */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {chairs.map((chair) => {
              const chairBookings = dayBookings.filter((b) => b.chairId === chair.id);
              const chairExternalBusy = externalDayBusy.filter(
                (eb) => eb.chairId === chair.id
              );

              return (
                <div
                  key={chair.id}
                  className="flex flex-col rounded-2xl border border-zinc-200 bg-white"
                >
                  <div className="flex items-center justify-between gap-3 border-b border-zinc-100 p-5">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={chair.avatarUrl}
                        alt={chair.barberName}
                        referrerPolicy="no-referrer"
                        className="h-11 w-11 rounded-lg object-cover border border-zinc-200 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#165B33]">
                          {chair.name}
                        </p>
                        <h3 className="truncate text-base font-semibold text-zinc-900">
                          {chair.barberName}
                        </h3>
                        <p className="truncate text-xs text-zinc-500">
                          {chair.googleCalendarName
                            ? `Google: ${chair.googleCalendarName}`
                            : 'Calendario locale (non collegato)'}
                        </p>
                      </div>
                    </div>
                    <span className="font-mono text-xs font-medium text-zinc-600 tabular-nums shrink-0">
                      {chairBookings.length} slot
                    </span>
                  </div>

                  <div className="flex-1 divide-y divide-zinc-100 p-5">
                    {chairBookings.length === 0 && chairExternalBusy.length === 0 ? (
                      <div className="py-10 text-center">
                        <Calendar className="mx-auto h-7 w-7 text-zinc-300" />
                        <p className="mt-2 text-sm text-zinc-500">
                          Poltrona libera per l'intera giornata
                        </p>
                      </div>
                    ) : (
                      <>
                        {chairBookings.map((bk) => {
                          const isBlocked = bk.status === 'blocked';
                          const isCompleted = bk.status === 'completed';
                          return (
                            <div key={bk.id} className="py-3.5 first:pt-0 last:pb-0">
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-zinc-900 tabular-nums">
                                  <Clock className="h-3.5 w-3.5 text-zinc-400" />
                                  {bk.startTime} – {bk.endTime}
                                </span>
                                <span
                                  className={`text-xs font-medium ${
                                    isBlocked
                                      ? 'text-amber-700'
                                      : isCompleted
                                        ? 'text-zinc-500'
                                        : 'text-[#165B33]'
                                  }`}
                                >
                                  {isBlocked
                                    ? 'Blocco Staff'
                                    : isCompleted
                                      ? 'Completato'
                                      : 'Confermato'}
                                </span>
                              </div>

                              <p className="mt-1 text-sm font-semibold text-zinc-900">
                                {isBlocked ? (
                                  <span className="inline-flex items-center gap-1.5">
                                    <Lock className="h-3.5 w-3.5 text-amber-700" />
                                    {bk.clientName}
                                  </span>
                                ) : (
                                  bk.clientName
                                )}
                              </p>

                              {!isBlocked && (
                                <p className="mt-0.5 text-xs text-zinc-600">
                                  {bk.serviceName} · €{bk.priceEur}
                                  {bk.clientEmail ? ` · ${bk.clientEmail}` : ''}
                                </p>
                              )}

                              {bk.notes && !isBlocked && (
                                <p className="mt-1 text-xs text-zinc-500">{bk.notes}</p>
                              )}

                              <div className="mt-3 flex flex-wrap items-center gap-2">
                                {!isBlocked && !isCompleted && (
                                  <button
                                    type="button"
                                    onClick={() => onMarkCompleted(bk)}
                                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                                  >
                                    <Check className="h-3 w-3 text-[#165B33]" />
                                    Completa
                                  </button>
                                )}
                                {!isBlocked && bk.clientEmail && googleConnected && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onSendManualReminder({
                                        booking: bk,
                                        type: 'confirmation',
                                        scheduledLabel: 'Invio manuale Staff',
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                                  >
                                    <Mail className="h-3 w-3" />
                                    Email
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onDeleteBooking(bk)}
                                  className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  Elimina
                                </button>
                              </div>
                            </div>
                          );
                        })}

                        {chairExternalBusy.map((ext, i) => (
                          <div key={`ext-${i}`} className="py-3 text-xs text-zinc-600">
                            <span className="font-mono font-semibold text-zinc-800 tabular-nums">
                              {minutesToTime(ext.startMinutes)} –{' '}
                              {minutesToTime(ext.endMinutes)}
                            </span>
                            <span className="mx-1.5">·</span>
                            <span>Google Calendar: {ext.label || 'Impegnato'}</span>
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: GOOGLE CALENDAR MAPPING & 3-CHAIR SYNC */}
      {activeTab === 'calendari' && (
        <section className="rounded-2xl border border-zinc-200 bg-white p-6 sm:p-8 space-y-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-2xl font-semibold text-zinc-900">
                Mappatura 3 Poltrone su Google Calendar
              </h2>
              <p className="mt-1 text-sm text-zinc-600">
                Collega ciascuna delle 3 poltrone a un calendario dedicato per la
                sincronizzazione bidirezionale in tempo reale.
              </p>
            </div>

            {googleConnected && (
              <button
                type="button"
                onClick={onCreateThreeChairCalendars}
                className="inline-flex items-center gap-2 rounded-lg bg-[#165B33] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#124A29] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CalendarPlus className="h-4 w-4" />
                Crea 3 Calendari Poltrone
              </button>
            )}
          </div>

          {!googleConnected ? (
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-6 text-center space-y-4">
              <p className="text-sm text-zinc-700">
                Accedi con Google nella barra superiore per caricare i tuoi calendari e
                associarli alle 3 poltrone.
              </p>
              <GoogleSignInButton
                onClick={onGoogleSignIn}
                disabled={isLoggingInGoogle}
                label={isLoggingInGoogle ? 'Accesso in corso...' : 'Sign in with Google'}
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {chairs.map((chair) => (
                <div
                  key={chair.id}
                  className="rounded-xl border border-zinc-200 bg-zinc-50/50 p-5 space-y-3"
                >
                  <div>
                    <p className="text-xs font-medium text-[#165B33]">{chair.name}</p>
                    <h3 className="text-base font-semibold text-zinc-900">
                      {chair.barberName}
                    </h3>
                  </div>

                  <div>
                    <label
                      htmlFor={`cal-map-${chair.id}`}
                      className="block text-xs font-medium text-zinc-700"
                    >
                      Calendario Google associato
                    </label>
                    <select
                      id={`cal-map-${chair.id}`}
                      value={chair.googleCalendarId || ''}
                      onChange={(e) => {
                        const val = e.target.value || null;
                        const found = googleCalendars.find((gc) => gc.id === val);
                        onMapChairCalendar(
                          chair.id,
                          val,
                          found?.summary || (val === 'primary' ? 'Principale' : null)
                        );
                      }}
                      className="mt-1.5 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900"
                    >
                      <option value="">-- Solo locale (nessun calendario) --</option>
                      {googleCalendars.map((cal) => (
                        <option key={cal.id} value={cal.id}>
                          {cal.summary} {cal.primary ? '(Principale)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <p className="text-xs text-zinc-500">
                    {chair.googleCalendarId
                      ? 'Nuove prenotazioni ed eventi esterni sincronizzati in tempo reale.'
                      : 'Associa un calendario per bloccare gli slot occupati su Google.'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: PROMEMORIA EMAIL AUTOMATICI */}
      {activeTab === 'promemoria' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Rules & Automation Controls */}
          <section className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-5 lg:col-span-5">
            <div>
              <h2 className="font-display text-xl font-semibold text-zinc-900">
                Regole Invio Automatico Email
              </h2>
              <p className="mt-1 text-xs text-zinc-600">
                Configura i promemoria Gmail automatici e le notifiche email di Google
                Calendar per i clienti.
              </p>
            </div>

            <div className="space-y-3 divide-y divide-zinc-100">
              <label className="flex items-start justify-between gap-4 pt-2 cursor-pointer">
                <div>
                  <p className="text-sm font-medium text-zinc-900">
                    Email di conferma immediata
                  </p>
                  <p className="text-xs text-zinc-500">
                    Invia riepilogo con codice, poltrona e orario alla creazione.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={reminderSettings.autoConfirmEmail}
                  onChange={(e) =>
                    onUpdateReminderSettings({ autoConfirmEmail: e.target.checked })
                  }
                  className="mt-1 h-4 w-4 accent-[#165B33]"
                />
              </label>

              <label className="flex items-start justify-between gap-4 pt-3 cursor-pointer">
                <div>
                  <p className="text-sm font-medium text-zinc-900">
                    Promemoria 24 ore prima
                  </p>
                  <p className="text-xs text-zinc-500">
                    Ricorda al cliente l'appuntamento il giorno precedente.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={reminderSettings.reminder24h}
                  onChange={(e) =>
                    onUpdateReminderSettings({ reminder24h: e.target.checked })
                  }
                  className="mt-1 h-4 w-4 accent-[#165B33]"
                />
              </label>

              <label className="flex items-start justify-between gap-4 pt-3 cursor-pointer">
                <div>
                  <p className="text-sm font-medium text-zinc-900">
                    Promemoria 2 ore prima
                  </p>
                  <p className="text-xs text-zinc-500">
                    Ultimo avviso automatico prima dell'ingresso in salone.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={reminderSettings.reminder2h}
                  onChange={(e) =>
                    onUpdateReminderSettings({ reminder2h: e.target.checked })
                  }
                  className="mt-1 h-4 w-4 accent-[#165B33]"
                />
              </label>

              <label className="flex items-start justify-between gap-4 pt-3 cursor-pointer">
                <div>
                  <p className="text-sm font-medium text-zinc-900">
                    Invio automatico in background (Gmail)
                  </p>
                  <p className="text-xs text-zinc-500">
                    Spedisce automaticamente i promemoria in scadenza quando Google è
                    connesso.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={reminderSettings.autoDispatchEnabled}
                  onChange={(e) =>
                    onUpdateReminderSettings({
                      autoDispatchEnabled: e.target.checked,
                    })
                  }
                  className="mt-1 h-4 w-4 accent-[#165B33]"
                />
              </label>
            </div>
          </section>

          {/* Right: Due Queue + Delivery Log */}
          <section className="space-y-6 lg:col-span-7">
            <div className="rounded-2xl border border-zinc-200 bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-zinc-900">
                    Coda Promemoria in Scadenza ({dueReminders.length})
                  </h3>
                  <p className="text-xs text-zinc-500">
                    Email pronte per l'invio tramite Gmail API
                  </p>
                </div>

                {dueReminders.length > 0 && googleConnected && (
                  <button
                    type="button"
                    onClick={() => onDispatchAllDueReminders(dueReminders)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#165B33] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#124A29] cursor-pointer"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Invia Tutti Ora
                  </button>
                )}
              </div>

              {dueReminders.length === 0 ? (
                <p className="mt-4 rounded-lg bg-zinc-50 p-4 text-center text-xs text-zinc-500">
                  Nessun promemoria in attesa di invio al momento.
                </p>
              ) : (
                <div className="mt-4 divide-y divide-zinc-100">
                  {dueReminders.map((task) => (
                    <div
                      key={`${task.booking.id}-${task.type}`}
                      className="flex flex-col justify-between gap-3 py-3 sm:flex-row sm:items-center"
                    >
                      <div className="text-xs">
                        <p className="font-semibold text-zinc-900">
                          {task.booking.clientName} · {task.booking.clientEmail}
                        </p>
                        <p className="text-zinc-600">
                          {task.scheduledLabel} · {formatItalianDate(task.booking.date)}{' '}
                          alle {task.booking.startTime}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={!googleConnected}
                        onClick={() => onSendManualReminder(task)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Send className="h-3 w-3" />
                        {googleConnected ? 'Invia Email' : 'Connetti Gmail'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-zinc-200 bg-white p-6">
              <h3 className="text-base font-semibold text-zinc-900">
                Registro Email Inviate ({reminderLogs.length})
              </h3>
              {reminderLogs.length === 0 ? (
                <p className="mt-4 rounded-lg bg-zinc-50 p-4 text-center text-xs text-zinc-500">
                  Nessuna email inviata in questa sessione.
                </p>
              ) : (
                <div className="mt-4 divide-y divide-zinc-100">
                  {reminderLogs.slice(0, 10).map((log) => (
                    <div
                      key={log.id}
                      className="flex items-center justify-between gap-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-zinc-900">
                          {log.clientName} · {log.recipientEmail}
                        </p>
                        <p className="text-zinc-500">
                          {log.bookingCode} · {log.type} ·{' '}
                          {new Date(log.sentAt).toLocaleString('it-IT')}
                        </p>
                      </div>
                      <span
                        className={`font-medium shrink-0 ${
                          log.status === 'sent' ? 'text-[#165B33]' : 'text-red-700'
                        }`}
                      >
                        {log.status === 'sent' ? 'Inviata' : 'Errore'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
