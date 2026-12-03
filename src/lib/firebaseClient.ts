import { getApps, initializeApp } from 'firebase/app';
import { getAuth, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  BLUEPRINT_LIMITS,
  clampBookingPayload,
  isValidDocumentId,
  sanitizeString,
} from './firebaseValidation';
import type {
  Booking,
  Chair,
  ReminderLog,
  ReminderSettings,
} from './types';

export const firebaseApp =
  getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);

export const db = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(firebaseApp);

export const ADMIN_EMAIL = 'mtkadil@gmail.com';

export function isAdminUser(user: User | null): boolean {
  return Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === ADMIN_EMAIL
  );
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

testConnection();

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: unknown }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string' && val) return val;
  return new Date().toISOString();
}

export function subscribeFirestoreForAuthenticatedUser(params: {
  user: User;
  onChairs?: (chairs: Chair[]) => void;
  onBookings?: (bookings: Booking[]) => void;
  onReminderSettings?: (settings: ReminderSettings) => void;
  onReminderLogs?: (logs: ReminderLog[]) => void;
  onError?: (err: Error) => void;
}): Unsubscribe {
  const {
    user,
    onChairs,
    onBookings,
    onReminderSettings,
    onReminderLogs,
    onError,
  } = params;
  const admin = isAdminUser(user);
  const unsubscribers: Unsubscribe[] = [];

  const handleListenerError = (
    err: unknown,
    op: OperationType,
    path: string
  ) => {
    try {
      handleFirestoreError(err, op, path);
    } catch (wrapped) {
      if (wrapped instanceof Error) {
        onError?.(wrapped);
      }
    }
  };

  // Chairs listener (active chairs for customers, all chairs for admin)
  const chairsQuery = admin
    ? collection(db, 'chairs')
    : query(collection(db, 'chairs'), where('active', '==', true));

  unsubscribers.push(
    onSnapshot(
      chairsQuery,
      (snap) => {
        if (snap.empty) return;
        const list: Chair[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: data.id,
              number: data.number,
              name: data.name,
              barberName: data.barberName,
              specialty: data.specialty,
              avatarUrl: data.avatarUrl,
              googleCalendarId: data.googleCalendarId ?? null,
              googleCalendarName: data.googleCalendarName ?? null,
              active: Boolean(data.active),
            } as Chair;
          })
          .sort((a, b) => a.number - b.number);
        onChairs?.(list);
      },
      (err) => handleListenerError(err, OperationType.LIST, 'chairs')
    )
  );

  // Bookings listener (strict PII isolation: all for admin, ownerId == uid for customers)
  const bookingsQuery = admin
    ? collection(db, 'bookings')
    : query(collection(db, 'bookings'), where('ownerId', '==', user.uid));

  unsubscribers.push(
    onSnapshot(
      bookingsQuery,
      (snap) => {
        const list: Booking[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: data.id,
            code: data.code,
            chairId: data.chairId,
            serviceId: data.serviceId,
            serviceName: data.serviceName,
            durationMinutes: data.durationMinutes,
            priceEur: data.priceEur,
            date: data.date,
            startTime: data.startTime,
            endTime: data.endTime,
            clientName: data.clientName,
            clientEmail: data.clientEmail,
            clientPhone: data.clientPhone,
            notes: data.notes,
            status: data.status,
            source: data.source,
            googleEventId: data.googleEventId ?? null,
            googleCalendarId: data.googleCalendarId ?? null,
            googleHtmlLink: data.googleHtmlLink ?? null,
            emailReminderOptIn: Boolean(data.emailReminderOptIn),
            createdAt: toIsoString(data.createdAt),
            updatedAt: toIsoString(data.updatedAt),
          } as Booking;
        });
        onBookings?.(list);
      },
      (err) => handleListenerError(err, OperationType.LIST, 'bookings')
    )
  );

  if (admin) {
    const settingsPath = 'settings/reminders';
    unsubscribers.push(
      onSnapshot(
        doc(db, 'settings', 'reminders'),
        (snap) => {
          if (!snap.exists()) return;
          const data = snap.data();
          onReminderSettings?.({
            autoConfirmEmail: Boolean(data.autoConfirmEmail),
            reminder24h: Boolean(data.reminder24h),
            reminder2h: Boolean(data.reminder2h),
            autoDispatchEnabled: Boolean(data.autoDispatchEnabled),
          });
        },
        (err) => handleListenerError(err, OperationType.GET, settingsPath)
      )
    );

    unsubscribers.push(
      onSnapshot(
        collection(db, 'reminderLogs'),
        (snap) => {
          const list: ReminderLog[] = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: data.id,
                bookingId: data.bookingId,
                bookingCode: data.bookingCode,
                recipientEmail: data.recipientEmail,
                clientName: data.clientName,
                type: data.type,
                status: data.status,
                gmailMessageId: data.gmailMessageId ?? null,
                errorMessage: data.errorMessage ?? null,
                sentAt: toIsoString(data.sentAt),
              } as ReminderLog;
            })
            .sort((a, b) => b.sentAt.localeCompare(a.sentAt))
            .slice(0, 100);
          onReminderLogs?.(list);
        },
        (err) => handleListenerError(err, OperationType.LIST, 'reminderLogs')
      )
    );
  }

  return () => {
    for (const unsub of unsubscribers) {
      unsub();
    }
  };
}

export async function seedInitialFirestoreStateIfEmpty(params: {
  user: User;
  chairs: Chair[];
  reminderSettings: ReminderSettings;
}): Promise<void> {
  if (!isAdminUser(params.user)) return;

  for (const chair of params.chairs) {
    if (!isValidDocumentId(chair.id)) continue;
    const chairPath = `chairs/${chair.id}`;
    const ref = doc(db, 'chairs', chair.id);
    try {
      const existingSnap = await getDoc(ref);
      if (!existingSnap.exists()) {
        await setDoc(ref, {
          id: chair.id,
          number: chair.number,
          name: sanitizeString(chair.name, BLUEPRINT_LIMITS.CHAIR_NAME_MAX_LEN),
          barberName: sanitizeString(
            chair.barberName,
            BLUEPRINT_LIMITS.BARBER_NAME_MAX_LEN
          ),
          specialty: sanitizeString(
            chair.specialty,
            BLUEPRINT_LIMITS.SPECIALTY_MAX_LEN
          ),
          avatarUrl: sanitizeString(
            chair.avatarUrl,
            BLUEPRINT_LIMITS.AVATAR_URL_MAX_LEN
          ),
          googleCalendarId: chair.googleCalendarId
            ? sanitizeString(
                chair.googleCalendarId,
                BLUEPRINT_LIMITS.CALENDAR_ID_MAX_LEN
              )
            : null,
          googleCalendarName: chair.googleCalendarName
            ? sanitizeString(
                chair.googleCalendarName,
                BLUEPRINT_LIMITS.CALENDAR_NAME_MAX_LEN
              )
            : null,
          active: Boolean(chair.active),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, chairPath);
    }
  }

  const settingsPath = 'settings/reminders';
  const settingsRef = doc(db, 'settings', 'reminders');
  try {
    const snap = await getDoc(settingsRef);
    if (!snap.exists()) {
      await setDoc(settingsRef, {
        autoConfirmEmail: Boolean(params.reminderSettings.autoConfirmEmail),
        reminder24h: Boolean(params.reminderSettings.reminder24h),
        reminder2h: Boolean(params.reminderSettings.reminder2h),
        autoDispatchEnabled: Boolean(
          params.reminderSettings.autoDispatchEnabled
        ),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, settingsPath);
  }
}

export async function saveBookingToFirestore(
  booking: Booking,
  ownerId: string
): Promise<void> {
  if (!isValidDocumentId(booking.id) || !isValidDocumentId(ownerId)) {
    throw new Error('Identificativo prenotazione o utente non valido.');
  }
  const path = `bookings/${booking.id}`;
  const payload = clampBookingPayload({
    id: booking.id,
    code: sanitizeString(booking.code, BLUEPRINT_LIMITS.BOOKING_CODE_MAX_LEN),
    ownerId,
    chairId: booking.chairId,
    serviceId: sanitizeString(
      booking.serviceId,
      BLUEPRINT_LIMITS.SERVICE_ID_MAX_LEN
    ),
    serviceName: booking.serviceName,
    durationMinutes: Math.max(
      BLUEPRINT_LIMITS.DURATION_MIN,
      Math.min(BLUEPRINT_LIMITS.DURATION_MAX, Math.round(booking.durationMinutes))
    ),
    priceEur: Math.max(
      BLUEPRINT_LIMITS.PRICE_MIN,
      Math.min(BLUEPRINT_LIMITS.PRICE_MAX, Number(booking.priceEur))
    ),
    date: booking.date,
    startTime: booking.startTime,
    endTime: booking.endTime,
    clientName: booking.clientName || 'Cliente',
    clientEmail: booking.clientEmail || '',
    clientPhone: booking.clientPhone || '',
    notes: booking.notes || '',
    status: booking.status,
    source: booking.source,
    googleEventId: booking.googleEventId
      ? sanitizeString(
          booking.googleEventId,
          BLUEPRINT_LIMITS.GOOGLE_EVENT_ID_MAX_LEN
        )
      : null,
    googleCalendarId: booking.googleCalendarId
      ? sanitizeString(
          booking.googleCalendarId,
          BLUEPRINT_LIMITS.CALENDAR_ID_MAX_LEN
        )
      : null,
    googleHtmlLink: booking.googleHtmlLink
      ? sanitizeString(
          booking.googleHtmlLink,
          BLUEPRINT_LIMITS.GOOGLE_HTML_LINK_MAX_LEN
        )
      : null,
    emailReminderOptIn: Boolean(booking.emailReminderOptIn),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await setDoc(doc(db, 'bookings', booking.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateBookingInFirestore(
  bookingId: string,
  patch: Partial<
    Pick<
      Booking,
      | 'status'
      | 'notes'
      | 'googleEventId'
      | 'googleCalendarId'
      | 'googleHtmlLink'
    >
  >
): Promise<void> {
  if (!isValidDocumentId(bookingId)) return;
  const path = `bookings/${bookingId}`;
  const ref = doc(db, 'bookings', bookingId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return;

    const cleanPatch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (patch.status !== undefined) cleanPatch.status = patch.status;
    if (patch.notes !== undefined) {
      cleanPatch.notes = sanitizeString(patch.notes, BLUEPRINT_LIMITS.NOTES_MAX_LEN);
    }
    if (patch.googleEventId !== undefined) {
      cleanPatch.googleEventId = patch.googleEventId
        ? sanitizeString(
            patch.googleEventId,
            BLUEPRINT_LIMITS.GOOGLE_EVENT_ID_MAX_LEN
          )
        : null;
    }
    if (patch.googleCalendarId !== undefined) {
      cleanPatch.googleCalendarId = patch.googleCalendarId
        ? sanitizeString(
            patch.googleCalendarId,
            BLUEPRINT_LIMITS.CALENDAR_ID_MAX_LEN
          )
        : null;
    }
    if (patch.googleHtmlLink !== undefined) {
      cleanPatch.googleHtmlLink = patch.googleHtmlLink
        ? sanitizeString(
            patch.googleHtmlLink,
            BLUEPRINT_LIMITS.GOOGLE_HTML_LINK_MAX_LEN
          )
        : null;
    }

    await updateDoc(ref, cleanPatch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBookingFromFirestore(
  bookingId: string
): Promise<void> {
  if (!isValidDocumentId(bookingId)) return;
  const path = `bookings/${bookingId}`;
  try {
    await deleteDoc(doc(db, 'bookings', bookingId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveChairToFirestore(chair: Chair): Promise<void> {
  if (!isValidDocumentId(chair.id)) return;
  const path = `chairs/${chair.id}`;
  const ref = doc(db, 'chairs', chair.id);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        barberName: sanitizeString(
          chair.barberName,
          BLUEPRINT_LIMITS.BARBER_NAME_MAX_LEN
        ),
        specialty: sanitizeString(
          chair.specialty,
          BLUEPRINT_LIMITS.SPECIALTY_MAX_LEN
        ),
        googleCalendarId: chair.googleCalendarId
          ? sanitizeString(
              chair.googleCalendarId,
              BLUEPRINT_LIMITS.CALENDAR_ID_MAX_LEN
            )
          : null,
        googleCalendarName: chair.googleCalendarName
          ? sanitizeString(
              chair.googleCalendarName,
              BLUEPRINT_LIMITS.CALENDAR_NAME_MAX_LEN
            )
          : null,
        active: Boolean(chair.active),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: chair.id,
        number: chair.number,
        name: sanitizeString(chair.name, BLUEPRINT_LIMITS.CHAIR_NAME_MAX_LEN),
        barberName: sanitizeString(
          chair.barberName,
          BLUEPRINT_LIMITS.BARBER_NAME_MAX_LEN
        ),
        specialty: sanitizeString(
          chair.specialty,
          BLUEPRINT_LIMITS.SPECIALTY_MAX_LEN
        ),
        avatarUrl: sanitizeString(
          chair.avatarUrl,
          BLUEPRINT_LIMITS.AVATAR_URL_MAX_LEN
        ),
        googleCalendarId: chair.googleCalendarId
          ? sanitizeString(
              chair.googleCalendarId,
              BLUEPRINT_LIMITS.CALENDAR_ID_MAX_LEN
            )
          : null,
        googleCalendarName: chair.googleCalendarName
          ? sanitizeString(
              chair.googleCalendarName,
              BLUEPRINT_LIMITS.CALENDAR_NAME_MAX_LEN
            )
          : null,
        active: Boolean(chair.active),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveReminderSettingsToFirestore(
  settings: ReminderSettings
): Promise<void> {
  const path = 'settings/reminders';
  const ref = doc(db, 'settings', 'reminders');
  try {
    const snap = await getDoc(ref);
    const payload = {
      autoConfirmEmail: Boolean(settings.autoConfirmEmail),
      reminder24h: Boolean(settings.reminder24h),
      reminder2h: Boolean(settings.reminder2h),
      autoDispatchEnabled: Boolean(settings.autoDispatchEnabled),
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveReminderLogToFirestore(
  entry: ReminderLog,
  createdByUid: string
): Promise<void> {
  if (!isValidDocumentId(entry.id) || !isValidDocumentId(createdByUid)) return;
  const path = `reminderLogs/${entry.id}`;
  try {
    await setDoc(doc(db, 'reminderLogs', entry.id), {
      id: entry.id,
      bookingId: sanitizeString(entry.bookingId, BLUEPRINT_LIMITS.ID_MAX_LEN),
      bookingCode: sanitizeString(
        entry.bookingCode,
        BLUEPRINT_LIMITS.BOOKING_CODE_MAX_LEN
      ),
      recipientEmail: sanitizeString(
        entry.recipientEmail,
        BLUEPRINT_LIMITS.CLIENT_EMAIL_MAX_LEN
      ),
      clientName: sanitizeString(
        entry.clientName,
        BLUEPRINT_LIMITS.CLIENT_NAME_MAX_LEN
      ),
      type: entry.type,
      status: entry.status,
      gmailMessageId: entry.gmailMessageId
        ? sanitizeString(
            entry.gmailMessageId,
            BLUEPRINT_LIMITS.GOOGLE_EVENT_ID_MAX_LEN
          )
        : null,
      errorMessage: entry.errorMessage
        ? sanitizeString(
            entry.errorMessage,
            BLUEPRINT_LIMITS.ERROR_MESSAGE_MAX_LEN
          )
        : null,
      createdByUid,
      sentAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
