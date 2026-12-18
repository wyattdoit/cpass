import type { QuestionType } from './content.ts'
import { QUESTION_TYPES } from './primitives.ts'

// 显示顺序可以调整，存档位置始终指向原题。
export function sessionOrder(mode: 'practice' | 'exam', types: readonly QuestionType[]) {
  const items = types.map((type, position) => ({ type, position }))
  if (mode === 'exam') return items
  return items.sort((a, b) => QUESTION_TYPES.indexOf(a.type) - QUESTION_TYPES.indexOf(b.type))
}
