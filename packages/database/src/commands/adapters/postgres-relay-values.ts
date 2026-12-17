export function instant(value: Date): Date {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new TypeError('[netscript.command.relay.store] valid instant required');
  }
  return new Date(value.getTime());
}
export function identity(value: string): string {
  if (
    typeof value !== 'string' || !value.trim() || !value.isWellFormed() ||
    new TextEncoder().encode(value).length > 256
  ) {
    throw new TypeError('[netscript.command.relay.store] bounded identity required');
  }
  return value;
}
