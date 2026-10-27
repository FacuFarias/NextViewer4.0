const units = {
  D: ['día', 'días'], W: ['semana', 'semanas'], M: ['mes', 'meses'], Y: ['año', 'años'],
} as const;

function format(value: number, unit: keyof typeof units): string {
  return `${value} ${units[unit][value === 1 ? 0 : 1]}`;
}

function parseDate(value?: string): Date | undefined {
  if (typeof value !== 'string' || !/^\d{8}$/.test(value)) return;
  const year = Number(value.slice(0, 4)), month = Number(value.slice(4, 6)), day = Number(value.slice(6, 8));
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  if (year < 1 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return;
  return date;
}

/** Age belongs to this examination, including when a prior study is shown. */
export function formatPatientAge(age?: string, birthDate?: string, studyDate?: string): string {
  const match = typeof age === 'string' ? age.trim().toUpperCase().match(/^(\d{3})([DWMY])$/) : null;
  if (match) return format(Number(match[1]), match[2] as keyof typeof units);
  const birth = parseDate(birthDate), study = parseDate(studyDate);
  if (!birth || !study || study < birth) return 'N/D';
  const months = (study.getUTCFullYear() - birth.getUTCFullYear()) * 12 + study.getUTCMonth() - birth.getUTCMonth()
    - (study.getUTCDate() < birth.getUTCDate() ? 1 : 0);
  if (months >= 12) return format(Math.floor(months / 12), 'Y');
  if (months >= 1) return format(months, 'M');
  return format(Math.round((study.getTime() - birth.getTime()) / 86_400_000), 'D');
}
