const CREDIT_LABELS = /(?<!\p{L})((?:Réalisation|Scénario|Scenario|Image|Son|Montage|Musique|Décors|Costumes|Interprétation|Production|Distribution|Durée|Sortie)(?:,\s*(?:scénario|scenario|montage|image|dialogues|adaptation))*)(?!\p{L})/u

/** A film sheet with its field names set apart: « Réalisation … Image … Durée 1h27 ». */
export function FilmCredits({ text }: { text: string }) {
  const parts = text.split(CREDIT_LABELS)
  return <p className="reader-credits" lang="fr">{parts.map((part, index) => (index % 2 ? <span key={index} className="k">{part}</span> : part))}</p>
}
