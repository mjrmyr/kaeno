const MIN_REDACTED_LENGTH = 12;
const REDACTED = Buffer.from("[redacted]");

export function createRedactionPatterns(secrets: readonly string[]): Buffer[] {
  return secrets
    .flatMap((secret) => {
      const afterScheme = /^[A-Za-z]+ (.+)$/.exec(secret)?.[1];
      return afterScheme ? [secret, afterScheme] : [secret];
    })
    .filter((pattern) => pattern.length >= MIN_REDACTED_LENGTH)
    .sort((left, right) => right.length - left.length)
    .map((pattern) => Buffer.from(pattern));
}

export function redactBytes(data: Buffer, patterns: readonly Buffer[]): Buffer {
  let current = data;
  for (const pattern of patterns) {
    let index = current.indexOf(pattern);
    if (index === -1) {
      continue;
    }
    const parts: Buffer[] = [];
    let start = 0;
    while (index !== -1) {
      parts.push(current.subarray(start, index), REDACTED);
      start = index + pattern.length;
      index = current.indexOf(pattern, start);
    }
    parts.push(current.subarray(start));
    current = Buffer.concat(parts);
  }
  return current;
}

export function redactValue(
  value: unknown,
  patterns: readonly Buffer[],
): unknown {
  if (!patterns.length) {
    return value;
  }
  if (typeof value === "string") {
    return redactBytes(Buffer.from(value), patterns).toString();
  }
  if (value instanceof Uint8Array) {
    return new Uint8Array(redactBytes(Buffer.from(value), patterns));
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, patterns));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        redactValue(item, patterns),
      ]),
    );
  }
  return value;
}
