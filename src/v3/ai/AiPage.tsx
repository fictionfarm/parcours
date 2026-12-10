import { Plus } from '@phosphor-icons/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useRecords } from '../learn/recordsContext'
import { aiApi, AiRefusal, type AiChatMessage, type AiChatSummary, type AiChoice, type AiErrorCode } from './api'
import { FileCard } from './FileCard'
import { FILE_ACCEPT } from './files'
import { ModelPicker } from './ModelPicker'
import { modelLabel, serviceName, useAiModels } from './models'
import { MessageText } from './text'
import '../pages/pages7.css'
import { ToolbarActions, ToolbarLead } from '../shell/toolbarSlots'
import './ai.css'
import './ai8.css'

/* AI (docs/tasks/ai-sidebar-design.md): talk with the model chosen in the bar, and make a new magazine
   or book readable (FileCard). One screen: the bar and the composer stay, only the messages scroll.
   Only what is typed here is sent; nothing from the learning records goes with it. */

type Message = AiChatMessage & { key: string; pending?: boolean; error?: { text: string; code?: AiErrorCode } }
const MAX_INPUT = 20_000
const INPUT_MAX_HEIGHT = 168
const CODE_NAMES: Partial<Record<AiErrorCode, string>> = { network: '网络', auth: '密钥', quota: '额度' }
let keys = 0
const keyed = (message: AiChatMessage): Message => ({ ...message, key: `m${++keys}` })
const day = (iso: string) => { const date = new Date(iso); return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) }

export function AiPage() {
  const { records, saveSettings } = useRecords()
  const models = useAiModels(records?.settings.aiChat)
  const [chat, setChat] = useState<{ id?: string; title?: string }>({})
  const [messages, setMessages] = useState<Message[]>([])
  const [loadError, setLoadError] = useState<string>()
  const [draft, setDraft] = useState('')
  const [refusal, setRefusal] = useState<string>()
  const [sending, setSending] = useState(false)
  const [saveError, setSaveError] = useState<string>()
  const [file, setFile] = useState<File>()
  const [fileBusy, setFileBusy] = useState(false)
  const [recent, setRecent] = useState<{ chats?: AiChatSummary[]; error?: string }>({})
  const [deleting, setDeleting] = useState<'ask' | 'busy'>()
  const [deleteError, setDeleteError] = useState<string>()
  const request = useRef<AbortController | undefined>(undefined)
  const input = useRef<HTMLTextAreaElement>(null), fileInput = useRef<HTMLInputElement>(null), thread = useRef<HTMLElement>(null)
  const confirmDelete = useRef<HTMLButtonElement>(null)
  useEffect(() => () => request.current?.abort(), [])

  // The composer grows with what is typed, up to a limit, then scrolls inside itself.
  useLayoutEffect(() => {
    const box = input.current
    if (!box) return
    box.style.height = 'auto'
    box.style.height = `${Math.min(box.scrollHeight, INPUT_MAX_HEIGHT)}px`
  }, [draft])
  // Follows a reply as it comes in.
  useEffect(() => { const area = thread.current; if (area) area.scrollTop = area.scrollHeight }, [messages])
  useEffect(() => { if (deleting === 'ask') confirmDelete.current?.focus() }, [deleting])
  // The list beside the conversation: read once, then kept in step with what happens here.
  useEffect(() => {
    let live = true
    aiApi.chats().then((chats) => { if (live) setRecent((current) => ({ chats: [...(current.chats ?? []).filter((entry) => !chats.some((other) => other.id === entry.id)), ...chats] })) },
      (reason: unknown) => { if (live) setRecent((current) => ({ chats: current.chats, error: reason instanceof Error ? reason.message : '近期对话没有读到。' })) })
    return () => { live = false }
  }, [])

  const choose = (choice: AiChoice) => {
    setSaveError(undefined)
    void saveSettings({ aiChat: choice }).catch((reason: unknown) => setSaveError(reason instanceof Error ? reason.message : '模型选择没有保存上。'))
  }
  const update = useCallback((key: string, change: (message: Message) => Message) =>
    setMessages((current) => current.map((message) => message.key === key ? change(message) : message)), [])

  const send = async () => {
    const text = draft.trim(), choice = models.choice
    if (!text || sending || !models.usable || !choice) return
    const controller = new AbortController()
    request.current = controller
    const mine = keyed({ role: 'user', text }), reply: Message = { ...keyed({ role: 'assistant', text: '', service: choice.service, model: choice.model }), pending: true }
    setRefusal(undefined); setSending(true); setDraft('')
    setMessages((current) => [...current, mine, reply])
    let finished = false
    try {
      await aiApi.send({ chatId: chat.id, service: choice.service, model: choice.model, message: text }, (event) => {
        if (event.type === 'start') {
          setChat({ id: event.chatId, title: event.title })
          setRecent((current) => {
            const known = current.chats?.find((entry) => entry.id === event.chatId)
            return { ...current, chats: [{ id: event.chatId, title: event.title, updatedAt: new Date().toISOString(), messageCount: (known?.messageCount ?? 0) + 2 }, ...(current.chats ?? []).filter((entry) => entry.id !== event.chatId)] }
          })
        }
        else if (event.type === 'delta') update(reply.key, (message) => ({ ...message, text: message.text + event.text }))
        else if (event.type === 'done') { finished = true; update(reply.key, (message) => ({ ...message, ...event.message, pending: false })) }
        else if (event.type === 'error') {
          finished = true
          update(reply.key, (message) => event.code === 'aborted' ? { ...message, pending: false, stopped: true } : { ...message, pending: false, error: { text: event.message, code: event.code } })
        }
      }, controller.signal)
      if (!finished && !controller.signal.aborted) update(reply.key, (message) => ({ ...message, pending: false, error: { text: '连接中断，回复没有完成。', code: 'network' } }))
    } catch (reason) {
      if (controller.signal.aborted) return
      if (reason instanceof AiRefusal && (reason.status === 400 || reason.status === 409)) {
        // Refused before sending (a model no longer listed, a missing key…): nothing was sent, the text stays.
        setMessages((current) => current.filter((message) => message.key !== mine.key && message.key !== reply.key))
        setDraft((current) => current ? `${text}\n${current}` : text)
        setRefusal(reason.message)
        requestAnimationFrame(() => input.current?.focus())
      } else update(reply.key, (message) => ({ ...message, pending: false, error: { text: reason instanceof Error ? reason.message : '没有回复。', code: 'network' } }))
    } finally {
      if (request.current === controller) request.current = undefined
      setSending(false)
    }
  }
  const stop = () => {
    const controller = request.current
    if (!controller) return
    controller.abort(); request.current = undefined
    setMessages((current) => current.map((message) => message.pending ? { ...message, pending: false, stopped: true } : message))
    setSending(false)
  }
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) { event.preventDefault(); void send() }
  }

  const startNew = () => { setChat({}); setMessages([]); setLoadError(undefined); setRefusal(undefined); setDeleting(undefined); input.current?.focus() }
  const open = async (id: string) => {
    setLoadError(undefined); setDeleting(undefined)
    try {
      const loaded = await aiApi.chat(id)
      setChat({ id: loaded.id, title: loaded.title }); setMessages(loaded.messages.map(keyed))
    } catch (reason) { setLoadError(reason instanceof Error ? reason.message : '这个对话没有读到。') }
  }
  const remove = async () => {
    if (!chat.id) return
    setDeleting('busy'); setDeleteError(undefined)
    const id = chat.id
    try { await aiApi.remove(id); setRecent((current) => ({ ...current, chats: current.chats?.filter((entry) => entry.id !== id) })); setDeleting(undefined); startNew() }
    catch (reason) { setDeleting('ask'); setDeleteError(reason instanceof Error ? reason.message : '没有删除，请重试。') }
  }

  const chooseFile = (chosen: File | undefined) => { if (fileInput.current) fileInput.current.value = ''; if (chosen) setFile(chosen) }
  const choice = models.choice
  const chosenName = choice ? `${serviceName(models.catalog, choice.service)} › ${modelLabel(models.models, choice.service, choice.model)}` : ''
  const canSend = models.usable && Boolean(draft.trim()) && !sending

  return <div className="page3 page5-fixed v8-page v8-ai ai-page">
    <h1 className="sr-only">AI</h1>
    {/* The toolbar: which model answers, what is sent, and the way to make a magazine or a book readable. */}
    <ToolbarLead><span className="v8-ai-lead">
      <ModelPicker state={models} onChoose={choose} />
      <span className="v8-ai-note">只发送本页输入，不携带学习记录</span>
      {saveError && <span className="ai-error" role="alert">{saveError}</span>}
    </span></ToolbarLead>
    <ToolbarActions><button type="button" className="btn3 small" disabled={fileBusy} onClick={() => fileInput.current?.click()}>整理新杂志 / 书…</button></ToolbarActions>

    <div className="v8-ai-split">
      <nav className="v8-zone v8-ai-chats" aria-label="对话">
        <button type="button" className="btn3 primary" disabled={sending} onClick={startNew}><Plus size={12} weight="bold" aria-hidden="true" />新建对话</button>
        <p className="v8-zone-title">近期对话</p>
        {!recent.chats && !recent.error && <p className="v8-ai-none">正在读取…</p>}
        {recent.error && <p className="v8-ai-none ai-error" role="alert">{recent.error}</p>}
        {recent.chats?.length === 0 && <p className="v8-ai-none">还没有对话</p>}
        <ul>{recent.chats?.map((entry) => <li key={entry.id}>
          <button type="button" aria-current={entry.id === chat.id || undefined} disabled={sending} onClick={() => { if (entry.id !== chat.id) void open(entry.id) }}>
            <span className="ai-chat-title">{entry.title || '未命名对话'}</span>
            <small>{[day(entry.updatedAt), entry.messageCount ? `${entry.messageCount} 条消息` : ''].filter(Boolean).join(' · ')}</small>
          </button>
        </li>)}</ul>
        {chat.id && (deleting ? <div className="ai-delete" role="alertdialog" aria-label="删除对话" aria-describedby="ai-delete-question">
          <p id="ai-delete-question">删除对话「{chat.title || '这个对话'}」？{deleteError && <span className="ai-error"> · {deleteError}</span>}</p>
          <span className="row3"><button ref={confirmDelete} type="button" className="btn3 small" data-danger disabled={deleting === 'busy'} onClick={() => void remove()}>{deleting === 'busy' ? '正在删除…' : '删除'}</button>
            <button type="button" className="btn3 quiet small" disabled={deleting === 'busy'} onClick={() => { setDeleting(undefined); setDeleteError(undefined) }}>取消</button></span>
        </div> : <button type="button" className="btn3 quiet small v8-ai-remove" disabled={sending} onClick={() => { setDeleteError(undefined); setDeleting('ask') }}>删除当前对话…</button>)}
      </nav>

      <div className="v8-ai-stage">
        <section className="ai-thread" ref={thread} tabIndex={0} aria-label="对话内容" data-source-label="AI 对话">
          <div className="ai-messages">
            {loadError && <p className="ai-error" role="alert">{loadError}</p>}
            {!messages.length && !loadError && <p className="ai-empty">问一个法语问题，或把 PDF / EPUB 整理成书库里的杂志或书。</p>}
            {messages.map((message) => message.role === 'user'
              ? <div key={message.key} className="ai-msg is-user"><MessageText text={message.text} /></div>
              : <div key={message.key} className="ai-msg is-reply" aria-busy={message.pending || undefined}>
                {message.text ? <MessageText text={message.text} /> : message.pending ? <p className="ai-typing">正在回复…</p> : null}
                <p className="ai-msg-meta">
                  {serviceName(models.catalog, message.service)} › {modelLabel(models.models, message.service, message.model)}
                  {message.stopped && <span> · 已停止</span>}
                </p>
                {message.error && <p className="ai-error" role="alert">{CODE_NAMES[message.error.code!] ? `${CODE_NAMES[message.error.code!]}：` : ''}{message.error.text}</p>}
              </div>)}
          </div>
        </section>

        <div className="ai-composer">
          {file && <FileCard key={`${file.name}-${file.size}-${file.lastModified}`} file={file} choice={choice} usable={models.usable}
            checkModel={models.catalog?.checkModel} modelName={chosenName || '选中的模型'} onClose={() => setFile(undefined)} onBusy={setFileBusy} />}
          {refusal && <p className="ai-refusal" role="alert">{refusal}</p>}
          {!models.usable && models.reason && !models.loading && <p className="ai-composer-note">{models.reason}</p>}
          <div className="ai-input">
            <button type="button" className="ai-icon-button" aria-label="添加文件（PDF 或 EPUB）" title="添加文件（PDF 或 EPUB）" disabled={fileBusy} onClick={() => fileInput.current?.click()}>
              <Plus size={16} weight="bold" aria-hidden="true" /></button>
            <input ref={fileInput} type="file" className="sr-only" accept={FILE_ACCEPT} tabIndex={-1} aria-label="选择要做成杂志或书的文件（PDF 或 EPUB）"
              onChange={(event) => chooseFile(event.target.files?.[0])} />
            <textarea ref={input} className="v8-plain" rows={1} value={draft} maxLength={MAX_INPUT} aria-label="消息" placeholder={models.usable ? '问点什么，⌘↩ 发送' : models.loading ? '正在读取模型…' : '没有可用的模型'}
              disabled={!models.usable && !models.loading} onChange={(event) => { setDraft(event.target.value); if (refusal) setRefusal(undefined) }} onKeyDown={keyDown} />
            {sending
              ? <button type="button" className="btn3" title="停止" onClick={stop}>停止</button>
              : <button type="button" className="btn3 primary" title="发送（⌘↩）" disabled={!canSend} onClick={() => void send()}>发送</button>}
          </div>
        </div>
      </div>
    </div>
  </div>
}
