/* The AI page's services and models (GET /api/ai/models) and the choice in use. */
import { useEffect, useState } from 'react'
import { aiApi, SERVICE_NAMES, type AiCatalog, type AiChoice, type AiModel, type AiService } from './api'

type ModelState = { models?: AiModel[]; error?: string }
export interface AiModels {
  catalog?: AiCatalog
  error?: string
  models: Partial<Record<AiService, ModelState>>
  /** What is shown and used: the saved choice, else the first available service's first model (not written back). */
  choice?: AiChoice
  /** Set when `choice` can be sent to: its service is available and lists the model. */
  usable: boolean
  /** Why `choice` cannot be used now (or why there is nothing to choose). */
  reason?: string
  loading: boolean
}

export const serviceName = (catalog: AiCatalog | undefined, service?: string) =>
  catalog?.services.find((entry) => entry.service === service)?.name ?? SERVICE_NAMES[service as AiService] ?? service ?? 'AI'
export const modelLabel = (models: AiModels['models'], service?: string, model?: string) =>
  models[service as AiService]?.models?.find((entry) => entry.id === model)?.label || model || ''

/** GET /api/ai/models, then each available service's models. Nothing is guessed: a list that cannot be read says why. */
export function useAiModels(saved: AiChoice | undefined): AiModels {
  const [catalog, setCatalog] = useState<AiCatalog>()
  const [error, setError] = useState<string>()
  const [models, setModels] = useState<AiModels['models']>({})
  useEffect(() => {
    const controller = new AbortController()
    aiApi.catalog(controller.signal).then((result) => {
      if (controller.signal.aborted) return
      // Codex (the ChatGPT subscription path) is no longer offered: it is neither listed nor asked for its models.
      const offered = { ...result, services: result.services.filter((entry) => entry.service !== 'codex') }
      setCatalog(offered)
      for (const { service, available } of offered.services) {
        if (!available) continue
        aiApi.models(service, controller.signal)
          .then((list) => { if (!controller.signal.aborted) setModels((current) => ({ ...current, [service]: list.error ? { models: list.models ?? [], error: list.error } : { models: list.models } })) })
          .catch((reason: unknown) => { if (!controller.signal.aborted) setModels((current) => ({ ...current, [service]: { error: reason instanceof Error ? reason.message : '模型列表没有读到。' } })) })
      }
    }).catch((reason: unknown) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '本机服务没有响应。') })
    return () => controller.abort()
  }, [])
  const available = catalog?.services.filter((entry) => entry.available) ?? []
  const loading = !error && (!catalog || available.some(({ service }) => !models[service]))
  const fallback = available.map(({ service }) => ({ service, model: models[service]?.models?.[0]?.id })).find((entry) => entry.model) as AiChoice | undefined
  // A profile that chose Codex before is asked to choose again; nothing is chosen in its place.
  const retired = saved?.service === 'codex'
  const choice = retired ? undefined : saved ?? fallback
  let reason: string | undefined
  if (error) reason = error
  else if (retired) reason = '以前选的 Codex 不再提供，请在工具栏里重选一个模型。'
  else if (catalog && !available.length) reason = '没有可用的 AI 服务'
  else if (choice && catalog) {
    const status = catalog.services.find((entry) => entry.service === choice.service), list = models[choice.service]
    if (!status?.available) reason = `${serviceName(catalog, choice.service)} 现在不可用${status?.reason ? `：${status.reason}` : ''}`
    else if (list?.error) reason = list.error
    else if (list?.models && !list.models.some((entry) => entry.id === choice.model)) reason = `${serviceName(catalog, choice.service)} 的模型列表里没有 ${choice.model}`
  } else if (!loading && !choice) reason = '没有读到可用的模型'
  const usable = Boolean(choice && !reason && models[choice.service]?.models?.some((entry) => entry.id === choice.model))
  return { catalog, error, models, choice, usable, reason, loading }
}
