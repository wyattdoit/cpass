import { describe, expect, it } from 'vitest'

import { UuidSchema } from '@/domain/primitives.ts'
import { studyCases } from '@/features/cases/case-content.ts'

describe('revenue recognition cases', () => {
  it('publishes three stable cases with distinct guided, transfer and revisit exercises', () => {
    expect(new Set(studyCases.map(({ id }) => id)).size).toBe(3)
    expect(new Set(studyCases.map(({ slug }) => slug)).size).toBe(3)
    for (const lesson of studyCases) {
      expect(UuidSchema.safeParse(lesson.id).success).toBe(true)
      expect(lesson.slug).toMatch(/^[a-z]+(?:-[a-z]+)*$/)
      expect(lesson.version).toBeGreaterThan(0)
      expect(new URL(lesson.source.href).hostname).toBe('kjs.mof.gov.cn')
      expect(lesson.exercises).toHaveLength(3)
      expect(new Set(lesson.exercises.map(({ title }) => title)).size).toBe(3)
      for (const exercise of lesson.exercises) {
        expect(exercise.facts.length).toBeGreaterThanOrEqual(2)
        expect(exercise.modelAnswer).toHaveLength(3)
        expect(exercise.steps).toHaveLength(2)
        expect(exercise.steps[0].correct.length).toBeGreaterThan(1)
        expect(exercise.steps[1].correct).toHaveLength(1)
        for (const step of exercise.steps) {
          const ids = new Set(step.options.map(({ id }) => id))
          expect(ids.size).toBe(step.options.length)
          expect(step.correct.length).toBeLessThan(ids.size)
          for (const option of step.options) {
            expect(option.id).toMatch(/^[a-z0-9_]{1,32}$/)
            expect(option.explanation.trim()).not.toBe('')
          }
          for (const id of step.correct) expect(ids.has(id)).toBe(true)
        }
      }
    }
  })
})
