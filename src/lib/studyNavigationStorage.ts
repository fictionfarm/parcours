/** Discard transient UI from the previous archive after a successful replacement. */
export function clearStudyNavigationState() {
  try {
    const keys = Object.keys(sessionStorage).filter(
      (key) =>
        key.startsWith("parcours.vocabulary.ui.") ||
        key.startsWith("parcours.reading.open.") ||
        key.startsWith("parcours.listening.") ||
        key.startsWith("parcours.writing.draft.") ||
        key.startsWith("parcours.lesson.ui.") ||
        key.startsWith("parcours.practice."),
    );
    keys.forEach((key) => sessionStorage.removeItem(key));
  } catch {
    /* The database remains usable when browser storage is unavailable. */
  }
}
