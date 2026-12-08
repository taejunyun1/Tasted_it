export interface RecordedOperatingHours {
  weekday: number;
  opensAt: string | null;
  closesAt: string | null;
  isClosed: boolean;
  lastVerifiedAt: string;
}

export interface PublicOperatingDay {
  weekday: number;
  summary: string;
  verifiedOn: string | null;
}

/** A recorded information date is not proof that a business is open now. */
export function informationDate(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) return null;
  const day = new Date(value.slice(0, 10));
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== value.slice(0, 10)) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  if (value.length === 10) return value;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function publicOperatingDays(rows: RecordedOperatingHours[]): PublicOperatingDay[] {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  return Array.from({ length: 7 }, (_, weekday) => {
    const day = rows.filter((row) => row.weekday === weekday);
    if (!day.length) return null;
    const dates = day.map((row) => informationDate(row.lastVerifiedAt));
    const closed = day.every((row) => row.isClosed);
    const invalid = dates.some((date) => !date)
      || (day.some((row) => row.isClosed) && !closed)
      || day.some((row) => row.isClosed
        ? row.opensAt !== null || row.closesAt !== null
        : !time.test(row.opensAt ?? "") || !time.test(row.closesAt ?? ""));
    if (invalid) return { weekday, summary: "정보 미확인", verifiedOn: null };
    return {
      weekday,
      summary: closed ? "휴무" : [...new Set(day.map((row) => `${row.opensAt}–${row.closesAt! <= row.opensAt! ? "다음 날 " : ""}${row.closesAt}`))].sort().join(", "),
      verifiedOn: (dates as string[]).sort()[0],
    };
  }).filter((day): day is PublicOperatingDay => day !== null);
}

export interface RecordedHoursObservation {
  weekday: number;
  opensAt: string | null;
  closesAt: string | null;
  isClosed: boolean;
  note: string | null;
  sourcePublisher: string;
  sourceUrl: string;
  sourcePublishedAt: string | null;
  observedAt: string;
}

export interface PublicObservedHours {
  days: PublicOperatingDay[];
  sourcePublisher: string;
  sourceUrl: string;
  publishedOn: string | null;
}

/** Blog/visit-review hours are source claims, not verification: shape them like admin hours but keep provenance attached. */
export function publicObservedHours(rows: RecordedHoursObservation[]): PublicObservedHours | null {
  if (!rows.length) return null;
  const time = /^([01]\d|2[0-4]):[0-5]\d$/;
  const days = Array.from({ length: 7 }, (_, weekday): PublicOperatingDay | null => {
    const day = rows.filter((row) => row.weekday === weekday);
    if (!day.length) return null;
    const closed = day.every((row) => row.isClosed);
    const invalid = (day.some((row) => row.isClosed) && !closed)
      || day.some((row) => row.isClosed
        ? row.opensAt !== null || row.closesAt !== null
        : !time.test(row.opensAt ?? "") || !time.test(row.closesAt ?? ""));
    if (invalid) return { weekday, summary: "정보 미확인", verifiedOn: null };
    if (closed) return { weekday, summary: "휴무", verifiedOn: null };
    const first = day[0];
    return { weekday, summary: `${first.opensAt}~${first.closesAt}${first.note ? ` (${first.note})` : ""}`, verifiedOn: null };
  }).filter((day): day is PublicOperatingDay => day !== null);
  if (!days.length) return null;
  const first = rows[0];
  return {
    days,
    sourcePublisher: first.sourcePublisher,
    sourceUrl: first.sourceUrl,
    publishedOn: informationDate(first.sourcePublishedAt ?? undefined),
  };
}


export interface RecordedPhoneObservation {
  phone: string;
  sourcePublisher: string;
  sourceUrl: string;
  sourcePublishedAt: string | null;
}

export interface PublicObservedPhone {
  phone: string;
  sourcePublisher: string;
  sourceUrl: string;
  publishedOn: string | null;
}

const OBSERVED_PHONE_PATTERN = /^(02|0\d{2,3})-\d{3,4}-\d{4}$/;

/** Blog/visit-review phone mentions are source claims: shape them with provenance, dropping malformed numbers instead of guessing. */
export function publicObservedPhone(rows: RecordedPhoneObservation[]): PublicObservedPhone | null {
  if (!rows.length) return null;
  const first = rows[0];
  const phone = first.phone.trim();
  if (!OBSERVED_PHONE_PATTERN.test(phone)) return null;
  return {
    phone,
    sourcePublisher: first.sourcePublisher,
    sourceUrl: first.sourceUrl,
    publishedOn: informationDate(first.sourcePublishedAt ?? undefined),
  };
}

export interface RecordedParkingObservation {
  availability: string;
  sourcePublisher: string;
  sourceUrl: string;
  sourcePublishedAt: string | null;
}

export interface PublicObservedParking {
  labels: string[];
  sourcePublisher: string;
  sourceUrl: string;
  publishedOn: string | null;
}

const PARKING_AVAILABILITY_LABELS: Record<string, string> = {
  AVAILABLE: "주차 가능",
  UNAVAILABLE: "전용 주차 공간 없음",
  DIFFICULT: "주차 협소",
  PUBLIC_NEARBY: "인근 공영주차장",
};

/** Blog/visit-review parking mentions are source claims: shape them with provenance, dropping malformed rows instead of guessing. */
export function publicObservedParking(rows: RecordedParkingObservation[]): PublicObservedParking | null {
  if (!rows.length) return null;
  const first = rows[0];
  const tokens = first.availability.split(",").map((token) => token.trim()).filter((token) => token in PARKING_AVAILABILITY_LABELS);
  if (!tokens.length) return null;
  return {
    labels: [...new Set(tokens)].map((token) => PARKING_AVAILABILITY_LABELS[token]),
    sourcePublisher: first.sourcePublisher,
    sourceUrl: first.sourceUrl,
    publishedOn: informationDate(first.sourcePublishedAt ?? undefined),
  };
}
