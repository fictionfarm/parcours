/**
 * GET /api/listening/next: the blind-listening material to hear next.
 *
 * Asking normally records the answer: a mainline activity keeps its pick (mainline.jsonl) and the material is
 * remembered for later (listening-materials/). `preview=1` only looks: it answers what the next free pick
 * would be and writes nothing, so a page may show the episode without choosing it (今天's 电台 row). A preview
 * never resolves an activity, because resolving one is what stores its pick.
 *
 * @param {URLSearchParams} params
 * @param {{ records: { listening?: unknown[], pruning?: unknown[] }, next: Function, material: (activityId: string, next: Function) => Promise<unknown>, remember: (material: unknown) => Promise<void> }} tools
 */
export async function listeningNext(params, { records, next, material, remember }) {
  const preview = params.get('preview') === '1'
  const activityId = preview ? null : params.get('activity')
  const source = params.get('source')
  // One episode chosen by hand from a programme's list; only with its programme, never for a mainline activity.
  const episodeId = source && !activityId ? params.get('episode') || undefined : undefined
  const found = activityId ? await material(activityId, next) : await next(records.listening, source, { decisions: records.pruning, manual: Boolean(source), ...(episodeId ? { episodeId } : {}) })
  if (!preview) await remember(found)
  return found
}
