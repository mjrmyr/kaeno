export function interval(start: string, end: string): void {
  function parse(timestamp: string): number {
    if (!/^\d{8}T\d{6}Z$/.test(timestamp)) {
      throw new Error("configuration rejected");
    }
    const iso = `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}T${timestamp.slice(9, 11)}:${timestamp.slice(11, 13)}:${timestamp.slice(13, 15)}Z`;
    const milliseconds = Date.parse(iso);
    if (
      !Number.isFinite(milliseconds) ||
      new Date(milliseconds)
        .toISOString()
        .replace(/[-:]/g, "")
        .replace(".000", "") !== timestamp
    ) {
      throw new Error("configuration rejected");
    }
    return milliseconds;
  }
  const duration = parse(end) - parse(start);
  if (duration <= 0 || duration > 31 * 86400_000) {
    throw new Error("configuration rejected");
  }
}
