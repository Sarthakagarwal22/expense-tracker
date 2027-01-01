export interface SalaryYearMonth {
  year: number;
  month: number; // 1..12
}

export interface SalaryDateRange {
  startDate: string; // YYYY-MM-DD (inclusive)
  endDate: string; // YYYY-MM-DD (inclusive)
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatIso(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function shiftCalendarMonth(year: number, month: number, delta: number): SalaryYearMonth {
  const d = new Date(year, month - 1 + delta, 1);
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
}

/**
 * Returns the day-of-month (1..31) for the second-last working day (Mon–Fri)
 * of the given calendar month (month: 1..12).
 *
 * Examples:
 * - Month ends on Saturday (31st): 30th (Fri) is last, 29th (Thu) is 2nd-last.
 * - Month ends on Sunday (31st): 29th (Fri) is last, 28th (Thu) is 2nd-last.
 * - Month ends on Thursday (31st): 31st (Thu) is last, 30th (Wed) is 2nd-last.
 */
export function getSecondLastWorkingDay(year: number, month: number): number {
  const lastDay = new Date(year, month, 0).getDate();
  let workingDaysFound = 0;

  for (let day = lastDay; day >= 1; day -= 1) {
    const dow = new Date(year, month - 1, day).getDay();
    if (dow !== 0 && dow !== 6) {
      workingDaysFound += 1;
      if (workingDaysFound === 2) {
        return day;
      }
    }
  }

  return Math.max(1, lastDay - 1);
}

/**
 * Salary cycle range for a given labeled month (year, month 1..12):
 * starts on the 2nd-last working day of the previous month and ends on the day
 * before the 2nd-last working day of the given month.
 */
export function getSalaryMonthRange(year: number, month: number): SalaryDateRange {
  const prev = shiftCalendarMonth(year, month, -1);
  const startDay = getSecondLastWorkingDay(prev.year, prev.month);
  const nextStartDay = getSecondLastWorkingDay(year, month);

  const endDateObj = new Date(year, month - 1, nextStartDay - 1);
  return {
    startDate: formatIso(prev.year, prev.month, startDay),
    endDate: formatIso(
      endDateObj.getFullYear(),
      endDateObj.getMonth() + 1,
      endDateObj.getDate()
    ),
  };
}

/** Full salary year spanning January's start through December's end. */
export function getSalaryYearRange(year: number): SalaryDateRange {
  return {
    startDate: getSalaryMonthRange(year, 1).startDate,
    endDate: getSalaryMonthRange(year, 12).endDate,
  };
}

/**
 * Maps any calendar date (YYYY-MM-DD or Date) to the salary month it belongs to.
 * If day >= 2nd-last working day of its calendar month, it belongs to the NEXT month.
 */
export function getSalaryMonthForDate(input: string | Date): SalaryYearMonth {
  let year: number;
  let month: number;
  let day: number;

  if (typeof input === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(input.trim());
    if (match) {
      year = Number(match[1]);
      month = Number(match[2]);
      day = Number(match[3]);
    } else {
      const parsed = new Date(input);
      year = parsed.getFullYear();
      month = parsed.getMonth() + 1;
      day = parsed.getDate();
    }
  } else {
    year = input.getFullYear();
    month = input.getMonth() + 1;
    day = input.getDate();
  }

  const cutoffDay = getSecondLastWorkingDay(year, month);
  if (day >= cutoffDay) {
    return shiftCalendarMonth(year, month, 1);
  }
  return { year, month };
}

/** Returns the salary month corresponding to today's local date. */
export function getCurrentSalaryYearMonth(): SalaryYearMonth {
  return getSalaryMonthForDate(new Date());
}

/** Short display label like "30 Dec – 27 Jan" for a salary month range. */
export function formatSalaryRangeShort(year: number, month: number): string {
  const { startDate, endDate } = getSalaryMonthRange(year, month);
  const fmt = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
    });
  };
  return `${fmt(startDate)} – ${fmt(endDate)}`;
}
