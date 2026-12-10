import { describe, expect, it } from 'vitest'
import { curriculumWeeks } from '@/data/curriculum'
import { STUDY_UNITS, studyUnitById } from '@/legacy/studyCatalog'

describe('standalone study units', () => {
  it('turns every curriculum week into a selectable grammar unit', () => {
    const grammarUnits = STUDY_UNITS.filter((unit) => unit.kind === 'grammar')
    expect(grammarUnits).toHaveLength(curriculumWeeks.length)
    expect(grammarUnits[0]).toMatchObject({
      id: 'grammar-week-1',
      level: 'diagnostic',
      weekIds: [1],
      sourceResourceIds: curriculumWeeks[0].resourceIds,
    })
    expect(grammarUnits.at(-1)).toMatchObject({ id: 'grammar-week-64', weekIds: [64] })
    expect(grammarUnits.every((unit) => unit.objectives.some((objective) => objective.includes('应用自动批改')))).toBe(true)
  })

  it('keeps public courses and private-source reading units visibly distinct', () => {
    expect(studyUnitById('course-atelier-reel')).toMatchObject({ kind: 'course', level: 'B1' })
    const editoUnit = studyUnitById('course-edito-b2-lab')
    expect(editoUnit).toMatchObject({ kind: 'course', level: 'B2' })
    expect(editoUnit?.sourceResourceIds).toContain('drive-edito-b2-student-audio')
    expect(editoUnit?.sourceResourceIds).toContain('drive-edito-b2-practice')
    expect(studyUnitById('film-cahiers')).toMatchObject({ kind: 'film', sourceResourceIds: ['drive-cahiers'] })
    expect(STUDY_UNITS.filter((unit) => unit.kind !== 'grammar')).toHaveLength(6)
  })

  it('returns no unit for an empty or unknown identifier', () => {
    expect(studyUnitById()).toBeUndefined()
    expect(studyUnitById('missing-unit')).toBeUndefined()
  })
})
