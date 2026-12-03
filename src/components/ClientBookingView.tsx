import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Mail,
  Scissors,
  Search,
  Trash2,
  UserCheck,
} from 'lucide-react';
import {
  computeChairAvailabilityForDate,
  formatDateISO,
  formatItalianDate,
  getNextDaysISO,
  isShopClosedOnDate,
  minutesToTime,
  timeToMinutes,
} from '../lib/scheduler';
import type {
  Booking,
  BusyInterval,
  Chair,
  ChairId,
  ServiceItem,
  ShopHours,
} from '../lib/types';
import { PWAInstallButton } from './PWAInstallButton';

interface ClientBookingViewProps {
  chairs: Chair[];
  services: ServiceItem[];
  bookings: Booking[];
  externalBusyByDate: Record<string, BusyInterval[]>;
  shopHours: ShopHours;
  googleConnected: boolean;
  isSyncingGoogle: boolean;
  onCreateBooking: (input: {
    serviceId: string;
    preferredChairId: ChairId | 'any';
    date: string;
    startTime: string;
    clientName: string;
    clientEmail: string;
    clientPhone: string;
    notes: string;
    emailReminderOptIn: boolean;
  }) => Promise<{ booking: Booking; chair: Chair; emailDispatched: boolean } | null>;
  onCancelBooking: (booking: Booking) => Promise<void>;
}

const HERO_IMAGE = '/src/assets/images/barber_shop_hero_1796333191477.jpg';

export const ClientBookingView: React.FC<ClientBookingViewProps> = ({
  chairs,
  services,
  bookings,
  externalBusyByDate,
  shopHours,
  googleConnected,
  isSyncingGoogle,
  onCreateBooking,
  onCancelBooking,
}) => {
  const daysList = useMemo(() => getNextDaysISO(new Date(), 14), []);
  const todayISO = formatDateISO(new Date());

  const firstBookableDay = useMemo(() => {
    const now = new Date();
    const todayMinStart = now.getHours() * 60 + now.getMinutes() + 15;
    for (const dayISO of daysList) {
      if (isShopClosedOnDate(dayISO, shopHours)) continue;
      const slots = computeChairAvailabilityForDate({
        dateISO: dayISO,
        durationMinutes: 30,
        chairs,
        bookings,
        externalBusy: externalBusyByDate[dayISO] || [],
        shopHours,
        preferredChairId: 'any',
        minStartMinutes: dayISO === todayISO ? todayMinStart : null,
      });
      if (slots.some((s) => s.freeChairIds.length > 0)) {
        return dayISO;
      }
    }
    return daysList.find((d) => !isShopClosedOnDate(d, shopHours)) || daysList[0];
  }, [daysList, shopHours, chairs, bookings, externalBusyByDate, todayISO]);

  const [selectedServiceId, setSelectedServiceId] = useState<string>(
    services[0]?.id || 'taglio-sartoriale'
  );
  const [selectedChairId, setSelectedChairId] = useState<ChairId | 'any'>('any');
  const [selectedDate, setSelectedDate] = useState<string>(firstBookableDay);
  const [hasUserPickedDate, setHasUserPickedDate] = useState(false);
  const [selectedTime, setSelectedTime] = useState<string>('');

  const activeDate = hasUserPickedDate ? selectedDate : firstBookableDay;

  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [emailReminderOptIn, setEmailReminderOptIn] = useState(true);

  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmedReceipt, setConfirmedReceipt] = useState<{
    booking: Booking;
    chair: Chair;
    emailDispatched: boolean;
  } | null>(null);

  const [lookupQuery, setLookupQuery] = useState('');
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const selectedService = useMemo(
    () => services.find((s) => s.id === selectedServiceId) || services[0],
    [services, selectedServiceId]
  );

  const minStartMinutesForDate = useMemo(() => {
    if (activeDate !== todayISO) return null;
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes() + 15;
  }, [activeDate, todayISO]);

  const slotsForSelectedDate = useMemo(() => {
    if (!selectedService) return [];
    return computeChairAvailabilityForDate({
      dateISO: activeDate,
      durationMinutes: selectedService.durationMinutes,
      chairs,
      bookings,
      externalBusy: externalBusyByDate[activeDate] || [],
      shopHours,
      preferredChairId: selectedChairId,
      minStartMinutes: minStartMinutesForDate,
    });
  }, [
    activeDate,
    selectedService,
    chairs,
    bookings,
    externalBusyByDate,
    shopHours,
    selectedChairId,
    minStartMinutesForDate,
  ]);

  const availableSlots = useMemo(
    () => slotsForSelectedDate.filter((s) => s.freeChairIds.length > 0),
    [slotsForSelectedDate]
  );

  // Per-chair next free slot for live 3-chair status strip (uses firstBookableDay if today's hours ended)
  const chairLiveNextSlot = useMemo(() => {
    const checkDate = firstBookableDay;
    const now = new Date();
    const minMin =
      checkDate === todayISO ? now.getHours() * 60 + now.getMinutes() + 15 : null;

    const map = new Map<ChairId, { nextTime: string | null; freeCount: number }>();
    for (const chair of chairs) {
      const chairSlots = computeChairAvailabilityForDate({
        dateISO: checkDate,
        durationMinutes: 30,
        chairs,
        bookings,
        externalBusy: externalBusyByDate[checkDate] || [],
        shopHours,
        preferredChairId: chair.id,
        minStartMinutes: minMin,
      }).filter((s) => s.freeChairIds.length > 0);
      map.set(chair.id, {
        nextTime: chairSlots[0]?.time || null,
        freeCount: chairSlots.length,
      });
    }
    return { checkDate, isToday: checkDate === todayISO, map };
  }, [chairs, bookings, externalBusyByDate, shopHours, todayISO, firstBookableDay]);

  const totalFreeSlotsToday = useMemo(() => {
    let total = 0;
    chairLiveNextSlot.map.forEach((v) => {
      total += v.freeCount;
    });
    return total;
  }, [chairLiveNextSlot]);

  const clientBookingsList = useMemo(() => {
    const q = lookupQuery.trim().toLowerCase();
    const active = bookings
      .filter((b) => b.status === 'confirmed' && b.source !== 'staff_block')
      .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`));
    if (!q) return active.slice(0, 6);
    return active.filter(
      (b) =>
        b.clientEmail.toLowerCase().includes(q) ||
        b.clientName.toLowerCase().includes(q) ||
        b.code.toLowerCase().includes(q)
    );
  }, [bookings, lookupQuery]);

  const handleBookingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!selectedTime) {
      setFormError('Seleziona un orario disponibile prima di confermare.');
      return;
    }
    if (!clientName.trim()) {
      setFormError('Inserisci nome e cognome.');
      return;
    }
    if (!clientEmail.trim() || !clientEmail.includes('@')) {
      setFormError('Inserisci un indirizzo email valido per ricevere il promemoria.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await onCreateBooking({
        serviceId: selectedService.id,
        preferredChairId: selectedChairId,
        date: activeDate,
        startTime: selectedTime,
        clientName: clientName.trim(),
        clientEmail: clientEmail.trim(),
        clientPhone: clientPhone.trim(),
        notes: notes.trim(),
        emailReminderOptIn,
      });

      if (result) {
        setConfirmedReceipt(result);
        setSelectedTime('');
        setNotes('');
      }
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Errore durante la prenotazione.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const scrollToBooking = () => {
    const el = document.getElementById('prenota-studio');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="space-y-12 pb-16">
      {/* Editorial 2-Column Hero */}
      <section className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
        <div className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-8 lg:col-span-6 lg:p-10">
          <div className="space-y-5">
            <p className="text-xs font-medium tracking-wide text-[#165B33]">
              Via Solferino 18, Milano · 3 Poltrone Attive
            </p>
            <h1 className="font-display text-4xl font-semibold tracking-tight text-zinc-900 sm:text-5xl [text-wrap:balance]">
              Tre poltrone, disponibilità reale senza attese.
            </h1>
            <p className="max-w-xl text-base leading-relaxed text-zinc-600">
              Scegli il trattamento e il tuo barbiere di fiducia o lascia che il
              sistema assegni la prima poltrona libera. Ogni appuntamento è
              sincronizzato in tempo reale con Google Calendar e protetto da
              promemoria automatici via email.
            </p>
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-3 pt-4 border-t border-zinc-100">
            <button
              type="button"
              onClick={scrollToBooking}
              className="inline-flex items-center gap-2 rounded-lg bg-[#165B33] px-5 py-3 text-sm font-medium text-white hover:bg-[#124A29] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Calendar className="h-4 w-4" />
              Prenota la Poltrona
            </button>
            <PWAInstallButton variant="inline" />
          </div>
        </div>

        <div className="relative min-h-[280px] overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-900 lg:col-span-6">
          {!heroImgFailed ? (
            <img
              src={HERO_IMAGE}
              alt="Interno del salone Brera Barba con tre poltrone classiche in pelle e specchi in legno"
              referrerPolicy="no-referrer"
              onError={() => setHeroImgFailed(true)}
              className="h-full w-full object-cover lg:h-full"
            />
          ) : (
            <div className="flex h-full min-h-[300px] flex-col items-center justify-center bg-zinc-900 p-8 text-center text-zinc-100">
              <Scissors className="h-10 w-10 text-[#165B33]" />
              <p className="mt-3 font-display text-xl">Brera Barba · Milano</p>
              <p className="mt-1 text-xs text-zinc-400">3 Poltrone Sartoriali</p>
            </div>
          )}
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent p-6">
            <p className="text-xs font-medium text-zinc-200">
              {googleConnected
                ? 'Sincronizzazione Google Calendar attiva in tempo reale'
                : 'Orario continuato Lun–Sab · 09:00 – 20:00'}
            </p>
          </div>
        </div>
      </section>

      {/* 4-Column Live 3-Chair Strip */}
      <section aria-labelledby="poltrone-live-heading">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2
            id="poltrone-live-heading"
            className="font-display text-2xl font-semibold text-zinc-900"
          >
            Le 3 Poltrone in tempo reale
          </h2>
          <p className="text-xs text-zinc-500">
            {chairLiveNextSlot.isToday ? 'Oggi' : 'Prossimo giorno aperto'} ·{' '}
            {formatItalianDate(chairLiveNextSlot.checkDate)}
            {isSyncingGoogle ? ' · Aggiornamento...' : ''}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {chairs.map((chair) => {
            const live = chairLiveNextSlot.map.get(chair.id);
            return (
              <div
                key={chair.id}
                className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-5"
              >
                <div className="flex items-center gap-3.5">
                  <img
                    src={chair.avatarUrl}
                    alt={`${chair.barberName}, barbiere ${chair.name}`}
                    referrerPolicy="no-referrer"
                    className="h-12 w-12 rounded-lg object-cover border border-zinc-200 shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#165B33]">{chair.name}</p>
                    <h3 className="truncate text-sm font-semibold text-zinc-900">
                      {chair.barberName}
                    </h3>
                    <p className="truncate text-xs text-zinc-500">{chair.specialty}</p>
                  </div>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-zinc-100 pt-3 text-xs">
                  <span className="text-zinc-500">Prossimo slot</span>
                  <span className="font-mono font-medium text-zinc-900 tabular-nums">
                    {live?.nextTime ? `${live.nextTime} · ${live.freeCount} liberi` : 'Completo oggi'}
                  </span>
                </div>
              </div>
            );
          })}

          <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-[#141517] p-5 text-white">
            <div>
              <p className="text-xs font-medium text-zinc-400">Capacità simultanea</p>
              <p className="mt-1 font-display text-2xl font-semibold tabular-nums">
                {totalFreeSlotsToday} slot liberi
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                Su 3 poltrone · Promemoria email automatici 24h e 2h prima
              </p>
            </div>
            <button
              type="button"
              onClick={scrollToBooking}
              className="mt-4 w-full rounded-lg bg-[#165B33] py-2 text-xs font-medium text-white hover:bg-[#1a6e3e] transition-colors cursor-pointer"
            >
              Blocca il tuo orario
            </button>
          </div>
        </div>
      </section>

      {/* Main Booking Studio */}
      <section
        id="prenota-studio"
        aria-labelledby="booking-studio-heading"
        className="scroll-mt-20"
      >
        <div className="mb-6">
          <h2
            id="booking-studio-heading"
            className="font-display text-2xl font-semibold text-zinc-900"
          >
            Prenota il tuo appuntamento
          </h2>
          <p className="mt-1 text-sm text-zinc-600">
            Seleziona servizio, poltrona e fascia oraria libera in tempo reale.
          </p>
        </div>

        {confirmedReceipt ? (
          <div className="rounded-2xl border border-zinc-200 bg-white p-8">
            <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#165B33]">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <div>
                  <p className="text-xs font-medium text-[#165B33]">
                    Appuntamento registrato · Codice {confirmedReceipt.booking.code}
                  </p>
                  <h3 className="mt-1 font-display text-2xl font-semibold text-zinc-900">
                    Ti aspettiamo, {confirmedReceipt.booking.clientName}
                  </h3>
                  <p className="mt-1 text-sm text-zinc-600">
                    {confirmedReceipt.booking.serviceName} con{' '}
                    <strong>{confirmedReceipt.chair.barberName}</strong> (
                    {confirmedReceipt.chair.name}) ·{' '}
                    {formatItalianDate(confirmedReceipt.booking.date)} alle{' '}
                    <span className="font-mono font-semibold tabular-nums">
                      {confirmedReceipt.booking.startTime}
                    </span>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setConfirmedReceipt(null)}
                className="rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-sm font-medium text-zinc-900 hover:bg-zinc-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Nuova Prenotazione
              </button>
            </div>

            <div className="mt-6 grid grid-cols-1 gap-4 border-t border-zinc-100 pt-6 sm:grid-cols-3 text-sm">
              <div>
                <p className="text-xs text-zinc-500">Promemoria Email</p>
                <p className="mt-1 font-medium text-zinc-900">
                  {confirmedReceipt.emailDispatched
                    ? `Email inviata a ${confirmedReceipt.booking.clientEmail}`
                    : confirmedReceipt.booking.emailReminderOptIn
                      ? `Pianificati per ${confirmedReceipt.booking.clientEmail} (24h & 2h prima)`
                      : 'Promemoria email disattivati'}
                </p>
              </div>
              <div>
                <p className="text-xs text-zinc-500">Sincronizzazione Google Calendar</p>
                <p className="mt-1 font-medium text-zinc-900">
                  {confirmedReceipt.booking.googleEventId
                    ? 'Evento creato sul calendario della poltrona'
                    : 'Disponibilità salone aggiornata in tempo reale'}
                </p>
              </div>
              <div>
                <p className="text-xs text-zinc-500">Importo in salone</p>
                <p className="mt-1 font-mono font-semibold text-zinc-900 tabular-nums">
                  €{confirmedReceipt.booking.priceEur} · {confirmedReceipt.booking.durationMinutes} min
                </p>
              </div>
            </div>

            {confirmedReceipt.booking.googleHtmlLink && (
              <div className="mt-4">
                <a
                  href={confirmedReceipt.booking.googleHtmlLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-[#165B33] hover:underline"
                >
                  Apri evento in Google Calendar
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            {/* Left 7 Columns: Service, Chair, Date, Time */}
            <div className="min-w-0 space-y-8 lg:col-span-7">
              {/* Step 1: Servizio */}
              <div className="rounded-xl border border-zinc-200 bg-white p-6">
                <h3 className="text-base font-semibold text-zinc-900">
                  1. Scegli il trattamento
                </h3>
                <div className="mt-4 divide-y divide-zinc-100">
                  {services.map((service) => {
                    const active = service.id === selectedServiceId;
                    return (
                      <button
                        key={service.id}
                        type="button"
                        onClick={() => {
                          setSelectedServiceId(service.id);
                          setSelectedTime('');
                        }}
                        className={`flex w-full items-start justify-between gap-4 py-3.5 px-3 text-left rounded-lg transition-colors cursor-pointer ${
                          active ? 'bg-emerald-50/70' : 'hover:bg-zinc-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-sm font-semibold ${
                                active ? 'text-[#165B33]' : 'text-zinc-900'
                              }`}
                            >
                              {service.name}
                            </span>
                            <span className="text-xs text-zinc-500 font-mono tabular-nums">
                              · {service.durationMinutes} min
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-zinc-600">
                            {service.description}
                          </p>
                        </div>
                        <span className="font-mono text-sm font-semibold text-zinc-900 tabular-nums shrink-0">
                          €{service.priceEur}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 2: Poltrona */}
              <div className="rounded-xl border border-zinc-200 bg-white p-6">
                <h3 className="text-base font-semibold text-zinc-900">
                  2. Preferenza poltrona
                </h3>
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                    type="button"
                    onClick={() => {
                      setSelectedChairId('any');
                      setSelectedTime('');
                    }}
                    className={`flex items-center gap-3 rounded-lg border p-3.5 text-left transition-colors cursor-pointer ${
                      selectedChairId === 'any'
                        ? 'border-[#165B33] bg-emerald-50/60'
                        : 'border-zinc-200 hover:border-zinc-300'
                    }`}
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#141517] text-white">
                      <UserCheck className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-zinc-900">
                        Prima poltrona libera
                      </p>
                      <p className="truncate text-xs text-zinc-500">
                        Assegnazione automatica sulle 3 poltrone
                      </p>
                    </div>
                  </button>

                  {chairs.map((chair) => {
                    const active = selectedChairId === chair.id;
                    return (
                      <button
                        key={chair.id}
                        type="button"
                        onClick={() => {
                          setSelectedChairId(chair.id);
                          setSelectedTime('');
                        }}
                        className={`flex items-center gap-3 rounded-lg border p-3.5 text-left transition-colors cursor-pointer ${
                          active
                            ? 'border-[#165B33] bg-emerald-50/60'
                            : 'border-zinc-200 hover:border-zinc-300'
                        }`}
                      >
                        <img
                          src={chair.avatarUrl}
                          alt={chair.barberName}
                          referrerPolicy="no-referrer"
                          className="h-10 w-10 rounded-lg object-cover shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-zinc-900 truncate">
                            {chair.barberName}
                          </p>
                          <p className="text-xs text-zinc-500 truncate">
                            {chair.name} · {chair.specialty}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 3: Giorno & Orario */}
              <div className="min-w-0 rounded-xl border border-zinc-200 bg-white p-6">
                <div className="flex items-center justify-between gap-4">
                  <h3 className="text-base font-semibold text-zinc-900">
                    3. Data e orario disponibile
                  </h3>
                  <span className="text-xs text-zinc-500 font-mono tabular-nums">
                    {availableSlots.length} fasce libere
                  </span>
                </div>

                {/* Horizontal Date Scroller */}
                <div
                  role="tablist"
                  aria-label="Seleziona giorno"
                  className="mt-4 flex max-w-full gap-2 overflow-x-auto pb-2"
                >
                  {daysList.map((iso) => {
                    const [y, m, d] = iso.split('-').map(Number);
                    const dt = new Date(y, m - 1, d);
                    const closed = isShopClosedOnDate(iso, shopHours);
                    const active = activeDate === iso;
                    const weekdayShort = dt.toLocaleDateString('it-IT', {
                      weekday: 'short',
                    });
                    const dayNum = dt.getDate();
                    const monthShort = dt.toLocaleDateString('it-IT', {
                      month: 'short',
                    });

                    return (
                      <button
                        key={iso}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        disabled={closed}
                        onClick={() => {
                          setHasUserPickedDate(true);
                          setSelectedDate(iso);
                          setSelectedTime('');
                        }}
                        className={`flex min-w-[68px] flex-col items-center rounded-lg border px-3 py-2.5 text-center transition-colors shrink-0 cursor-pointer ${
                          closed
                            ? 'border-zinc-100 bg-zinc-50 text-zinc-400 cursor-not-allowed'
                            : active
                              ? 'border-[#165B33] bg-[#165B33] text-white'
                              : 'border-zinc-200 bg-white text-zinc-800 hover:border-zinc-300'
                        }`}
                      >
                        <span className="text-[11px] capitalize">{weekdayShort}</span>
                        <span className="mt-0.5 font-mono text-base font-semibold tabular-nums">
                          {dayNum}
                        </span>
                        <span className="text-[10px] opacity-80 capitalize">
                          {closed ? 'Chiuso' : monthShort}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Time Slots Grid */}
                {isShopClosedOnDate(activeDate, shopHours) ? (
                  <p className="mt-6 rounded-lg bg-zinc-50 p-4 text-center text-sm text-zinc-600">
                    Il salone è chiuso la domenica. Seleziona un altro giorno.
                  </p>
                ) : availableSlots.length === 0 ? (
                  <p className="mt-6 rounded-lg bg-zinc-50 p-4 text-center text-sm text-zinc-600">
                    Nessun orario disponibile per i filtri selezionati in questa data.
                  </p>
                ) : (
                  <div className="mt-5 grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
                    {slotsForSelectedDate.map((slot) => {
                      const freeCount = slot.freeChairIds.length;
                      const isDisabled = freeCount === 0;
                      const isSelected = selectedTime === slot.time;
                      return (
                        <button
                          key={slot.time}
                          type="button"
                          disabled={isDisabled}
                          onClick={() => setSelectedTime(slot.time)}
                          className={`flex flex-col items-center justify-center rounded-lg border py-2.5 px-2 transition-colors cursor-pointer ${
                            isDisabled
                              ? 'border-zinc-100 bg-zinc-50 text-zinc-300 cursor-not-allowed'
                              : isSelected
                                ? 'border-[#165B33] bg-[#165B33] text-white'
                                : 'border-zinc-200 bg-white text-zinc-900 hover:border-zinc-400'
                          }`}
                        >
                          <span className="font-mono text-sm font-semibold tabular-nums">
                            {slot.time}
                          </span>
                          <span
                            className={`mt-0.5 text-[10px] ${
                              isDisabled
                                ? 'text-zinc-300'
                                : isSelected
                                  ? 'text-emerald-100'
                                  : 'text-zinc-500'
                            }`}
                          >
                            {isDisabled
                              ? 'Occupato'
                              : selectedChairId === 'any'
                                ? `${freeCount} ${freeCount === 1 ? 'poltrona' : 'poltrone'}`
                                : 'Libero'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Right 5 Columns: Summary & Customer Details */}
            <div className="lg:col-span-5">
              <form
                onSubmit={handleBookingSubmit}
                className="sticky top-24 rounded-xl border border-zinc-200 bg-white p-6 space-y-5"
              >
                <div className="border-b border-zinc-100 pb-4">
                  <h3 className="text-base font-semibold text-zinc-900">
                    4. Dati cliente e promemoria
                  </h3>
                  <div className="mt-3 space-y-1.5 text-sm text-zinc-700">
                    <div className="flex justify-between gap-2">
                      <span className="text-zinc-500">Servizio</span>
                      <span className="font-medium text-right">
                        {selectedService.name} (€{selectedService.priceEur})
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-zinc-500">Poltrona</span>
                      <span className="font-medium text-right">
                        {selectedChairId === 'any'
                          ? 'Prima poltrona libera'
                          : chairs.find((c) => c.id === selectedChairId)?.barberName}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-zinc-500">Data e ora</span>
                      <span className="font-mono font-medium text-right tabular-nums">
                        {formatItalianDate(activeDate)}
                        {selectedTime
                          ? ` · ${selectedTime}–${minutesToTime(
                              timeToMinutes(selectedTime) +
                                selectedService.durationMinutes
                            )}`
                          : ' · Seleziona orario'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="space-y-4">
                  <div>
                    <label
                      htmlFor="client-name"
                      className="block text-xs font-medium text-zinc-700"
                    >
                      Nome e cognome *
                    </label>
                    <input
                      id="client-name"
                      type="text"
                      required
                      placeholder="Es. Marco Verdi"
                      value={clientName}
                      onChange={(e) => setClientName(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-zinc-300 px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-[#165B33] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="client-email"
                      className="block text-xs font-medium text-zinc-700"
                    >
                      Email per conferma e promemoria automatici *
                    </label>
                    <input
                      id="client-email"
                      type="email"
                      required
                      placeholder="nome@email.it"
                      value={clientEmail}
                      onChange={(e) => setClientEmail(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-zinc-300 px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-[#165B33] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="client-phone"
                      className="block text-xs font-medium text-zinc-700"
                    >
                      Telefono (opzionale)
                    </label>
                    <input
                      id="client-phone"
                      type="tel"
                      placeholder="+39 340 0000000"
                      value={clientPhone}
                      onChange={(e) => setClientPhone(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-zinc-300 px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-[#165B33] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="client-notes"
                      className="block text-xs font-medium text-zinc-700"
                    >
                      Note per il barbiere (opzionale)
                    </label>
                    <input
                      id="client-notes"
                      type="text"
                      placeholder="Preferenze taglio o barba"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-zinc-300 px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-[#165B33] focus:outline-none"
                    />
                  </div>

                  <label className="flex items-start gap-2.5 rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={emailReminderOptIn}
                      onChange={(e) => setEmailReminderOptIn(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[#165B33]"
                    />
                    <span>
                      Invia automaticamente conferma e promemoria via email (24 ore e 2
                      ore prima dell'appuntamento).
                    </span>
                  </label>
                </div>

                {formError && (
                  <p role="alert" className="rounded-lg bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
                    {formError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full rounded-lg bg-[#165B33] py-3 text-sm font-medium text-white hover:bg-[#124A29] transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {isSubmitting ? 'Sincronizzazione in corso...' : 'Conferma Prenotazione'}
                </button>
              </form>
            </div>
          </div>
        )}
      </section>

      {/* Client Appointments Lookup */}
      <section id="mie-prenotazioni" aria-labelledby="lookup-heading" className="scroll-mt-20">
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 sm:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2
                id="lookup-heading"
                className="font-display text-2xl font-semibold text-zinc-900"
              >
                Le tue prenotazioni attive
              </h2>
              <p className="mt-1 text-sm text-zinc-600">
                Cerca per codice, nominativo o email per consultare o annullare un
                appuntamento.
              </p>
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                type="search"
                aria-label="Cerca prenotazione per email, nome o codice"
                placeholder="Cerca email, nome o codice..."
                value={lookupQuery}
                onChange={(e) => setLookupQuery(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 py-2 pl-9 pr-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-[#165B33] focus:outline-none"
              />
            </div>
          </div>

          {clientBookingsList.length === 0 ? (
            <p className="mt-6 rounded-lg bg-zinc-50 p-6 text-center text-sm text-zinc-500">
              Nessun appuntamento attivo trovato per i criteri di ricerca.
            </p>
          ) : (
            <div className="mt-6 divide-y divide-zinc-100">
              {clientBookingsList.map((bk) => {
                const chair = chairs.find((c) => c.id === bk.chairId);
                return (
                  <div
                    key={bk.id}
                    className="flex flex-col justify-between gap-4 py-4 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                        <span className="font-mono font-semibold text-zinc-900 tabular-nums">
                          {bk.code}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{chair?.name} ({chair?.barberName})</span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <Mail className="h-3 w-3" />
                          {bk.emailReminderOptIn ? 'Promemoria attivi' : 'Senza promemoria'}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-zinc-900">
                        {bk.clientName} — {bk.serviceName}
                      </p>
                      <p className="inline-flex items-center gap-1.5 font-mono text-xs text-zinc-600 tabular-nums">
                        <Clock className="h-3.5 w-3.5 text-zinc-400" />
                        {formatItalianDate(bk.date)} · {bk.startTime}–{bk.endTime}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => onCancelBooking(bk)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Annulla appuntamento
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
