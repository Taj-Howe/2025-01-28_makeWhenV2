export const MINUTE_MS = 60000;

export function minutesToMs(minutes: number): number {
  return Math.round(minutes * MINUTE_MS);
}

export function msToMinutes(ms: number): number {
  return Math.round(ms / MINUTE_MS);
}
