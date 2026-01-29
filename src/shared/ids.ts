export function idPrefix(id: string, length = 6): string {
  return id.slice(0, length);
}
