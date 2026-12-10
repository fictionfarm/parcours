import { exampleId, type Example, type ExampleEvent, type ExampleStyle } from '@/learn/examples.mjs'
import { examplesApi, translateServices } from '../api'
import type { SelectionPayload } from '../reading/selection'
import type { TranslateServices } from '../reading/SelectionTranslate'

export function exampleEvent(example: Pick<Example, 'exampleId' | 'sourceRef'>, type: ExampleEvent['type'], details: Partial<ExampleEvent> = {}): ExampleEvent {
  return { type, exampleId: example.exampleId, itemId: example.exampleId, sourceRef: example.sourceRef,
    at: new Date().toISOString(), sessionId: `ex-${crypto.randomUUID()}`, ...details }
}
const translating = new Map<string, Promise<void>>()
export function translateExample(example: Pick<Example, 'exampleId' | 'sourceRef' | 'text' | 'anchor'>, services: TranslateServices = translateServices()): Promise<void> {
  const key = `${example.exampleId}:${example.text}`
  const active = translating.get(key)
  if (active) return active
  const pending = services.translate({ selection: example.text, context: example.anchor, mode: 'sentence' }).then(async (result) => {
    if (!result.translationZh) throw new Error('没有收到整句译文，请重试。')
    await examplesApi.add(exampleEvent(example, 'translate', { text: example.text, translationZh: result.translationZh }))
  }).finally(() => translating.delete(key))
  translating.set(key, pending)
  return pending
}
export async function collectExample(payload: SelectionPayload, text: string, style: ExampleStyle) {
  const id = await exampleId(payload.sourceRef, payload.text)
  const example = { exampleId: id, sourceRef: payload.sourceRef, text, anchor: payload.text }
  await examplesApi.add(exampleEvent(example, 'collect', { text, anchor: example.anchor, style }))
  return example
}

export function toggleExampleFavorite(example: Example) {
  return examplesApi.add(exampleEvent(example, example.favorite ? 'unfavorite' : 'favorite'))
}
