import { readPreference, savePreference } from './progress'

export type NavigationIcon = 'today' | 'shelf' | 'listening' | 'practice' | 'me' | 'ai'
export interface NavigationTab { to: string; label: string }
export interface NavigationItem {
  to: string
  label: string
  icon: NavigationIcon
  /** The parts of this entry that sit side by side: drawn by the toolbar, never in the sidebar. */
  tabs?: NavigationTab[]
}

/* One level, six entries (Neon's structure, 2026-12-06). The sidebar says which area you are in;
   an area's parallel parts are tabs in the toolbar; anything deeper gets the toolbar's back pill.
   今天: what to do now. 书架: what you read, and the back room that keeps it. 盲听: listening.
   练习: what you choose to practise, with exams and the verb and tense references.
   我的: what has built up, with the word and sentence collections. AI stays on its own.
   设置 is a sheet over whatever page you are on, not a place. */
export const navigation: NavigationItem[] = [
  { to: '/', label: '今天', icon: 'today' },
  { to: '/library', label: '书架', icon: 'shelf', tabs: [
    { to: '/library/textbooks', label: '课本' },
    { to: '/library/literature', label: '文学' },
    { to: '/library/cahiers', label: '电影手册' },
    { to: '/library/books', label: '书库' },
  ] },
  { to: '/listening', label: '盲听', icon: 'listening' },
  { to: '/practice', label: '练习', icon: 'practice', tabs: [
    { to: '/practice', label: '语法与错题' },
    { to: '/practice/fluency', label: '流利度' },
    { to: '/practice/output', label: '写与说' },
    { to: '/tasks', label: '阶梯任务' },
    { to: '/exams', label: '考试与参考' },
  ] },
  { to: '/me', label: '我的', icon: 'me', tabs: [
    { to: '/me', label: '进步' },
    { to: '/words', label: '词汇' },
    { to: '/examples', label: '例句' },
    { to: '/me/archive', label: '档案' },
  ] },
  // Talk with a chosen model; make a new magazine or book readable (docs/tasks/ai-sidebar-design.md).
  { to: '/ai', label: 'AI', icon: 'ai' },
]

/** Where 我的 › 档案 opens on one kind of record. */
export const archiveAt = (tab: string) => `/me/archive?tab=${encodeURIComponent(tab)}`

/** Every page a route can belong to: the entries and their tabs. */
const pages = navigation.flatMap((item) => [{ to: item.to, label: item.label }, ...(item.tabs ?? [])])
function entryFor(path: string) {
  // Imported magazines are read under their own path, as issues of 电影手册.
  if (path.startsWith('/library/magazines/')) return '/library/cahiers'
  // Édito B2 sits on the 课本 shelf.
  if (path.startsWith('/library/edito/')) return '/library/textbooks'
  // The verb and tense references are kept with the exams.
  if (/^\/(verbs|tenses)(\/|$)/u.test(path)) return '/exams'
  return pages.filter(({ to }) => path === to || (to !== '/' && path.startsWith(`${to}/`)))
    .sort((a, b) => b.to.length - a.to.length)[0]?.to
}

/** The page (an entry or one of its tabs) a route belongs to. Query-driven workspaces keep their origin. */
export function navigationFor(pathname: string, search = ''): string | undefined {
  const params = new URLSearchParams(search)
  // A unit step opened from 书架 › 课本 stays on the shelf (textbook/unitStepLinks.ts).
  const shelf = shelfOrigin(params)
  if (shelf) return entryFor(shelf.split('?')[0])
  // A page opened from 今天 (a main-line task, the due chunks, the warm-up) stays on 今天.
  if (fromToday(pathname, params)) return '/'
  if (['/session', '/fluency', '/listening', '/writing', '/speaking', '/retell'].includes(pathname) && params.get('mode') === 'today' && params.get('from') !== 'practice') return '/'
  if ((pathname === '/writing' || pathname === '/speaking') && params.has('prompt')) {
    const back = params.get('back') ?? ''
    return back === '/library' || back.startsWith('/library/') ? entryFor(back.split('?')[0]) : '/practice/output'
  }
  // A saved result is a record of 档案, unless it was opened from the listening catalogue.
  if (pathname === '/listening' && params.has('result')) return params.get('from') === 'listening' ? '/listening' : '/me/archive'
  if (pathname === '/fluency' || pathname === '/retell') return '/practice/fluency'
  if (pathname === '/speaking') return '/practice/output'
  if (pathname === '/writing') return params.has('piece') ? '/me/archive' : params.get('mode') === 'exam' || params.get('from') === 'practice' ? '/practice/output' : '/'
  if (pathname === '/session') return params.get('from') === 'me' ? '/me/archive' : params.get('source') === 'point' || params.get('from') === 'practice' ? '/practice' : '/'
  if (pathname === '/settings') return undefined
  // A verb table opened from 我的 › 词汇 stays under it.
  if (/^\/verbs(\/|$)/u.test(pathname) && params.get('from') === 'words') return '/words'
  return entryFor(pathname) ?? '/'
}

/** The textbook contents a unit step was opened from, when it was opened from 书架. */
function shelfOrigin(params: URLSearchParams) {
  const back = params.get('back')
  return params.get('from') === 'shelf' && back?.startsWith('/library/') ? back : undefined
}
/** Opened from 今天: marked `from=today`; a reading of the main line is marked `source=today` (learn/mainline.ts). */
const fromToday = (pathname: string, params: URLSearchParams) => params.get('from') === 'today' || (/^\/library\/literature\/[^/]+$/u.test(pathname) && params.get('source') === 'today')

/** The sidebar entry that owns a page (itself, or the entry whose tab it is). */
export function groupOf(page: string | undefined): NavigationItem | undefined {
  return navigation.find((item) => item.to === page && !item.tabs) ?? navigation.find((item) => item.tabs?.some((tab) => tab.to === page)) ?? navigation.find((item) => item.to === page)
}

// A tab is named by its own label (流利度, 课本); an entry without tabs by the entry's.
const labelOf = (to: string) => navigation.flatMap((item) => item.tabs ?? []).find((tab) => tab.to === to)?.label ?? groupOf(to)?.label ?? '今天'
export interface Parent { to: string; label: string }

/**
 * Where the toolbar's back pill leads, and what it is called; undefined on entry pages and tabs.
 * A step goes back to where it was started from (今天, a tab of 练习, 档案, the text it came from);
 * a page inside a book goes up one level.
 */
export function parentFor(pathname: string, search = ''): Parent | undefined {
  const params = new URLSearchParams(search)
  const shelf = shelfOrigin(params)
  if (shelf) return { to: shelf, label: '目录' }
  if (fromToday(pathname, params)) return { to: '/', label: '今天' }
  const step = ['/session', '/fluency', '/writing', '/speaking', '/retell'].includes(pathname)
  // The catalogue's own state (which source, which book) is not a page deeper; a track, an episode or a result is.
  const listening = pathname === '/listening' && ['mode', 'source', 'textbook', 'media', 'repeat', 'result', 'activity'].some((key) => params.has(key))
  if (step || listening) {
    const back = params.get('back')
    if (back?.startsWith('/library/')) return { to: back, label: labelOf(entryFor(back.split('?')[0]) ?? '/library') }
    // A question written from an RFI programme goes back to the programmes (materials/returnPath.ts).
    if (back === '/listening?group=rfi' && (pathname === '/writing' || pathname === '/speaking')) return { to: back, label: '盲听' }
    // Redoing missed questions from 档案 returns to its 错题 (Session.tsx, ME_MISTAKES).
    if (pathname === '/session' && params.get('from') === 'me') return { to: archiveAt('错题'), label: '档案' }
    const owner = navigationFor(pathname, search) ?? '/'
    // Blind listening started from its own catalogue returns to it.
    const to = listening && owner === '/listening' ? '/listening' : owner
    return { to, label: labelOf(to) }
  }
  // An Édito track goes back to its own book's tracks; a paper's section or mock exam to the list opened on that paper.
  const edito = /^\/listening\/edito\/(student|workbook)\//u.exec(pathname)
  if (pathname.startsWith('/listening/edito/')) return { to: edito ? `/listening?edito=${edito[1]}` : '/listening', label: '盲听' }
  const paper = /^\/exams\/([^/]+)\/[^/]+$/u.exec(pathname)
  if (paper) return { to: `/exams?exam=${paper[1]}`, label: '考试与参考' }
  // 动词表 and 时态表 sit beside 考试样题 (reference/ReferenceTabs.tsx): no way back, except to the word a table was opened from.
  if (/^\/verbs(\/|$)/u.test(pathname) && params.get('from') === 'words') return { to: '/words', label: '词汇' }
  const imported = /^\/library\/textbooks\/imported\/([^/]+)(\/pages\/[^/]+)?$/u.exec(pathname)
  if (imported) return imported[2] ? { to: `/library/textbooks/imported/${imported[1]}`, label: '目录' } : { to: '/library/textbooks', label: '课本' }
  const textbook = /^\/library\/textbooks\/([^/]+)(\/[^/]+)?$/u.exec(pathname)
  if (textbook) return textbook[2] ? { to: `/library/textbooks/${textbook[1]}`, label: '目录' } : { to: '/library/textbooks', label: '课本' }
  if (pathname.startsWith('/library/edito/')) return { to: '/library/textbooks', label: '课本' }
  if (/^\/library\/literature\/[^/]+$/u.test(pathname)) return params.get('from') === 'books' ? { to: '/library/books', label: '书库' } : { to: '/library/literature', label: '文学' }
  if (pathname === '/library/cahiers' && params.has('issue')) return { to: '/library/cahiers', label: '电影手册' }
  if (/^\/library\/(cahiers|magazines)\/[^/]+$/u.test(pathname)) return { to: '/library/cahiers', label: '电影手册' }
  return undefined
}

/** How deep a route sits under its page: 0 for an entry or a tab, one more for every step back. */
export function depthOf(pathname: string, search = ''): number {
  let depth = 0
  for (let parent = parentFor(pathname, search); parent && depth < 4; parent = parentFor(...splitUrl(parent.to))) depth++
  return depth
}
const splitUrl = (url: string): [string, string] => { const at = url.indexOf('?'); return at < 0 ? [url, ''] : [url.slice(0, at), url.slice(at)] }

/* The tab an entry was last left on, so the sidebar returns you to it. */
export const LAST_TAB_STORE = 'parcours.v8.nav.tabs'
function readTabs(): Record<string, string> {
  try {
    const stored: unknown = JSON.parse(readPreference(LAST_TAB_STORE) ?? '{}')
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored as Record<string, string> : {}
  } catch { return {} }
}
export function lastTab(entry: string): string {
  const item = navigation.find((candidate) => candidate.to === entry)
  if (!item?.tabs) return entry
  const stored = readTabs()[entry]
  return item.tabs.some((tab) => tab.to === stored) ? stored : item.tabs[0].to
}
export function rememberTab(page: string | undefined) {
  const item = groupOf(page)
  if (!item?.tabs || !page || !item.tabs.some((tab) => tab.to === page) || lastTab(item.to) === page) return
  savePreference(LAST_TAB_STORE, JSON.stringify({ ...readTabs(), [item.to]: page }))
}
