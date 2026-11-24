'use client'

export function ConfirmForm({ action, id, meta, label, children }: { action: (fd: FormData) => Promise<void>; id: string; meta?: string; label: string; children: React.ReactNode }) {
  return (
    <form action={action} onSubmit={(e) => { if (!confirm(`Permanently ${label}? This cannot be undone.`)) e.preventDefault() }}>
      <input type="hidden" name="id" value={id} />
      {meta && <input type="hidden" name="meta" value={meta} />}
      <button className="btn" aria-label={label}>{children}</button>
    </form>
  )
}
