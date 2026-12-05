/**
 * Merge explicit libpq parameters over URI values without using WHATWG URL,
 * which rejects multi-host libpq URIs. Other connection-string forms stay
 * unchanged. This entry point has no Nest or pool dependencies.
 */
export function decorateConnectionString(
  rawUrl: string,
  params: Record<string, string | undefined>,
): string {
  const providedEntries = Object.entries(params).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );
  if (providedEntries.length === 0) return rawUrl;

  // A libpq "key=value" connection string (no URI scheme) has no place
  // to stuff extra query params — libpq reads space-separated pairs.
  // Only URI-shaped strings accept our decoration; return everything
  // else untouched and let libpq parse it as-is.
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//u.test(rawUrl)) return rawUrl;

  const queryIdx = rawUrl.indexOf("?");
  const [beforeQuery, query] =
    queryIdx === -1 ? [rawUrl, ""] : [rawUrl.slice(0, queryIdx), rawUrl.slice(queryIdx + 1)];

  const qp = new URLSearchParams(query);
  for (const [k, v] of providedEntries) {
    qp.set(k, v);
  }
  const merged = qp.toString();
  return merged.length > 0 ? `${beforeQuery}?${merged}` : beforeQuery;
}
