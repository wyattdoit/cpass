import manifestJson from '../../public/content/releases/32cd5e6772657a09fae5bfdeff4be9041b47d3b0828626bb8fc34f5d65c655f5/manifest.json'
import bankJson from '../../public/content/releases/32cd5e6772657a09fae5bfdeff4be9041b47d3b0828626bb8fc34f5d65c655f5/bank.json'

export const contentManifest = manifestJson
export const contentBank = bankJson

export const contentQuestionId = String((bankJson as { questions: { question: { id: string } }[] }).questions[0]!.question.id)
export const accountingQuestionId = String(
  (bankJson as { questions: { question: { id: string; subject_id: string } }[] }).questions
    .find((record) => record.question.subject_id === 'accounting')!
    .question.id,
)