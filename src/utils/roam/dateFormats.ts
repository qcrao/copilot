// src/utils/roam/dateFormats.ts

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function getOrdinalSuffix(day: number): string {
  if (day > 3 && day < 21) return "th";
  switch (day % 10) {
    case 1:
      return "st";
    case 2:
      return "nd";
    case 3:
      return "rd";
    default:
      return "th";
  }
}

/**
 * Convert an ISO date (YYYY-MM-DD) to Roam's daily note title format,
 * e.g. "2025-07-08" -> "July 8th, 2025".
 */
function convertToRoamDateFormat(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  if (!year || !month || !day) return isoDate;
  // Parse in local time to avoid UTC conversion issues
  const date = new Date(year, month - 1, day);
  const dayNum = date.getDate();
  return `${MONTHS[date.getMonth()]} ${dayNum}${getOrdinalSuffix(dayNum)}, ${date.getFullYear()}`;
}

/**
 * Generate the date title formats a Roam graph might use for an ISO date.
 */
export function generateRoamDateFormats(isoDate: string): string[] {
  const [year, month, day] = isoDate.split("-").map(Number);
  if (!year || !month || !day) return [isoDate];
  const date = new Date(year, month - 1, day);
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");

  return [
    ...new Set([
      convertToRoamDateFormat(isoDate), // "July 8th, 2025"
      `${mm}-${dd}-${year}`,
      isoDate,
      `${dd}-${mm}-${year}`,
      date.toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
      }),
      `${year}-${month}-${day}`,
    ]),
  ];
}

/**
 * Roam's daily note title for a date, e.g. "December 10th, 2026". Uses Roam's own
 * helper when available so custom setups stay consistent.
 */
export function roamDailyNoteTitle(date: Date): string {
  try {
    const fromRoam = (window as any).roamAlphaAPI?.util?.dateToPageTitle?.(date);
    if (typeof fromRoam === "string" && fromRoam.trim()) return fromRoam;
  } catch {
    // Fall back to the standard format below
  }
  const day = date.getDate();
  return `${MONTHS[date.getMonth()]} ${day}${getOrdinalSuffix(day)}, ${date.getFullYear()}`;
}
