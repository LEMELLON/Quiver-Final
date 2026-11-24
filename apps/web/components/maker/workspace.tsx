'use client'
import { useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import {
  DndContext, KeyboardSensor, PointerSensor, closestCenter, closestCorners, useDroppable, useSensor, useSensors,
  type CollisionDetection, type DragEndEvent, type DragOverEvent,
} from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { FolderPlus, GripVertical, PanelLeftClose, PanelLeftOpen, Play, Plus, Search, Sparkles, Trash2 } from 'lucide-react'
import { createOperationalBrowserClient } from '@quiver/db/operational'
import { GenerateForm } from '@/components/generate-form'
import { TYPE_LABEL, applyAssist, convertVariant, keyArgs, type VariantType } from '@/lib/convert'
import { createQuestion, draftChoices, duplicateQuestion, saveQuestion as saveQuestionRow } from '@/lib/maker-store'
import { UNSECTIONED, buildLayout, moveCard, moveSection, reorderPayload, type Layout } from '@/lib/reorder'
import { QuestionEditor, type AiOptions, type Draft } from './question-editor'
import { SourcePane } from './source-pane'
import type { Highlight, MakerData, MakerQuestion, Section } from './types'

const TYPE_ABBR: Record<VariantType, string> = { mcq: 'MC', true_false: 'T/F', checkbox: 'CB', sentence: 'SA', situational: 'SIT' }
const BADGE: Record<string, string> = {
  verified: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  unverified: 'border-amber-300 bg-amber-50 text-amber-800',
  unclassified: 'border-slate-300 bg-slate-100 text-slate-700',
}

function TierDots({ tier }: { tier: number }) {
  return (
    <span role="img" aria-label={`Tier ${tier} of 3`} className="inline-flex gap-0.5">
      {[1, 2, 3].map((n) => <span key={n} className={`size-1.5 rounded-full ${n <= tier ? 'bg-indigo-600' : 'bg-slate-300'}`} />)}
    </span>
  )
}

function Badges({ q }: { q: MakerQuestion }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span title={TYPE_LABEL[q.variant.variant_type]} className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
        <span aria-hidden>{TYPE_ABBR[q.variant.variant_type]}</span><span className="sr-only">{TYPE_LABEL[q.variant.variant_type]}</span>
      </span>
      <TierDots tier={q.tier} />
      <span className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${BADGE[q.verification_status] ?? BADGE.unclassified}`}>{q.verification_status}</span>
    </span>
  )
}

const dragStyle = (t: Parameters<typeof CSS.Transform.toString>[0], dragging: boolean) => ({ transform: CSS.Transform.toString(t), opacity: dragging ? 0.5 : 1 })

function SortableCard({ q, open, onSelect, children }: { q: MakerQuestion; open: boolean; onSelect: () => void; children: React.ReactNode }) {
  const { setNodeRef, transform, isDragging, attributes, listeners } = useSortable({ id: q.id, transition: null })
  return (
    <li
      ref={setNodeRef}
      id={`q-${q.id}`}
      style={dragStyle(transform, isDragging)}
      className={`rounded-xl border bg-white p-3.5 shadow-xs transition ${open ? 'border-indigo-500 border-l-4 border-l-indigo-600 ring-2 ring-indigo-500/10' : 'border-slate-200 hover:border-slate-300'}`}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          className="mt-0.5 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          aria-label={`Drag question: ${q.variant.question_text.slice(0, 40)}`}
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-4" />
        </button>
        <button type="button" className="min-w-0 flex-1 space-y-1.5 text-left" aria-expanded={open} onClick={onSelect}>
          <span className="block whitespace-pre-wrap text-pretty text-sm font-medium text-slate-900">{q.variant.question_text || '(empty stem)'}</span>
          <Badges q={q} />
        </button>
      </div>
      {open && <div className="mt-3.5 border-t border-slate-100 pt-3.5">{children}</div>}
    </li>
  )
}

function SortableSection({ section, onUpdate, onDelete, onAdd, children }: {
  section: Section
  onUpdate: (id: string, p: Partial<Pick<Section, 'title' | 'description'>>) => void
  onDelete: (id: string) => void
  onAdd: (sectionId: string) => void
  children: React.ReactNode
}) {
  const { setNodeRef, transform, isDragging, attributes, listeners } = useSortable({ id: section.id, transition: null })
  const [title, setTitle] = useState(section.title)
  const [desc, setDesc] = useState(section.description ?? '')
  const [confirm, setConfirm] = useState(false)
  return (
    <section ref={setNodeRef} id={`section-${section.id}`} style={dragStyle(transform, isDragging)} className="rounded-xl border border-slate-200 border-t-4 border-t-indigo-600 bg-slate-50/70 p-4 space-y-3">
      <div className="flex items-start gap-2">
        <button type="button" className="mt-1 rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700" aria-label={`Drag section ${section.title}`} {...attributes} {...listeners}>
          <GripVertical className="size-4" />
        </button>
        <div className="flex-1 space-y-2">
          <label htmlFor={`st-${section.id}`} className="sr-only">Section title</label>
          <input id={`st-${section.id}`} className="input text-base font-semibold" value={title} maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => (title.trim() ? title.trim() !== section.title && onUpdate(section.id, { title: title.trim() }) : setTitle(section.title))} />
          <label htmlFor={`sd-${section.id}`} className="sr-only">Section description</label>
          <textarea id={`sd-${section.id}`} className="input text-xs" rows={1} placeholder="Section description (optional)" value={desc} maxLength={2000}
            onChange={(e) => setDesc(e.target.value)} onBlur={() => desc !== (section.description ?? '') && onUpdate(section.id, { description: desc })} />
        </div>
        {confirm ? (
          <div className="flex gap-1.5">
            <button type="button" className="btn-danger px-2.5 py-1.5 text-xs" onClick={() => onDelete(section.id)}>Confirm</button>
            <button type="button" className="btn-secondary px-2.5 py-1.5 text-xs" onClick={() => setConfirm(false)}>Cancel</button>
          </div>
        ) : (
          <button type="button" className="btn-secondary p-2 text-rose-600 hover:bg-rose-50 hover:text-rose-700" aria-label={`Delete section ${section.title}`} onClick={() => setConfirm(true)}>
            <Trash2 className="size-4" />
          </button>
        )}
      </div>
      {children}
      <button type="button" className="btn-secondary w-full border-dashed text-xs" onClick={() => onAdd(section.id)}>
        <Plus className="size-3.5" /> Add question to section
      </button>
    </section>
  )
}

function CardList({ id, ids, children }: { id: string; ids: string[]; children: React.ReactNode }) {
  const { setNodeRef } = useDroppable({ id })
  return (
    <SortableContext items={ids} strategy={verticalListSortingStrategy}>
      <ul ref={setNodeRef} className="min-h-12 space-y-3" aria-label="Questions">
        {children}
        {!ids.length && <li className="rounded-lg border border-dashed border-slate-300 bg-white/70 p-4 text-center text-xs text-slate-500">No questions here yet. Drag one in or add a new question.</li>}
      </ul>
    </SortableContext>
  )
}

export function MakerWorkspace({ data }: { data: MakerData }) {
  const quizId = data.quiz.id
  const [sb] = useState(() => createOperationalBrowserClient())
  const [sections, setSections] = useState(data.sections)
  const [questions, setQuestions] = useState(() => Object.fromEntries(data.questions.map((q) => [q.id, q])))
  const [layout, setLayout] = useState(() => buildLayout(data.sections, data.questions))
  const [highlights, setHighlights] = useState<Highlight[]>(data.highlights)
  const [selected, setSelected] = useState<{ id: string; nonce: number } | null>(null)
  const [sourceId, setSourceId] = useState<string | null>(data.sources[0]?.id ?? null)
  const [pages, setPages] = useState(data.pages)
  const [figures, setFigures] = useState(data.figures)
  const [loaded, setLoaded] = useState(() => new Set(data.sources.slice(0, 1).map((s) => s.id)))
  const [status, setStatus] = useState('')
  const [outlineOpen, setOutlineOpen] = useState(true)
  const [aiOpen, setAiOpen] = useState(false)
  const [query, setQuery] = useState('')
  const dragStart = useRef<Layout | null>(null)

  const dndId = useId()
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const sectionOf = (id: string) => sections.find((s) => s.id === id)
  const fail = (what: string, err: { message: string }) => setStatus(`${what} failed: ${err.message}`)

  useEffect(() => {
    if (selected) document.getElementById(`q-${selected.id}`)?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  useEffect(() => {
    if (!sourceId || loaded.has(sourceId)) return
    let live = true
    void Promise.all([
      sb.from('source_pages').select('source_id, page_no, extracted_text, formatted_html').eq('source_id', sourceId).order('page_no'),
      sb.from('source_figures').select('id, source_id, page_no, storage_path, caption').eq('source_id', sourceId).order('page_no'),
    ]).then(([p, f]) => {
      if (!live) return
      const err = p.error ?? f.error
      if (err) return setStatus(`Loading the source failed: ${err.message}`)
      setPages((x) => [...x, ...(p.data ?? [])])
      setFigures((x) => [...x, ...(f.data ?? [])])
      setLoaded((x) => new Set(x).add(sourceId))
    })
    return () => { live = false }
  }, [sourceId, loaded, sb])

  function select(id: string) {
    setSelected((s) => ({ id, nonce: (s?.nonce ?? 0) + 1 }))
    const src = questions[id]?.source_id
    if (src) setSourceId(src)
  }

  async function persist(next: Layout, prev: Layout) {
    const { error } = await sb.rpc('reorder_quiz', { p_quiz_id: quizId, ...reorderPayload(next) })
    if (error) {
      setLayout(prev)
      return fail('Saving the order', error)
    }
    setStatus('Order saved.')
  }

  const collision: CollisionDetection = (args) =>
    layout.order.includes(String(args.active.id))
      ? closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => layout.order.includes(String(c.id))) })
      : closestCorners(args)

  function onDragOver({ active, over }: DragOverEvent) {
    if (over && !layout.order.includes(String(active.id))) setLayout((l) => moveCard(l, String(active.id), String(over.id)))
  }
  function onDragEnd({ active, over }: DragEndEvent) {
    const a = String(active.id)
    const next = !over ? layout : layout.order.includes(a) ? moveSection(layout, a, String(over.id)) : moveCard(layout, a, String(over.id))
    const prev = dragStart.current ?? layout
    setLayout(next)
    if (JSON.stringify(next) !== JSON.stringify(prev)) void persist(next, prev)
  }

  async function addSection() {
    const { data: row, error } = await sb.from('quiz_sections')
      .insert({ quiz_id: quizId, title: 'New section', sort_order: layout.order.length }).select('id, title, description').single()
    if (error) return fail('Adding the section', error)
    setSections((s) => [...s, row])
    setLayout((l) => ({ order: [...l.order, row.id], cards: { ...l.cards, [row.id]: [] } }))
    setStatus('Section added.')
  }

  async function updateSection(id: string, patch: Partial<Pick<Section, 'title' | 'description'>>) {
    const { error } = await sb.from('quiz_sections').update(patch).eq('id', id)
    if (error) return fail('Saving the section', error)
    setSections((s) => s.map((x) => (x.id === id ? { ...x, ...patch } : x)))
    setStatus('Section saved.')
  }

  async function deleteSection(id: string) {
    const { error } = await sb.from('quiz_sections').delete().eq('id', id)
    if (error) return fail('Deleting the section', error)
    const prev = layout
    const next: Layout = {
      order: layout.order.filter((s) => s !== id),
      cards: { ...layout.cards, [UNSECTIONED]: [...layout.cards[UNSECTIONED]!, ...layout.cards[id]!] },
    }
    delete next.cards[id]
    setSections((s) => s.filter((x) => x.id !== id))
    setLayout(next)
    await persist(next, prev)
  }

  async function addQuestion(sectionId: string | null, preset?: { sourceId: string; pageNo: number; text: string }) {
    const id = crypto.randomUUID()
    const variantId = crypto.randomUUID()
    const max = Math.max(-1, ...Object.values(questions).map((q) => q.sort_order))
    const stemText = preset ? `Based on: "${preset.text.slice(0, 140)}"` : 'New question'
    const variant = { id: variantId, variant_type: 'mcq' as const, stem_style: 'custom' as const, question_text: stemText, choices: ['Option 1', 'Option 2'] }
    const err = await createQuestion(
      sb,
      {
        id, quiz_id: quizId, section_id: sectionId, source_id: preset?.sourceId ?? sourceId, sort_order: max + 1,
        ...(preset && { source_page: preset.pageNo, source_snippet: preset.text, question_snippet: preset.text }),
      },
      { ...variant, question_id: id, is_default: true },
      keyArgs('mcq', { index: 0 }),
    )
    if (err) return fail('Adding the question', { message: err })
    const q: MakerQuestion = {
      id, section_id: sectionId, source_id: preset?.sourceId ?? sourceId, sort_order: max + 1,
      source_page: preset?.pageNo ?? 1, target_term: '',
      source_snippet: preset?.text ?? '', question_snippet: preset?.text ?? '', answer_snippet: '',
      tier: 1, verification_status: preset ? 'verified' : 'unclassified', variant, key: { index: 0 },
    }
    setQuestions((m) => ({ ...m, [id]: q }))
    const c = sectionId ?? UNSECTIONED
    setLayout((l) => ({ ...l, cards: { ...l.cards, [c]: [...l.cards[c]!, id] } }))
    setSelected((s) => ({ id, nonce: (s?.nonce ?? 0) + 1 }))
    setStatus(preset ? 'Created question from selection.' : 'Question added.')
  }

  async function saveQuestion(q: MakerQuestion, d: Draft): Promise<string | null> {
    const err = await saveQuestionRow(sb, q, d)
    if (err) return err
    const choices = draftChoices(d)
    setQuestions((m) => ({
      ...m,
      [q.id]: {
        ...q, tier: d.tier, source_page: d.source_page, target_term: d.target_term, source_snippet: d.source_snippet,
        question_snippet: d.question_snippet, answer_snippet: d.answer_snippet, key: d.key,
        variant: { ...q.variant, variant_type: d.type, stem_style: d.stem_style, question_text: d.stem, choices },
      },
    }))
    setStatus('Question saved.')
    return null
  }

  async function assignSnippet(field: 'source_snippet' | 'answer_snippet', pageNo: number, text: string) {
    const q = selected ? questions[selected.id] : null
    if (!q) return
    const nextDraft: Draft = {
      tier: q.tier, source_page: pageNo, target_term: field === 'answer_snippet' ? text.slice(0, 120) : q.target_term,
      source_snippet: field === 'source_snippet' ? text : q.source_snippet,
      question_snippet: field === 'source_snippet' && !q.question_snippet ? text : q.question_snippet,
      answer_snippet: field === 'answer_snippet' ? text : q.answer_snippet,
      type: q.variant.variant_type, stem_style: q.variant.stem_style, stem: q.variant.question_text, choices: q.variant.choices, key: q.key,
    }
    const err = await saveQuestion(q, nextDraft)
    if (err) fail('Updating snippet', { message: err })
  }

  async function deleteQuestion(q: MakerQuestion): Promise<string | null> {
    const { error } = await sb.from('questions').delete().eq('id', q.id)
    if (error) return `Delete failed: ${error.message}`
    setQuestions((m) => Object.fromEntries(Object.entries(m).filter(([id]) => id !== q.id)))
    setLayout((l) => ({ ...l, cards: Object.fromEntries(Object.entries(l.cards).map(([c, ids]) => [c, ids.filter((i) => i !== q.id)])) }))
    setStatus('Question deleted.')
    return null
  }

  async function assist(q: MakerQuestion, kind: 'distractors' | 'scenario', stem: string, answer: string, ai: NonNullable<AiOptions>) {
    const byok = ai.provider && ai.apiKey
    try {
      const res = await fetch('/api/aqg/assist', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(byok && { 'x-byok-key': ai.apiKey }) },
        body: JSON.stringify({
          questionId: q.id, kind, stem: stem.slice(0, 1000), answer: answer.slice(0, 300),
          ...(q.source_snippet && { context: q.source_snippet.slice(0, 4000) }), ...(byok && { byok: { provider: ai.provider } }),
        }),
      })
      return res.ok ? ((await res.json()) as { distractors: string[] } | { scenario: string }) : null
    } catch {
      return null
    }
  }

  async function duplicate(q: MakerQuestion, target: VariantType, d: Draft, ai: AiOptions): Promise<string | null> {
    let conv = convertVariant({ stem: d.stem, choices: d.choices, key: d.key, targetTerm: d.target_term, questionSnippet: d.question_snippet }, target)
    let note = ''
    const aiKind = target === 'situational' ? 'scenario' : target === 'mcq' || target === 'checkbox' ? 'distractors' : null
    if (ai && aiKind) {
      const answer = conv.choices[conv.key.index ?? conv.key.indices?.[0] ?? 0] ?? d.target_term
      const out = await assist(q, aiKind, conv.question_text, answer, ai)
      if (out) conv = applyAssist(conv, out)
      else note = ' (AI unavailable; used the offline conversion)'
    }
    const dup = await duplicateQuestion(sb, q, conv)
    if (dup.error !== undefined) return dup.error
    const { id, variantId } = dup
    const copyQ: MakerQuestion = {
      ...q, id, tier: dup.tier, verification_status: dup.verification_status,
      variant: { id: variantId, variant_type: conv.variant_type, stem_style: conv.stem_style, question_text: conv.question_text, choices: conv.choices },
      key: conv.key,
    }
    const container = q.section_id ?? UNSECTIONED
    const prev = layout
    const ids = layout.cards[container]!
    const next: Layout = { ...layout, cards: { ...layout.cards, [container]: [...ids.slice(0, ids.indexOf(q.id) + 1), id, ...ids.slice(ids.indexOf(q.id) + 1)] } }
    setQuestions((m) => ({ ...m, [id]: copyQ }))
    setLayout(next)
    setSelected((s) => ({ id, nonce: (s?.nonce ?? 0) + 1 }))
    await persist(next, prev)
    setStatus(`Duplicated as ${TYPE_LABEL[target]}.${note}`)
    return null
  }

  const needle = query.trim().toLowerCase()
  const outline = [UNSECTIONED, ...layout.order]
    .map((c) => {
      const title = c === UNSECTIONED ? 'Unsectioned' : (sectionOf(c)?.title ?? '')
      const all = layout.cards[c]!.flatMap((id) => (questions[id] ? [questions[id]] : []))
      const hit = !needle || title.toLowerCase().includes(needle)
      return { id: c, title, hit, cards: hit ? all : all.filter((q) => q.variant.question_text.toLowerCase().includes(needle)) }
    })
    .filter((g) => g.cards.length > 0 || (g.id !== UNSECTIONED && g.hit))

  const renderCard = (id: string) => {
    const q = questions[id]
    if (!q) return null
    const open = selected?.id === id
    return (
      <SortableCard key={id} q={q} open={open} onSelect={() => select(id)}>
        {open && <QuestionEditor key={`${id}-${q.variant.id}-${q.source_snippet}-${q.answer_snippet}`} q={q} onSave={(d) => saveQuestion(q, d)} onDelete={() => deleteQuestion(q)} onDuplicate={(t, d, ai) => duplicate(q, t, d, ai)} />}
      </SortableCard>
    )
  }

  return (
    <div data-wide className="flex flex-col gap-3 md:h-[calc(100dvh-5.5rem)]">
      <div className="card shrink-0 p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-bold tracking-tight text-slate-900">{data.quiz.title}</h1>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 tabular-nums">
              {Object.keys(questions).length} questions
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-secondary text-xs" onClick={addSection}>
              <FolderPlus className="size-3.5" /> Add section
            </button>
            <button type="button" className="btn text-xs" onClick={() => addQuestion(null)}>
              <Plus className="size-3.5" /> Add question
            </button>
            <button type="button" className="btn-secondary text-xs" aria-expanded={aiOpen} onClick={() => setAiOpen((o) => !o)}>
              <Sparkles className="size-3.5 text-indigo-600" /> {aiOpen ? 'Hide AI' : 'Generate with AI'}
            </button>
            <Link href={`/taker/${quizId}`} className="btn-secondary text-xs">
              <Play className="size-3.5 text-emerald-600" /> Preview / Take
            </Link>
          </div>
        </div>
        {aiOpen && (
          <div className="mt-3">
            <GenerateForm quizId={quizId} sources={data.sources} />
          </div>
        )}
      </div>

      {status && <p role="status" aria-live="polite" className="shrink-0 px-1 text-xs font-medium text-slate-600">{status}</p>}

      <div className="flex min-h-0 flex-1 flex-col gap-3 md:flex-row">
        <div className="@container card min-h-0 overflow-auto p-0 md:w-1/2 md:max-w-[75%] md:min-w-80 md:shrink-0 md:resize-x" aria-label="Quiz pane" role="region">
          <div className="flex min-h-full flex-col @2xl:flex-row">
            <nav aria-label="Outline" className="border-b border-slate-200 bg-slate-50/70 p-3 @2xl:w-64 @2xl:shrink-0 @2xl:border-r @2xl:border-b-0">
              <button type="button" className="btn-secondary w-full justify-between text-xs" aria-expanded={outlineOpen} aria-controls="outline-body" onClick={() => setOutlineOpen((o) => !o)}>
                <span>{outlineOpen ? 'Hide outline' : 'Show outline'}</span>
                {outlineOpen ? <PanelLeftClose className="size-3.5" /> : <PanelLeftOpen className="size-3.5" />}
              </button>
              {outlineOpen && (
                <div id="outline-body" className="mt-3 space-y-2.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-slate-400" />
                    <label htmlFor="outline-search" className="sr-only">Search outline</label>
                    <input id="outline-search" type="search" placeholder="Search questions..." className="input pl-8 py-1.5 text-xs" value={query} onChange={(e) => setQuery(e.target.value)} />
                  </div>
                  {!outline.length && <p className="text-xs text-slate-500">{needle ? 'Nothing matches.' : 'Add a section or question to start.'}</p>}
                  <ul className="space-y-2">
                    {outline.map((g) => (
                      <li key={g.id}>
                        <button type="button" className="w-full truncate text-left text-xs font-semibold uppercase tracking-wide text-slate-500 hover:text-indigo-600" onClick={() => document.getElementById(`section-${g.id}`)?.scrollIntoView({ block: 'nearest' })}>
                          {g.title}
                        </button>
                        <ul className="mt-1 space-y-1">
                          {g.cards.map((q) => (
                            <li key={q.id}>
                              <button type="button" aria-current={selected?.id === q.id} className={`block w-full space-y-1 rounded-lg p-2 text-left text-xs transition hover:bg-white ${selected?.id === q.id ? 'bg-indigo-50 ring-1 ring-indigo-200' : ''}`} onClick={() => select(q.id)}>
                                <span className="line-clamp-2 font-medium text-slate-800">{q.variant.question_text}</span>
                                <Badges q={q} />
                              </button>
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </nav>

            <div className="min-w-0 flex-1 space-y-4 p-4">
              {!layout.order.length && !Object.keys(questions).length && (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-600">
                  This quiz is empty. Click <strong>Add question</strong>, highlight text in the Source Pane, or use <strong>Generate with AI</strong>.
                </div>
              )}
              <DndContext id={dndId} sensors={sensors} collisionDetection={collision} onDragStart={() => { dragStart.current = layout }} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={() => dragStart.current && setLayout(dragStart.current)}>
                <section id={`section-${UNSECTIONED}`} aria-label="Unsectioned questions" className="space-y-3">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Unsectioned</h2>
                  <CardList id={UNSECTIONED} ids={layout.cards[UNSECTIONED]!}>{layout.cards[UNSECTIONED]!.map(renderCard)}</CardList>
                </section>
                <SortableContext items={layout.order} strategy={verticalListSortingStrategy}>
                  {layout.order.map((sid) => {
                    const section = sectionOf(sid)
                    return section && (
                      <SortableSection key={sid} section={section} onUpdate={updateSection} onDelete={deleteSection} onAdd={(id) => addQuestion(id)}>
                        <CardList id={sid} ids={layout.cards[sid]!}>{layout.cards[sid]!.map(renderCard)}</CardList>
                      </SortableSection>
                    )
                  })}
                </SortableContext>
              </DndContext>
            </div>
          </div>
        </div>

        <div className="card flex min-h-0 min-w-0 flex-1 overflow-hidden p-0 max-md:max-h-[80dvh]">
          <SourcePane
            userId={data.userId} sources={data.sources} pages={pages} figures={figures} highlights={highlights}
            questions={Object.values(questions)} sourceId={sourceId} onSourceChange={setSourceId} selected={selected}
            onSelectQuestion={select} onHighlightAdded={(h) => setHighlights((x) => [...x, h])}
            onCreateFromSelection={(sel) => void addQuestion(null, sel)}
            onAssignSnippet={(field, pageNo, text) => void assignSnippet(field, pageNo, text)}
          />
        </div>
      </div>
    </div>
  )
}
