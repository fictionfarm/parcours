import { OutboxNotice } from './learn/OutboxNotice'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { HashRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { ContextMenuProvider } from './ui/ContextMenuProvider'
import { SelectionTranslate } from './reading/SelectionTranslate'
import { translateServices } from './api'
import { RecordsProvider } from './learn/records'
import { useRecords } from './learn/recordsContext'
import { installQuitHandler } from './shell/quitFallback'
import { Sidebar } from './shell/Sidebar'
import { COLLAPSE_KEY, readPreference, savePreference, sidebarCollapsed } from './shell/progress'
import { Topbar } from './shell/Topbar'
import { PageStage } from './shell/PageStage'
import { placeOf } from './shell/pageMotion'
import { groupOf, lastTab, navigationFor, parentFor } from './shell/navigation'
import { ToolbarContext, type ToolbarNodes } from './shell/toolbarContext'
import { OpenSettingsContext } from './shell/settingsContext'
import { StepProvider } from './shell/StepProvider'
import { PlayerProvider } from './shell/PlayerProvider'
import { TodayPlanProvider } from './shell/TodayPlanProvider'
import { useTodayPlan } from './learn/useTodayPlan'
import { TodayPage } from './pages/Today'
import { SessionPage } from './pages/Session'
import { PracticeFluencyPage, PracticeOutputPage, PracticePage } from './pages/Practice'
import { TasksPage } from './tasks/Tasks'
import { ShelfPage } from './pages/ShelfPage'
import { ReaderPage } from './pages/Reader'
import { MeArchivePage, MePage } from './pages/Me'
import { ExamplesPage } from './examples/Examples'
import { BookContents } from './textbook/Textbooks'
import { BookLayout } from './textbook/BookLayout'
import { TextbookReader } from './textbook/Reader'
import { SettingsSheet } from './shell/SettingsSheet'
import { FluencyPage } from './pages/Fluency'
import { LiteratureReaderPage } from './pages/LiteratureReader'
import { BooksPage } from './pages/BookLibrary'
import { ImportedTextbookContentsPage, ImportedTextbookPage, LegacyImportedPageRedirect } from './pages/ImportedBook'
import { ImportedMagazinePage } from './pages/ImportedMagazine'
import { WritingPage } from './pages/Writing'
import { SpeakingPage } from './pages/Speaking'
import { RetellPage } from './pages/Retell'
import { ListeningDraftsContext, type ListeningDraft } from './listening/session'
import { ListeningPage } from './pages/Listening'
import { createReadingLookups, ReadingLookupsContext } from './learn/readingLookups'
import { WordsPage } from './pages/Words'
import { VerbPage, VerbsPage } from './pages/Verbs'
import { TensesPage } from './pages/Tenses'
import { ExamsPage } from './exams/Exams'
import { ExamPracticePage } from './exams/ExamPractice'
import { MockExamPage } from './exams/MockExam'
import { EditoBookPage } from './edito/EditoBook'
import { EditoDictationPage } from './edito/EditoDictation'
import { SHELL_SELECTION_SKIP } from './edito/noModel'
import { AiPage } from './ai/AiPage'
import './app3.css'
import './ui/ui.css'
import './words/words.css'
import './examples/examples.css'
import './textbook/textbook.css'
import './shell/shell.css'
import './ui/foundation.css'
import './exams/exams.css'
import './pages/session.css'
import './words/library.css'
import './pages/pages5.css'
import './ui/v8.css'

declare global {
  interface Window {
    __parcoursPrepareToQuit?: () => Promise<{ status: 'saved' } | { status: 'failed'; stage: 'draft' | 'mirror' }>
    __parcoursCancelQuit?: () => void
  }
}

/** The Mac app asks before quitting; also flush the current free-reading visit. */
function QuitHook() {
  const { flush } = useRecords()
  useEffect(() => {
    // Replaces the first-run guide's stand-in (quitFallback) and puts it back on unmount.
    return installQuitHandler(async () => ((await flush()) ? { status: 'saved' } : { status: 'failed', stage: 'draft' }), () => undefined)
  }, [flush])
  return null
}

function Shell() {
  const { readingSaveError, retryReading, mainlineSaveError, syncMainline, outboxState, retryRecords, discardRejectedRecords } = useRecords()
  const location = useLocation()
  const main = useRef<HTMLElement>(null)
  const lookups = useMemo(() => createReadingLookups(), [])
  const services = useMemo(() => translateServices(lookups.start), [lookups])
  const [preference, setPreference] = useState(() => readPreference(COLLAPSE_KEY))
  const [width, setWidth] = useState(() => window.innerWidth)
  useEffect(() => {
    const resize = () => setWidth(window.innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const collapsed = sidebarCollapsed(preference, width, location.pathname)
  const toggle = () => { const next = String(!collapsed); setPreference(next); savePreference(COLLAPSE_KEY, next) }
  // The toolbar's two slots, filled by the page through ToolbarLead and ToolbarActions.
  const [toolbar, setToolbar] = useState<ToolbarNodes>({ lead: null, actions: null })
  const slots = useMemo(() => ({
    lead: (node: HTMLElement | null) => setToolbar((current) => current.lead === node ? current : { ...current, lead: node }),
    actions: (node: HTMLElement | null) => setToolbar((current) => current.actions === node ? current : { ...current, actions: node }),
  }), [])
  // Where a sideways swipe leads: back up from a deeper page, or to the tab on either side.
  const navigate = useNavigate()
  const page = navigationFor(location.pathname, location.search), parent = parentFor(location.pathname, location.search)
  const tabs = parent ? undefined : groupOf(page)?.tabs
  const tabAt = tabs?.findIndex((tab) => tab.to === page) ?? -1
  // 设置 is a sheet over the page: the gear, ⌘, or the old address (SettingsAddress) opens it.
  const [settings, setSettings] = useState(false)
  const openSettings = useCallback(() => setSettings(true), [])
  useEffect(() => { if (location.pathname !== '/settings') lastPlace = `${location.pathname}${location.search}` }, [location.pathname, location.search])
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== ',' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return
      event.preventDefault(); setSettings(true)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  const plan = useTodayPlan()
  return (
    <OpenSettingsContext.Provider value={openSettings}><div className={`app3${collapsed ? ' is-collapsed' : ''}`}>
      <a href="#main-content" className="skip-link" onClick={(event) => { event.preventDefault(); main.current?.focus() }}>跳到学习区</a>
      <Sidebar collapsed={collapsed} toggle={toggle} openSettings={openSettings} todayOpen={plan.ready && Boolean(plan.model?.primary) && !plan.model?.extra} />
      <div className="workspace">
      <Topbar slots={slots} />
      <PageStage pageKey={`${location.pathname}${location.search}`} place={placeOf(location.pathname, location.search)} tabs={Boolean(tabs)}
        before={parent?.to ?? (tabAt > 0 ? tabs?.[tabAt - 1].to : undefined)} after={tabAt >= 0 ? tabs?.[tabAt + 1]?.to : undefined} go={(to) => void navigate(to)}>
      <main id="main-content" className="main3" tabIndex={0} ref={main}>
        {mainlineSaveError && <div className="error3" role="alert">{mainlineSaveError} <button className="btn3" type="button" onClick={() => void syncMainline?.()}>重试记录核心完成</button></div>}
        <OutboxNotice state={outboxState} hideWaiting={Boolean(readingSaveError)} retry={() => void retryRecords?.()} discard={discardRejectedRecords} />
        {readingSaveError && <div className="error3 reading3-save-error" role="alert">
          <p>自己阅读的进度没有保存上：{readingSaveError}</p>
          <button type="button" className="btn3" onClick={() => void retryReading?.()}>重试保存阅读进度</button>
        </div>}
        <ToolbarContext.Provider value={toolbar}><ContextMenuProvider route={`${location.pathname}${location.search}`}><ReadingLookupsContext.Provider value={lookups}><PageRoutes /></ReadingLookupsContext.Provider>
          {/* Everywhere in main except reader bodies, which run their own tools and menus, and Édito pages, whose text never goes to a model.
              Inside the menu provider, so a French stem or sentence on a practice page has the same right-click menu as a reader's paragraph. */}
          <SelectionTranslate key={`${location.pathname}${location.search}`} root={main} services={services} skip={SHELL_SELECTION_SKIP} contextMenus />
        </ContextMenuProvider></ToolbarContext.Provider>
      </main>
      </PageStage>
      </div>
      <SettingsSheet open={settings} close={() => setSettings(false)} />
    </div></OpenSettingsContext.Provider>
  )
}

/* Where you were before an address that is not a place. */
let lastPlace = '/'
/** The old address of 设置 (#/settings: the Mac app's menu, older links). It opens the sheet and
    puts back the page you were on. */
function SettingsAddress() {
  const open = useContext(OpenSettingsContext), navigate = useNavigate()
  useEffect(() => { open?.(); void navigate(lastPlace, { replace: true }) }, [open, navigate])
  return null
}

/** 书架 has no page of its own: it opens on the tab it was last left on. */
function LibraryEntry() { return <Navigate to={lastTab('/library')} replace /> }
/** 电影手册: the shelf of issues; one issue's reader keeps its old address (?issue=). */
function CahiersTab() { return new URLSearchParams(useLocation().search).has('issue') ? <ReaderPage /> : <ShelfPage kind="cahiers" /> }

/** Every page. */
function PageRoutes() {
  return <Routes>
      <Route index element={<TodayPage />} />
      <Route path="session" element={<SessionPage />} />
      <Route path="fluency" element={<FluencyPage />} />
      <Route path="listening" element={<ListeningPage />} />
      <Route path="listening/edito/:kind/:track" element={<EditoDictationPage />} />
      <Route path="writing" element={<WritingPage />} />
      <Route path="speaking" element={<SpeakingPage />} />
      <Route path="retell" element={<RetellPage />} />
      <Route path="practice" element={<PracticePage />} />
      <Route path="practice/fluency" element={<PracticeFluencyPage />} />
      <Route path="practice/output" element={<PracticeOutputPage />} />
      <Route path="tasks" element={<TasksPage />} />
      <Route path="exams" element={<ExamsPage />} />
      <Route path="exams/:id/mock" element={<MockExamPage />} />
      <Route path="exams/:id/:section" element={<ExamPracticePage />} />
      <Route path="library" element={<LibraryEntry />} />
      <Route path="library/textbooks" element={<ShelfPage kind="textbooks" />} />
      <Route path="library/textbooks/imported/:id" element={<ImportedTextbookContentsPage />} />
      <Route path="library/textbooks/imported/:id/pages/:page" element={<ImportedTextbookPage />} />
      <Route path="library/textbooks/:id" element={<BookLayout />}>
        <Route index element={<BookContents />} />
        <Route path=":page" element={<TextbookReader />} />
      </Route>
      <Route path="library/edito/:kind" element={<EditoBookPage />} />
      <Route path="library/literature" element={<ShelfPage kind="literature" />} />
      <Route path="library/literature/:id" element={<LiteratureReaderPage />} />
      <Route path="library/cahiers" element={<CahiersTab />} />
      <Route path="library/cahiers/:articleId" element={<ReaderPage />} />
      <Route path="library/books" element={<BooksPage />} />
      <Route path="library/books/:id" element={<BooksPage />} />
      <Route path="library/books/:id/pages/:page" element={<LegacyImportedPageRedirect />} />
      <Route path="library/magazines/:articleId" element={<ImportedMagazinePage />} />
      <Route path="words" element={<WordsPage />} />
      <Route path="verbs" element={<VerbsPage />} />
      <Route path="verbs/:inf" element={<VerbPage />} />
      <Route path="tenses" element={<TensesPage />} />
      <Route path="tenses/:key" element={<TensesPage />} />
      <Route path="me" element={<MePage />} />
      <Route path="me/archive" element={<MeArchivePage />} />
      <Route path="examples" element={<ExamplesPage />} />
      <Route path="ai" element={<AiPage />} />
    <Route path="settings" element={<SettingsAddress />} />
      <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>
}

export function App() {
  const [listeningDrafts] = useState(() => new Map<string, ListeningDraft>())
  return (
    <RecordsProvider><ListeningDraftsContext.Provider value={listeningDrafts}>
      <QuitHook />
      <PlayerProvider><StepProvider><TodayPlanProvider><HashRouter>
        <Shell />
      </HashRouter></TodayPlanProvider></StepProvider></PlayerProvider>
    </ListeningDraftsContext.Provider></RecordsProvider>
  )
}
