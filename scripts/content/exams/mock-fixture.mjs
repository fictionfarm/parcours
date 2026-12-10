// Authored metadata only. No real sample papers or textbook content.
export const mockFixtureId = 'delf-a1-mock-fixture'
export function mockFixtureManifest(id = mockFixtureId, level = 'A1') {
  const page = { file: 'invented.pdf', number: 1, image: 'pages/invented.png' }
  const sections = Object.fromEntries(['co', 'ce', 'pe', 'po'].map((code) => [code, {
    code, total: 25, totalsVerified: true, scoreVerified: true, autoEligible: true, autoCount: 1, autoPoints: 10,
    practice: ['co', 'ce'].includes(code), pages: [page], pagesLocated: true, rubricPages: [], answerPages: [page], transcriptPages: [], reasons: [],
    durationMinutes: 1, preparationMinutes: code === 'po' ? 0.5 : undefined,
    audio: code === 'co' ? [{ id: 'invented-audio', path: 'media/invented.mp3', integral: true }] : [],
    exercises: ['co', 'ce'].includes(code) ? [{ number: '1', total: 25, scoreVerified: true, autoEligible: true, page, items: [
      { itemId: `${code}-choice`, number: '1', type: 'choice', points: 10, auto: true, answer: 'B', reference: 'B', options: ['A', 'B', 'C'] },
      { itemId: `${code}-open`, number: '2', type: 'open', points: 15, auto: false, answer: null, reference: 'Une réponse inventée.', options: [] },
    ] }] : [{ number: '1', total: 10, page, items: [] }, { number: '2', total: 15, page, items: [] }],
  }]))
  return { schemaVersion: 1, id, level, title: '自编模拟考夹具', audience: 'tp', category: 'paper', sourceRef: { kind: 'exam', id }, fingerprint: 'authored-mock-v1',
    candidatePages: [page], referencePages: [], files: [{ pages: [page] }], sections }
}
