import { db } from '@/db/db'
import { isDue } from '@/lib/dates'
import { resolveErrorRetestContext, referenceErrorRetestGrading } from '@/lib/errorRetestContext'
import { recordErrorRetest } from '@/lib/learningEvidence'

/** Keep old error-log drafts and round bindings when applying a separate recall. */
export async function reconcileVocabularyRecallErrors(entryId: string, answer: string, today: string) {
  let retainedErrors = 0
  const pendingErrors = await db.errors.where('sourceId').equals(entryId)
    .filter((entry) => entry.sourceType === 'vocabulary' && entry.status === 'pending' && isDue(entry.nextRetestDate, today))
    .toArray()
  for (const pending of pendingErrors) {
    // An answer already being handled in the error log belongs to that
    // retest; a separate vocabulary recall must not overwrite it.
    if (pending.retestDraft) { retainedErrors += 1; continue }
    const context = await resolveErrorRetestContext(pending)
    const grading = referenceErrorRetestGrading(context, answer)
    if (grading?.verdict !== 'correct') { retainedErrors += 1; continue }
    await recordErrorRetest(pending, {
      answer,
      grading,
      contextBinding: context.binding,
      submissionId: context.roundKey,
    })
  }
  return retainedErrors
}
