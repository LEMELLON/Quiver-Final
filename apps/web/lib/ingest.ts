import type { createOperationalBrowserClient } from '@quiver/db/operational'

type Client = ReturnType<typeof createOperationalBrowserClient>
type Page = { pageNo: number; text: string; html?: string }
type Figure = { pageNo: number; name: string; mime: string; bytes: Uint8Array }
type Chunk = { pageNo: number; chunkIndex: number; content: string; charStart: number; charEnd: number }

export type IngestInput = {
  supabase: Client
  userId: string
  subjectId: string
  topicId: string | null
  file: File
  extracted: { pages: Page[]; figures: Figure[] }
  /** Receives the NUL-cleaned pages so chunk offsets match the stored extracted_text. */
  chunk: (pages: Page[]) => Chunk[]
  onProgress?: (msg: string) => void
}

const PAGE_BATCH = 50
const CHUNK_BATCH = 500
const MAX_EMBED_ROUNDS = 1000
const BUCKET = 'sources'

const clean = (s: string) => s.replaceAll('\0', '') // Postgres text rejects NUL
const safeName = (s: string) => {
  const n = s.replace(/[^\w.-]/g, '_')
  return n === '' || n === '.' || n === '..' ? 'file' : n
}

function batches<T>(rows: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size))
  return out
}

function must<T extends { error: { message: string } | null }>(res: T, step: string): T {
  if (res.error) throw new Error(`${step}: ${res.error.message}`)
  return res
}

/** Writes a fully extracted source; on failure up to the figure uploads removes the source row and uploaded objects. An embed failure keeps the source. */
export type IngestResult = { sourceId: string; embedded: true } | { sourceId: string; embedded: false; warning: string }

export async function ingestSource(input: IngestInput): Promise<IngestResult> {
  const { supabase, userId, subjectId, topicId, file, extracted } = input
  const say = input.onProgress ?? (() => {})
  const sourceId = crypto.randomUUID()
  const base = `${subjectId}/${sourceId}`
  const storagePath = `${base}/${safeName(file.name)}`
  const uploaded: string[] = []
  let inserted = false

  const upload = async (path: string, body: Blob | Uint8Array, contentType: string) => {
    const { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType, upsert: false })
    if (error) throw new Error(`upload ${path}: ${error.message}`)
    uploaded.push(path)
  }

  try {
    say('Uploading original file...')
    await upload(storagePath, file, file.type || 'application/octet-stream')

    must(
      await supabase.from('sources').insert({
        id: sourceId, subject_id: subjectId, topic_id: topicId, uploader_id: userId,
        filename: file.name, mime_type: file.type || 'application/octet-stream',
        storage_path: storagePath, page_count: extracted.pages.length,
      }),
      'insert source',
    )
    inserted = true

    say('Saving pages...')
    const pages = extracted.pages.map((p) => ({ ...p, text: clean(p.text) }))
    const pageRows = pages.map((p) => ({
      source_id: sourceId, page_no: p.pageNo, extracted_text: p.text, formatted_html: p.html ? clean(p.html) : null,
    }))
    for (const rows of batches(pageRows, PAGE_BATCH)) must(await supabase.from('source_pages').insert(rows), 'insert pages')

    say('Saving text chunks...')
    const chunkRows = input.chunk(pages).map((c) => ({
      source_id: sourceId, page_no: c.pageNo, chunk_index: c.chunkIndex,
      content: c.content, char_start: c.charStart, char_end: c.charEnd,
    }))
    for (const rows of batches(chunkRows, CHUNK_BATCH)) must(await supabase.from('source_chunks').insert(rows), 'insert chunks')

    for (const [i, f] of extracted.figures.entries()) {
      say(`Saving figure ${i + 1} of ${extracted.figures.length}...`)
      const path = `${base}/figures/${f.pageNo}-${safeName(f.name)}`
      // SVG can carry script; never store it with a type that browsers render inline.
      await upload(path, f.bytes, f.mime === 'image/svg+xml' ? 'application/octet-stream' : f.mime)
      must(await supabase.from('source_figures').insert({ source_id: sourceId, page_no: f.pageNo, storage_path: path }), 'insert figure')
    }

  } catch (e) {
    // Best-effort: leave no half-ingested source behind.
    if (uploaded.length) await supabase.storage.from(BUCKET).remove(uploaded).catch(() => {})
    if (inserted) await supabase.from('sources').delete().eq('id', sourceId).then(undefined, () => {})
    throw e
  }

  // Embeddings are an enhancement: keep the source if indexing fails.
  try {
    await embedSource(supabase, sourceId, input.onProgress)
    return { sourceId, embedded: true }
  } catch (e) {
    return { sourceId, embedded: false, warning: indexWarning(e) }
  }
}

export const INDEX_WARNING = 'Saved, but search indexing failed — AI generation will use page text.'
const indexWarning = (e: unknown) => {
  const msg = e instanceof Error ? e.message : ''
  return /Edge Function|fetch/i.test(msg) ? INDEX_WARNING : `${INDEX_WARNING} (${msg})`
}

/** Runs the embed Edge Function until no chunks remain. Safe to re-run: only embeds what is missing. */
export async function embedSource(supabase: Client, sourceId: string, onProgress?: (msg: string) => void): Promise<void> {
  let embedded = 0
  for (let round = 0; ; round++) {
    if (round >= MAX_EMBED_ROUNDS) throw new Error('embedding did not finish')
    onProgress?.(`Embedding chunks (${embedded} done)...`)
    const { data, error } = await supabase.functions.invoke('embed-and-sync-dw', { body: { action: 'embed', sourceId } })
    if (error || !data?.ok) throw new Error(`embed: ${error?.message ?? data?.error ?? 'failed'}`)
    embedded += Number(data.embedded) || 0
    if (!data.remaining) return
  }
}
