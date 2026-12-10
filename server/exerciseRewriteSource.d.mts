export function extractExerciseRewriteSource(prompt: unknown): { instruction: string; source: string } | undefined
export function unchangedRewriteIssue(question: { type?: string; prompt?: string; answer?: string; acceptableAnswers?: readonly string[] }): string | undefined
