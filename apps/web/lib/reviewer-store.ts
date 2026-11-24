import type { createOperationalBrowserClient, createOperationalServerClient } from '@quiver/db/operational'
import type { El } from './reviewer'

type Db = ReturnType<typeof createOperationalBrowserClient> | ReturnType<typeof createOperationalServerClient>

// Payload casts below: El.override_payload is a typed shape, the column is Json.
// Every write below targets reviewer_elements / reviewers ONLY (copy-on-write invariant: never questions or question_variants).
const COLS = 'id, reviewer_id, page_index, element_type, source_question_id, source_highlight_id, source_figure_id, x, y, w, h, z_index, override_payload, style_json'

export async function loadElements(sb: Db, reviewerId: string): Promise<El[]> {
  const { data } = await sb.from('reviewer_elements').select(COLS).eq('reviewer_id', reviewerId).order('page_index').order('z_index')
  return (data ?? []) as unknown as El[] // boundary cast: the DB check constraint guarantees element_type
}

/** Client-generated id and no .select(): matches the project's RLS pattern. Returns the new id or an error message. */
export async function createReviewer(sb: Db, r: { subjectId: string; ownerId: string; title: string }): Promise<{ id: string } | { error: string }> {
  const id = crypto.randomUUID()
  const { error } = await sb.from('reviewers').insert({ id, subject_id: r.subjectId, owner_id: r.ownerId, title: r.title })
  return error ? { error: error.message } : { id }
}

export type ElPatch = Partial<Pick<El, 'page_index' | 'x' | 'y' | 'w' | 'h' | 'z_index' | 'override_payload' | 'style_json'>>

/** Debounced per-element saver: patches to the same element merge into one UPDATE after `delay` ms of quiet. */
export function createSaver(sb: Db, onError: (message: string) => void, delay = 400) {
  const pending = new Map<string, ElPatch>()
  const inserts = new Map<string, Promise<unknown>>()
  let timer: ReturnType<typeof setTimeout> | undefined

  async function flush() {
    clearTimeout(timer)
    const batch = [...pending]
    pending.clear()
    await Promise.all(batch.map(async ([id, patch]) => {
      await inserts.get(id) // an UPDATE must not overtake its INSERT
      const { error } = await sb.from('reviewer_elements').update(patch as never).eq('id', id)
      if (error) onError(`Save failed: ${error.message}`)
    }))
  }

  return {
    insert(el: El) {
      inserts.set(el.id, Promise.resolve(sb.from('reviewer_elements').insert(el as never)).then(({ error }) => {
        if (error) onError(`Add failed: ${error.message}`)
      }))
    },
    patch(id: string, p: ElPatch) {
      pending.set(id, { ...pending.get(id), ...p })
      clearTimeout(timer)
      timer = setTimeout(() => void flush(), delay)
    },
    async remove(id: string) {
      pending.delete(id)
      await inserts.get(id)
      const { error } = await sb.from('reviewer_elements').delete().eq('id', id)
      if (error) onError(`Delete failed: ${error.message}`)
    },
    flush,
  }
}
