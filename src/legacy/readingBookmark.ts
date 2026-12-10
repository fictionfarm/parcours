/** Restore the old article's saved screen only when that article is selected. */
export function restoreReadingScreen(activeId: string, preference?: { cahiersCurrentArticleId?: string; cahiersCurrentSpread?: number } | null, validRequestedArticle?: string, requestedScreen = 0) {
  return validRequestedArticle === activeId ? requestedScreen : Math.max(0, preference?.cahiersCurrentArticleId === activeId ? (preference.cahiersCurrentSpread ?? 0) : 0)
}
