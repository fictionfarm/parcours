// Shape-only validation shared by model results and append-only learning records.
const string = (value) => typeof value === 'string' && value.length <= 6000
export function validDebateStructure(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && typeof value.position === 'boolean' && string(value.positionFr)
    && Array.isArray(value.arguments) && value.arguments.every((entry) => entry && string(entry.summaryZh) && string(entry.evidenceFr) && typeof entry.hasExample === 'boolean')
    && typeof value.conclusion === 'boolean'
    && Array.isArray(value.connecteurs) && value.connecteurs.every(string) && string(value.adviceZh)
}
export function copyDebateStructure(value) {
  return { position: value.position, positionFr: value.positionFr,
    arguments: value.arguments.map(({ summaryZh, evidenceFr, hasExample }) => ({ summaryZh, evidenceFr, hasExample })),
    conclusion: value.conclusion, connecteurs: [...value.connecteurs], adviceZh: value.adviceZh }
}
