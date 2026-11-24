const MIN_REDACTED_LENGTH = 12;
const REDACTED = Buffer.from("[redacted]");

export function secretValues(values: readonly string[]): Buffer[] {
  return values
    .flatMap((value) => {
      const scheme = /^[A-Za-z]+ (.+)$/.exec(value);
      return scheme?.[1] ? [value, scheme[1]] : [value];
    })
    .filter((value) => value.length >= MIN_REDACTED_LENGTH)
    .sort((left, right) => right.length - left.length)
    .map((value) => Buffer.from(value));
}

export function redact(data: Buffer, secrets: readonly Buffer[]): Buffer {
  let current = data;
  for (const secret of secrets) {
    let index = current.indexOf(secret);
    if (index === -1) {
      continue;
    }
    const parts: Buffer[] = [];
    let start = 0;
    while (index !== -1) {
      parts.push(current.subarray(start, index), REDACTED);
      start = index + secret.length;
      index = current.indexOf(secret, start);
    }
    parts.push(current.subarray(start));
    current = Buffer.concat(parts);
  }
  return current;
}

export function scrub(value: unknown, secrets: readonly Buffer[]): unknown {
  if (!secrets.length) {
    return value;
  }
  if (typeof value === "string") {
    return redact(Buffer.from(value), secrets).toString();
  }
  if (value instanceof Uint8Array) {
    return new Uint8Array(redact(Buffer.from(value), secrets));
  }
  if (Array.isArray(value)) {
    return value.map((each) => scrub(each, secrets));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, each]) => [key, scrub(each, secrets)]),
    );
  }
  return value;
}
