import type { Key, StemStyle, VariantType } from '@/lib/convert'

export type Section = { id: string; title: string; description: string | null }
export type Variant = { id: string; variant_type: VariantType; stem_style: StemStyle; question_text: string; choices: string[] }
export type MakerQuestion = {
  id: string
  section_id: string | null
  source_id: string | null
  sort_order: number
  source_page: number
  target_term: string
  source_snippet: string
  question_snippet: string
  answer_snippet: string
  tier: number
  verification_status: string
  variant: Variant
  key: Key
}
export type SourceInfo = { id: string; filename: string; mime_type: string; storage_path: string }
export type PageInfo = { source_id: string; page_no: number; extracted_text: string; formatted_html: string | null }
export type FigureInfo = { id: string; source_id: string; page_no: number; storage_path: string; caption: string | null }
export type Highlight = { id: string; source_id: string; page_no: number; snippet: string }

export type MakerData = {
  quiz: { id: string; title: string }
  userId: string
  sections: Section[]
  questions: MakerQuestion[]
  sources: SourceInfo[]
  pages: PageInfo[]
  figures: FigureInfo[]
  highlights: Highlight[]
}
