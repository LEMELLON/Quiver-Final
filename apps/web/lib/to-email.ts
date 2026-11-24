// Usernames map to a synthetic email; returns null for an invalid username.
export function toEmail(input: string): string | null {
  const v = input.trim().toLowerCase()
  if (v.includes('@')) return v
  return /^[a-z0-9._-]{3,32}$/.test(v) ? `${v}@quiver.local` : null
}
