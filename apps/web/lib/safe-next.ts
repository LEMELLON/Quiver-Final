// Only same-origin relative paths; anything else falls back to /repo.
// Control chars are rejected because browsers strip tabs/newlines ("/\tevil.com" -> "//evil.com").
export function safeNext(next: string | null | undefined): string {
  if (!next || !/^\/(?![/\\])/.test(next) || /[\\\x00-\x1f\x7f]/.test(next)) return '/repo'
  return next
}
