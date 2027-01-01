function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatIso(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function shiftCalendarMonth(year, month, delta) {
  const d = new Date(year, month - 1 + delta, 1);
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
}

/**
 * Returns the day-of-month (1..31) for the second-last working day (Mon–Fri)
 * of the given calendar month (month: 1..12).
 */
function getSecondLastWorkingDay(year, month) {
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
 * Salary cycle range for (year, month 1..12):
 * starts on the 2nd-last working day of the previous month and ends on the day
 * before the 2nd-last working day of the given month.
 */
function getSalaryMonthRange(year, month) {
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

function getSalaryMonthForDate(input) {
  let year;
  let month;
  let day;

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
  } else if (input instanceof Date) {
    year = input.getFullYear();
    month = input.getMonth() + 1;
    day = input.getDate();
  } else {
    const now = new Date();
    year = now.getFullYear();
    month = now.getMonth() + 1;
    day = now.getDate();
  }

  const cutoffDay = getSecondLastWorkingDay(year, month);
  if (day >= cutoffDay) {
    return shiftCalendarMonth(year, month, 1);
  }
  return { year, month };
}

function getCurrentSalaryMonthRange() {
  const { year, month } = getSalaryMonthForDate(new Date());
  return getSalaryMonthRange(year, month);
}

module.exports = {
  shiftCalendarMonth,
  getSecondLastWorkingDay,
  getSalaryMonthRange,
  getSalaryMonthForDate,
  getCurrentSalaryMonthRange,
};
