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

export type SubjectInput = z.infer<typeof subjectInput>
export type TopicInput = z.infer<typeof topicInput>
export type QuizInput = z.infer<typeof quizInput>
export type MemberInput = z.infer<typeof memberInput>
