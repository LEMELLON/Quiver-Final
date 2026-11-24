// Next 16 leaves %3A etc. encoded in dynamic params; decode exactly once. Null = malformed or too long.
export function parseVersionParam(raw: string): string | null {
  try {
    const v = decodeURIComponent(raw)
    return v.length > 200 ? null : v
  } catch {
    return null
  }
}
