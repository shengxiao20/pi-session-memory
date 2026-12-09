export interface RecallQuery {
  entities?: string[];
  question: string;
  from_date?: string;
  to_date?: string;
}

export interface RecallDateWindow {
  fromDate?: string;
  toDate?: string;
  fromTs?: number;
  toTs?: number;
}

export interface ResolvedRecallQuery extends RecallDateWindow {
  entities: string[];
  question: string;
}

const DATE_FORMAT_HINT = "YYYY-MM-DD, today, yesterday, -Nd, or -Nw";
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const RELATIVE_DATE_RE = /^-([1-9]\d*)(d|w)$/;

/** Validate search terms, optional local calendar-date bounds, and complete request. */
export function validateRecallQuery(
  query: RecallQuery,
  now: Date = new Date(),
): ResolvedRecallQuery {
  if (typeof query.question !== "string" || !query.question.trim()) {
    throw new Error("question must be a non-empty string");
  }
  const from =
    query.from_date !== undefined
      ? _parseCalendarDate("from_date", query.from_date, "start", now)
      : undefined;
  const to =
    query.to_date !== undefined
      ? _parseCalendarDate("to_date", query.to_date, "end", now)
      : undefined;
  if (from && to && from.ts > to.ts) {
    throw new Error("from_date must not be after to_date");
  }
  if (query.entities !== undefined && !Array.isArray(query.entities)) {
    throw new Error("entities must be an array of non-empty search phrases");
  }
  const entities = query.entities ?? [];
  if (entities.some((entity) => typeof entity !== "string" || !entity.trim())) {
    throw new Error("entities must contain non-empty search phrases");
  }
  if (entities.length > 0) {
    if (!(entities[0]!.match(/[\p{L}\p{N}]+/gu) ?? []).length) {
      throw new Error("the first entity must be a searchable core phrase");
    }
  } else if (!from && !to) {
    throw new Error(
      "entities must contain at least one non-empty search phrase when no date window is supplied",
    );
  }
  return {
    entities,
    question: query.question,
    fromDate: from?.isoDate,
    toDate: to?.isoDate,
    fromTs: from?.ts,
    toTs: to?.ts,
  };
}

/** Format an inclusive local calendar-date window for display in recall headers. */
export function formatDateWindow(window?: RecallDateWindow): string | undefined {
  if (!window?.fromDate && !window?.toDate) return undefined;
  if (window.fromDate && window.toDate) {
    return window.fromDate === window.toDate
      ? `${window.fromDate} (local)`
      : `${window.fromDate} to ${window.toDate} (local)`;
  }
  return window.fromDate
    ? `from ${window.fromDate} (local)`
    : `through ${window.toDate} (local)`;
}

function _parseCalendarDate(
  name: "from_date" | "to_date",
  raw: string,
  bound: "start" | "end",
  now: Date,
): { isoDate: string; ts: number } {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error(`${name} must be a date (${DATE_FORMAT_HINT})`);
  }
  const trimmed = raw.trim();
  const normalized = trimmed.toLowerCase();
  let year: number;
  let month: number;
  let day: number;

  if (normalized === "today") {
    year = now.getFullYear();
    month = now.getMonth() + 1;
    day = now.getDate();
  } else if (normalized === "yesterday") {
    const target = _localDateWithDayOffset(now, -1);
    year = target.year;
    month = target.month;
    day = target.day;
  } else {
    const relative = RELATIVE_DATE_RE.exec(normalized);
    const absolute = ISO_DATE_RE.exec(trimmed);
    if (relative) {
      const amount = Number(relative[1]);
      const days = amount * (relative[2] === "w" ? 7 : 1);
      if (!Number.isSafeInteger(days) || days > 365_000) {
        throw new Error(`${name} relative offset is out of range`);
      }
      const target = _localDateWithDayOffset(now, -days);
      year = target.year;
      month = target.month;
      day = target.day;
    } else if (absolute) {
      year = Number(absolute[1]);
      month = Number(absolute[2]);
      day = Number(absolute[3]);
      const check = _buildLocalDate(year, month, day, 0, 0, 0, 0);
      if (
        Number.isNaN(check.getTime()) ||
        check.getFullYear() !== year ||
        check.getMonth() + 1 !== month ||
        check.getDate() !== day
      ) {
        throw new Error(`${name} is not a valid calendar date: ${trimmed}`);
      }
    } else {
      throw new Error(`${name} must be a date (${DATE_FORMAT_HINT})`);
    }
  }

  const resolved =
    bound === "start"
      ? _buildLocalDate(year, month, day, 0, 0, 0, 0)
      : _buildLocalDate(year, month, day, 23, 59, 59, 999);
  if (Number.isNaN(resolved.getTime())) {
    throw new Error(`${name} is out of range: ${trimmed}`);
  }
  const isoDate = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { isoDate, ts: resolved.getTime() };
}

function _localDateWithDayOffset(
  now: Date,
  dayOffset: number,
): { year: number; month: number; day: number } {
  const target = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + dayOffset,
    12,
    0,
    0,
    0,
  );
  return {
    year: target.getFullYear(),
    month: target.getMonth() + 1,
    day: target.getDate(),
  };
}

function _buildLocalDate(
  year: number,
  month: number,
  day: number,
  hours: number,
  minutes: number,
  seconds: number,
  ms: number,
): Date {
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(hours, minutes, seconds, ms);
  return date;
}
