import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Menu, MenuItem } from '../ai/Menu'
import { Cover } from '../ui/Cover'
import { Segmented } from '../ui/Segmented'
import { catalogApi, monogram, type CatalogItem } from '../learn/catalog'
import type { BookKind, ProcessStage } from '../learn/uploadedBooks'
import { MAX_META, tidy, type ItemActions } from './libraryActions'
import { useGenerationService } from '../learn/generationService'
import { CodexRetired } from '../ai/CodexRetired'
import '../ai/ai.css'
import './library7.css'

/* The pieces a 书库 row and a 书库 item page share: the cover, the ••• menu and the panel each menu
   action opens in place (two steps for anything sent to a model, the edit form, the delete question). */

const STAGES: Record<ProcessStage, string> = { sending: '发送中', retrying: '重写', resending: '返回无效，再发一次', checking: '检查', cached: '用缓存', failed: '一批没通过', saving: '保存' }
const KINDS: readonly (readonly [BookKind, string])[] = [['magazine', '杂志'], ['literature', '文学'], ['textbook', '课本']]

/** The drawn cover first; the image replaces it once loaded, and a missing image keeps the drawing. */
export function CatalogCover({ item, size }: { item: CatalogItem; size: 'row' | 'head' }) {
  const [loaded, setLoaded] = useState(false)
  const magazine = item.segment === 'magazine'
  return <span className="lib-cover" data-size={size} data-loaded={loaded || undefined}>
    <Cover id={item.id} title={item.title} kind={magazine ? 'magazine' : 'book'} monogram={size === 'row' ? monogram(item.title) || undefined : undefined} line={magazine ? item.info.find((piece) => piece.startsWith('N°')) : item.author || undefined} />
    {item.cover && <img src={catalogApi.coverUrl(item.id)} alt="" loading="lazy" decoding="async" onLoad={() => setLoaded(true)} onError={() => setLoaded(false)} />}
  </span>
}

/** ••• at the end of a row or the item's header; only the actions this item allows. */
export function ItemMenu({ item, actions }: { item: CatalogItem; actions: ItemActions }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  // When the panel an action opened closes, focus goes back to •••.
  const had = useRef(false)
  useEffect(() => {
    if (actions.panel) had.current = true
    else if (had.current) { had.current = false; root.current?.querySelector('button')?.focus({ preventScroll: true }) }
  }, [actions.panel])
  if (!actions.entries.length) return null
  return <div className="lib-menu" ref={root}>
    <Menu label={`《${item.title}》的操作`} align="end" open={open} onOpenChange={setOpen}
      buttonLabel={<><span aria-hidden="true">•••</span><span className="sr-only">《{item.title}》的操作</span></>}>
      {actions.entries.map((entry) => <MenuItem key={entry.key} disabled={entry.disabled} danger={entry.danger}
        onSelect={() => { setOpen(false); entry.run() }}>{entry.label}</MenuItem>)}
    </Menu>
  </div>
}

/** What a menu action opened, under the row (or the item's header). */
export function ItemPanel({ item, actions }: { item: CatalogItem; actions: ItemActions }) {
  const { panel } = actions
  const first = useRef<HTMLButtonElement>(null), title = useRef<HTMLInputElement>(null)
  // 整理 and 补全作者 use the service saved in 设置; Codex, chosen before, is no longer offered and nothing is sent to it.
  const retired = useGenerationService() === 'codex'
  const step = panel?.mode === 'organise' || panel?.mode === 'authors' ? panel.state.step : undefined
  useEffect(() => {
    if (panel?.mode === 'edit') title.current?.focus()
    else if (panel?.mode === 'delete' || step === 'confirm' || step === 'done' || panel?.mode === 'error') first.current?.focus()
    // Focus moves when a panel opens or changes step, not on every progress event.
  }, [panel?.mode, step])
  if (!panel) return null
  const cancel = <button type="button" className="btn3 quiet" onClick={actions.close}>取消</button>
  const dismiss = (text = '关闭') => <button ref={first} type="button" className="btn3 quiet" onClick={actions.close}>{text}</button>

  if (panel.mode === 'delete') return <div className="lib-panel" role="group" aria-label={`删除《${item.title}》`}>
    <p className="lib-panel-text" role="alert">删除《<span lang="fr">{item.title}</span>》？可在「最近删除」恢复{panel.error ? ` · ${panel.error}` : ''}</p>
    <div className="lib-panel-actions">
      <button ref={first} type="button" className="btn3 primary" disabled={panel.busy} onClick={actions.remove}>{panel.busy ? '正在删除…' : '删除'}</button>
      <button type="button" className="btn3 quiet" disabled={panel.busy} onClick={actions.close}>取消</button>
    </div>
  </div>

  if (panel.mode === 'error') return <div className="lib-panel">
    <p className="lib-panel-text lib-error" role="alert">{panel.error}</p>
    <div className="lib-panel-actions">{dismiss()}</div>
  </div>

  if (panel.mode === 'edit') {
    const edit = panel.state, pdf = item.upload?.format === 'pdf'
    const organisedBefore = item.upload?.processing?.status === 'processed' || item.upload?.processing?.status === 'stale'
    const keys = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || edit.saving) return
      event.preventDefault(); event.stopPropagation(); actions.close()
    }
    return <form className="lib-panel lib-edit" aria-label={`编辑《${item.title}》`} onSubmit={actions.save} onKeyDown={keys}>
      <label className="lib-field is-title"><span>标题</span>
        <input ref={title} lang="fr" value={edit.title} maxLength={MAX_META} required aria-invalid={!tidy(edit.title) || undefined} disabled={edit.saving}
          onChange={(event) => actions.setEdit({ ...edit, title: event.target.value, error: undefined })} /></label>
      <label className="lib-field is-author"><span>作者</span>
        <input lang="fr" value={edit.author} maxLength={MAX_META} disabled={edit.saving}
          onChange={(event) => actions.setEdit({ ...edit, author: event.target.value, error: undefined })} /></label>
      {pdf && <div className="lib-field"><span aria-hidden="true">类型</span>
        <Segmented label="类型" items={KINDS} value={edit.kind} onChange={(next) => { if (!edit.saving) actions.setEdit({ ...edit, kind: next, error: undefined }) }} /></div>}
      <div className="lib-panel-actions">
        <button type="submit" className="btn3 primary" disabled={edit.saving || !tidy(edit.title)}>{edit.saving ? '正在保存…' : '保存'}</button>
        <button type="button" className="btn3 quiet" disabled={edit.saving} onClick={actions.close}>取消</button>
      </div>
      {!tidy(edit.title) && <p className="lib-edit-note">标题不能为空。</p>}
      {item.source === 'bundled' && <p className="lib-edit-note">只改这台 Mac 上的显示；作者留空恢复原来的。</p>}
      {organisedBefore && edit.kind !== item.segment && <p className="lib-edit-note" role="status">改类型后需要重新整理</p>}
      {edit.error && <p className="lib-edit-note lib-error" role="alert">{edit.error}</p>}
    </form>
  }

  if (panel.mode === 'organise') {
    const state = panel.state
    return <div className="lib-panel" role="group" aria-label="AI 整理">
      {state.step === 'preview' && <><p className="lib-panel-text" role="status">正在算会发送什么…</p><div className="lib-panel-actions">{cancel}</div></>}
      {state.step === 'confirm' && (retired ? <><CodexRetired then="可以整理" /><div className="lib-panel-actions">{dismiss()}</div></>
        : <><p className="lib-panel-text">{state.sends.text}</p><div className="lib-panel-actions">
        <button ref={first} type="button" className="btn3 primary" onClick={actions.sendOrganise}>发送并整理</button>{cancel}</div></>)}
      {state.step === 'running' && <><p className="lib-panel-text" role="status">{state.stage ? STAGES[state.stage] : '发送中'}{state.calls ? state.done !== undefined ? ` · 已完成 ${state.done}/${state.calls} 批` : ` · 第 ${state.call ?? 1}/${state.calls} 次` : ''}</p>
        <div className="lib-panel-actions">{cancel}</div></>}
      {state.step === 'failed' && <><p className="lib-panel-text lib-error" role="alert">{state.error}</p><div className="lib-panel-actions">{dismiss()}</div></>}
    </div>
  }

  const state = panel.state
  return <div className="lib-panel" role="group" aria-label="补全作者">
    {state.step === 'preview' && <><p className="lib-panel-text" role="status">正在算要补哪些文章…</p><div className="lib-panel-actions">{cancel}</div></>}
    {state.step === 'confirm' && (state.sends.articles === 0
      ? <><p className="lib-panel-text">{state.sends.text || '这一期没有要补作者的文章。'}</p><div className="lib-panel-actions">{dismiss()}</div></>
      : retired ? <><CodexRetired then="可以补全作者" /><div className="lib-panel-actions">{dismiss()}</div></>
      : <><p className="lib-panel-text">{state.sends.text}</p><div className="lib-panel-actions">
        <button ref={first} type="button" className="btn3 primary" onClick={() => actions.sendAuthors(state.sends.calls)}>发送并补全</button>{cancel}</div></>)}
    {state.step === 'running' && <><p className="lib-panel-text" role="status">补全作者 · 已完成 {state.done}/{state.calls} 批</p>
      <div className="lib-panel-actions"><button type="button" className="btn3 quiet" onClick={actions.stopAuthors}>停止</button></div></>}
    {state.step === 'done' && <><p className="lib-panel-text" role="status">补上了 {state.filled}/{state.total} 篇的作者</p><div className="lib-panel-actions">{dismiss('好')}</div></>}
    {state.step === 'failed' && <><p className="lib-panel-text lib-error" role="alert">{state.error}</p><div className="lib-panel-actions">{dismiss()}</div></>}
  </div>
}
