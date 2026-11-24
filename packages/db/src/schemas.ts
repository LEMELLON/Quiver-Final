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
