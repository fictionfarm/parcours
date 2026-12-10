/** Unit approval and answer verification are independent. An omit always wins. */
export function verifiedAcfle(item) {
  if (item.review?.decision === 'omit') return false
  if (item.review) return item.review.reviewedBy === 'Claude'
    && Number.isFinite(Date.parse(item.review.reviewedAt))
    && ['agree', 'correct'].includes(item.review.decision)
  return item.blindCheck?.status === 'agree'
}
