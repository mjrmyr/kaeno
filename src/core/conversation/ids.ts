export function qualifiedIdMatches(
  reference: string,
  ids: Iterable<string>,
): string[] {
  const candidates = [...ids];
  if (candidates.includes(reference)) {
    return [reference];
  }
  return candidates.filter((id) => id.endsWith(`:${reference}`));
}
