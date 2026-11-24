import { z } from 'zod'

export const roleSchema = z.enum(['owner', 'editor', 'viewer'])

export const subjectInput = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().max(2000).optional(),
})

export const topicInput = z.object({
  subjectId: z.uuid(),
  title: z.string().trim().min(1).max(120),
})

export const quizInput = z.object({
  subjectId: z.uuid(),
  topicId: z.uuid().nullish(),
  title: z.string().trim().min(1).max(200),
  description: z.string().optional(),
})

export const memberInput = z.object({
  subjectId: z.uuid(),
  email: z.email(),
  role: roleSchema,
})

// formatVersion 2 quiz export/import payload (consumed by import_quiz RPC)
const variantSchema = z.object({
  type: z.enum(['mcq', 'true_false', 'checkbox', 'sentence', 'situational']),
  stemStyle: z.enum(['blank', 'predicate', 'interrogative', 'declarative', 'scenario', 'custom']).optional(),
  text: z.string(),
  choices: z.array(z.string()),
  isDefault: z.boolean().optional(),
  answer: z.object({
    index: z.number().int().optional(),
    indices: z.array(z.number().int()).optional(),
    texts: z.array(z.string()).optional(),
  }),
})

export const quizExportSchema = z.object({
  formatVersion: z.literal(2),
  title: z.string().trim().min(1).max(200),
  description: z.string().optional(),
  sections: z.array(z.object({ ref: z.string(), title: z.string(), description: z.string().optional() })),
  questions: z
    .array(
      z.object({
        sectionRef: z.string().optional(),
        tier: z.number().int().min(1).max(3).optional(),
        sourcePage: z.number().int().min(1).optional(),
        targetTerm: z.string().optional(),
        sourceSnippet: z.string().optional(),
        questionSnippet: z.string().optional(),
        answerSnippet: z.string().optional(),
        variants: z.array(variantSchema).min(1).max(10),
      }),
    )
    .max(500),
})

export type QuizExport = z.infer<typeof quizExportSchema>
export type SubjectInput = z.infer<typeof subjectInput>
export type TopicInput = z.infer<typeof topicInput>
export type QuizInput = z.infer<typeof quizInput>
export type MemberInput = z.infer<typeof memberInput>

// Shared contract between the operational `sync_dw` edge function and the admin ingest route.
const unit = z.number().min(0).max(1)
const dwAttempt = z.object({
  id: z.uuid(),
  user_hash: z.string().regex(/^[0-9a-f]{64}$/),
  subject_id: z.uuid().nullable(),
  quiz_id: z.uuid().nullable(),
  question_id: z.uuid().nullable(),
  mode: z.string().max(20),
  tier: z.number().int().min(1).max(3).nullable(),
  is_correct: z.boolean(),
  is_skipped: z.boolean(),
  time_ms: z.number().int().min(0).nullable(),
  occurred_at: z.iso.datetime({ offset: true }),
})
const dwEvent = z.object({
  id: z.uuid(),
  user_hash: z.union([z.string().regex(/^[0-9a-f]{64}$/), z.literal('anon')]),
  subject_id: z.uuid().nullable(),
  event_name: z.string().max(60),
  route: z.string().max(200).nullable(),
  payload: z.record(z.string(), z.unknown()).refine((p) => JSON.stringify(p).length <= 2048, 'payload too large'),
  occurred_at: z.iso.datetime({ offset: true }),
})
const dwAqgRun = z.object({
  aqg_run_id: z.uuid(),
  generation_version: z.string().max(200),
  provider: z.string().max(40),
  model_id: z.string().max(120),
  prompt_template_version: z.string().max(40),
  context_excerpt: z.string().max(2000).nullable(),
  nlp_variables_json: z.array(z.unknown()).max(50),
  generated_count: z.number().int().min(0),
  verified_count: z.number().int().min(0),
  avg_teacher_edit_distance: unit.nullable(),
  acceptance_rate: unit.nullable(),
  downstream_student_accuracy: unit.nullable(),
  latency_ms: z.number().int().min(0).nullable(),
  created_at: z.iso.datetime({ offset: true }),
})
export const dwIngestSchema = z.object({
  attempts: z.array(dwAttempt).max(500),
  events: z.array(dwEvent).max(500),
  subjects: z.array(z.object({ subject_id: z.uuid(), title: z.string().max(200) })).max(500),
  aqgRuns: z.array(dwAqgRun).max(100),
})
export type DwIngest = z.infer<typeof dwIngestSchema>
