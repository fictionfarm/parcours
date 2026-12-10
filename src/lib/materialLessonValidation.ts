import { z } from 'zod'
import type { MaterialLesson } from '@/types/materialLesson'

const text = z.string().min(1)
const hash = z.string().regex(/^[a-f0-9]{64}$/i)
const positive = z.number().int().positive()
const level = z.enum(['diagnostic', 'A1', 'A2', 'B1', 'B2'])
const provenance = z.enum(['source-verbatim', 'source-exercise-adapted', 'authored-from-source'])
// Sources are served by the local helper. A catalog response cannot redirect private study elsewhere.
const localPath = text.refine((value) => /^\/(?:api\/|library\/)/.test(value) && !value.includes('\\') && !Array.from(value).some((character) => character.charCodeAt(0) <= 32), '教材来源必须是本机资料地址')
export const privateMaterialCatalogSchema = z.object({ lessons: z.array(z.object({
  id: text, title: text, resourceId: text, level, weekIds: z.array(positive), minutes: positive,
  pages: z.array(positive), sourceLabel: text.optional(), available: z.boolean(), issue: text.optional(),
}).refine((entry) => entry.pages.length > 0 || !!entry.sourceLabel, '资料活动缺少原页或日期段落定位')) })

const materialLessonSchema = z.object({
  id: text, version: positive, title: text, level, weekIds: z.array(positive), minutes: positive, outcome: text,
  source: z.object({ resourceId: text, title: text, edition: text, localPath, sha256: hash, license: text, attribution: text, url: text, documentFormat: z.enum(['pdf', 'text', 'html']).optional() }),
  audio: z.object({ url: localPath, title: text, sha256: hash, expectedDurationSeconds: z.number().positive(), sourcePage: positive, transcriptPage: positive }).optional(),
  blocks: z.array(z.object({ id: text, page: positive.optional(), sourceLabel: text.optional(), textAnchor: text.max(2_000).optional(), exercise: text, provenance, title: text, text, help: text.optional() })).min(1),
  steps: z.array(z.object({ id: text, title: text, instruction: text, blockIds: z.array(text).min(1), kind: z.enum(['listen', 'read', 'questions', 'output', 'collect']),
    questions: z.array(z.object({ id: text, blockId: text, provenance, kind: z.enum(['choice', 'fill']), prompt: text, options: z.array(text).optional(), answers: z.array(text).min(1), explanation: text, evidence: text })).optional(),
  })).min(1),
  phrases: z.array(z.object({ id: text, blockId: text, term: text, meaning: text, example: text, recallPrompt: text, register: z.enum(['formal', 'neutral', 'informal']) })),
  output: z.object({ prompt: text, minimumLines: positive, support: text, label: text.optional(), placeholder: text.optional() }),
}).superRefine((lesson, context) => {
  const issue = (message: string) => context.addIssue({ code: 'custom', message })
  const blocks = new Set(lesson.blocks.map((block) => block.id))
  const textSource = lesson.source.documentFormat === 'text' || lesson.source.documentFormat === 'html'
  for (const block of lesson.blocks) {
    if (textSource ? block.page !== undefined || !block.sourceLabel || !block.textAnchor
      : block.page === undefined || block.textAnchor !== undefined) issue('资料原段的定位类型与原文件格式不一致')
  }
  const questions = lesson.steps.flatMap((step) => step.questions ?? [])
  for (const ids of [lesson.blocks.map((block) => block.id), lesson.steps.map((step) => step.id), questions.map((question) => question.id), lesson.phrases.map((phrase) => phrase.id)]) {
    if (new Set(ids).size !== ids.length) issue('教材活动存在重复身份')
  }
  for (const step of lesson.steps) {
    if (step.blockIds.some((id) => !blocks.has(id))) issue('活动缺少原文定位')
    if (step.kind === 'listen' && !lesson.audio) issue('听力活动缺少原版音轨')
    if (step.kind === 'questions' && !step.questions?.length) issue('作答阶段缺少题目')
    for (const question of step.questions ?? []) {
      if (!blocks.has(question.blockId) || !step.blockIds.includes(question.blockId)) issue('题目缺少依据段落')
      if (!lesson.blocks.find((block) => block.id === question.blockId)?.text.includes(question.evidence)) issue('题目证据不在所指原文中')
      if (question.kind === 'choice' && (!question.options || new Set(question.options).size !== question.options.length || question.options.length < 2
        || question.answers.some((answer) => !question.options?.includes(answer)))) issue('题目选项与答案不一致')
    }
  }
  if (lesson.phrases.some((phrase) => !blocks.has(phrase.blockId))) issue('表达缺少出处')
})

export function parsePrivateMaterialLesson(value: unknown, requestedId: string): MaterialLesson {
  const parsed = materialLessonSchema.safeParse(value)
  if (!parsed.success || parsed.data.id !== requestedId) throw new Error('本机教材活动格式异常，暂时无法开始。请检查资料后重试。')
  return parsed.data
}
