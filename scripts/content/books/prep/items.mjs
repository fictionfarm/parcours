import { parseAnswers } from './answers.mjs'
import { questionMarker } from './questions.mjs'

// Apply presentation repairs after verification, preserving the reviewed OCR input.
export function completeOptions(item, originalAnswer = item.answer) {
  if (!['choice', 'multi'].includes(item.type)) return item
  const letters = [...item.options, ...(originalAnswer ?? '').split(','), ...(item.answer ?? '').split(',')].filter((v) => /^[A-Z]$/u.test(v))
  const maximum = Math.max(64, ...letters.map((v) => v.charCodeAt(0)))
  const options = Array.from({ length: maximum - 64 }, (_, i) => String.fromCharCode(65 + i))
  return { ...item, options, supplementedOptions: options.filter((v) => !item.options.includes(v)) }
}

export function requiresJustification(question, item) {
  if (item.type !== 'judgement') return false
  const lines = question.lines ?? []
  const firstItem = lines.findIndex((line) => question.items.some((i) => i.lineIds?.includes(line.id)))
  const parent = item.number.includes('.') ? item.number.split('.')[0] : null
  const parentStart = parent ? lines.findIndex((line) => questionMarker(line.text)?.number === parent) : -1
  const itemStart = lines.findIndex((line) => item.lineIds?.includes(line.id))
  const prompt = [question.instruction, ...lines.slice(0, Math.max(0, firstItem)).map((line) => line.text),
    ...(parentStart >= 0 ? lines.slice(parentStart, itemStart).map((line) => line.text) : []), item.text].join('\n')
  return /\bjustifi\p{L}*|\bcit(?:ant|ez|er)\s+un\s+passage/iu.test(prompt)
}

export function groupedReference(answer) {
  if (!answer) return ''
  return (answer.lines ? answer.lines.filter((line) => !line.fromHeading && line.id !== answer.headingLineId).map((line) => line.text).join('\n') : answer.text ?? '').trim()
}

export function answerCount(reference) {
  // A shared reference can explicitly enumerate several subquestions.
  const shared = /^((?:[a-z]\.\s*(?:,\s*|et\s+))+[a-z]\.)\s*/iu.exec(reference)
  if (shared) return new Set([...shared[1].matchAll(/([a-z])\./giu)].map((m) => m[1].toLowerCase())).size
  // Matching keys use slashes instead of the numbered-answer punctuation.
  if (/^\d{1,2}\s*\/\s*[a-z](?:\s*[;–—-]\s*\d{1,2}\s*\/\s*[a-z])*[.\s]*$/iu.test(reference)) {
    return new Set([...reference.matchAll(/(\d{1,2})\s*\//gu)].map((m) => m[1])).size
  }
  return parseAnswers(reference).filter((item) => !item.unnumbered).length
}

export function groupedPoints(pair) {
  return answerCount(groupedReference(pair.answer)) || pair.question.items.length || 1
}

export function activityRange(numbers) {
  const sorted = [...new Set(numbers.map(Number))].sort((a, b) => a - b), ranges = []
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i]
    while (sorted[i + 1] === sorted[i] + 1) i++
    ranges.push(start === sorted[i] ? String(start) : `${start}–${sorted[i]}`)
  }
  return `活动 ${ranges.join('、')}`
}
