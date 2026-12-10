import { useState } from 'react'
import type { AiChoice } from './api'
import { Menu, MenuItem, MenuLabel, MenuSeparator } from './Menu'
import { modelLabel, serviceName, type AiModels } from './models'
import { SettingsLink } from '../shell/settingsLink'

/** « 服务 › 模型 » on the right of the bar: available services only, their models grouped under them. */
export function ModelPicker({ state, onChoose }: { state: AiModels; onChoose: (choice: AiChoice) => void }) {
  const [open, setOpen] = useState(false)
  const { catalog, models, choice } = state
  if (catalog && !catalog.services.some((entry) => entry.available)) return <p className="ai-no-model">
    没有可用的 AI 服务 · <SettingsLink>设置 › AI 服务</SettingsLink>
  </p>
  if (state.error) return <p className="ai-no-model" role="alert">{state.error}</p>
  const shown = choice ? `${serviceName(catalog, choice.service)} › ${modelLabel(models, choice.service, choice.model)}` : state.loading ? '正在读取模型…' : '选择模型'
  return <Menu label="模型" buttonLabel={<span className="ai-menu-value" data-unusable={!state.usable && !state.loading ? '' : undefined}>{shown}</span>}
    open={open} onOpenChange={setOpen} align="start" disabled={!catalog}>
    {catalog?.services.filter((entry) => entry.available).map(({ service, name }, index) => {
      const list = models[service]
      return <div key={service} role="group" aria-label={name}>
        {index > 0 && <MenuSeparator />}
        <MenuLabel>{name}</MenuLabel>
        {!list && <p className="ai-menu-note">正在读取…</p>}
        {list?.error && <p className="ai-menu-note is-error">{list.error}</p>}
        {list?.models?.map((model) => <MenuItem key={model.id} checked={choice?.service === service && choice.model === model.id}
          onSelect={() => { setOpen(false); onChoose({ service, model: model.id }) }}>{model.label || model.id}</MenuItem>)}
        {list && !list.error && !list.models?.length && <p className="ai-menu-note">没有可用的模型</p>}
      </div>
    })}
    {/* Not choosable, only why they are missing. */}
    {catalog?.services.some((entry) => !entry.available) && <><MenuSeparator />
      {catalog.services.filter((entry) => !entry.available).map(({ service, name, reason }) => <p key={service} className="ai-menu-note">{name} 不可用{reason ? `：${reason}` : ''}</p>)}</>}
  </Menu>
}
