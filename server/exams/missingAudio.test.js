import { expect, test } from 'vitest'
import { canPractice, missingAudio } from './content.mjs'

// An invented paper: listening section with and without a playable track.
const paper = (audio) => ({ id: 'delf-x1-sujet-demo-tp', title: 'Sujet inventé', level: 'A2', audience: 'tp', sourceRef: { kind: 'exam', id: 'demo', label: 'Inventé' },
  candidatePages: [], sections: { co: { code: 'co', practice: true, pages: [{ image: 'pages/a.png' }], rubricPages: [], audio, total: 25, autoCount: 1, autoPoints: 1,
    totalsVerified: true, scoreVerified: true, autoEligible: true, reasons: [], note: null, exercises: [{ number: '1', total: 25, scoreVerified: true, autoEligible: true,
      items: [{ itemId: 'i1', number: '1', type: 'choice', points: 1, auto: true, options: ['a', 'b'], answer: 'a' }] }] } } })

test('a listening section without a playable track is browse-only and says so', () => {
  expect(canPractice(paper([]), 'co')).toBe(false)
  expect(canPractice(paper([{ id: 'x', file: 'x.mp3' }]), 'co')).toBe(false)
  expect(missingAudio(paper([]).sections.co)).toBe(true)
  expect(canPractice(paper([{ id: 'x', file: 'x.mp3', path: 'media/x.mp3', integral: true }]), 'co')).toBe(true)
  expect(missingAudio(paper([{ id: 'x', path: 'media/x.mp3' }]).sections.co)).toBe(false)
})
