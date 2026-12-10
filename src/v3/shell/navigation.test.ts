import { describe, expect, it } from 'vitest'
import { depthOf, groupOf, navigation, navigationFor, parentFor } from './navigation'
import { moveBetween, placeOf } from './pageMotion'

// One case for every App route, including nested index, detail and fallback routes.
const routes = [
  ['/', '/'], ['/session', '/'], ['/fluency', '/practice/fluency'], ['/listening', '/listening'],
  ['/writing', '/'], ['/speaking', '/practice/output'], ['/retell', '/practice/fluency'], ['/practice', '/practice'],
  ['/practice/fluency', '/practice/fluency'], ['/practice/output', '/practice/output'],
  ['/tasks', '/tasks'], ['/exams', '/exams'], ['/exams/1/mock', '/exams'], ['/exams/1/co', '/exams'],
  ['/library', '/library'], ['/library/textbooks', '/library/textbooks'],
  ['/library/textbooks/x', '/library/textbooks'], ['/library/textbooks/x/3', '/library/textbooks'],
  ['/library/literature', '/library/literature'], ['/library/literature/x', '/library/literature'],
  ['/library/cahiers', '/library/cahiers'], ['/library/cahiers/article', '/library/cahiers'],
  ['/library/books', '/library/books'], ['/library/books/book-0123456789abcdef', '/library/books'], ['/library/books/book-0123456789abcdef/pages/3', '/library/books'],
  ['/library/textbooks/imported/book-0123456789abcdef', '/library/textbooks'], ['/library/textbooks/imported/book-0123456789abcdef/pages/3', '/library/textbooks'],
  ['/library/magazines/book-0123456789abcdef-a1', '/library/cahiers'],
  ['/library/edito/student', '/library/textbooks'],
  ['/listening/edito/workbook/3', '/listening'],
  ['/words', '/words'], ['/verbs', '/exams'], ['/verbs/aller', '/exams'],
  ['/tenses', '/exams'], ['/tenses/present', '/exams'], ['/me', '/me'], ['/me/archive', '/me/archive'], ['/examples', '/examples'],
  ['/ai', '/ai'], ['/settings', undefined], ['/route-does-not-exist', '/'],
] as const

describe('navigation ownership', () => {
  it.each(routes)('%s belongs to %s', (path, expected) => expect(navigationFor(path)).toBe(expected))
  it.each(['/session', '/fluency', '/listening', '/writing', '/speaking', '/retell'])('%s gives today mode priority', (path) => {
    expect(navigationFor(path, '?mode=today&source=point&piece=old&result=old&prompt=material&back=/library')).toBe('/')
  })
  it.each([
    ['/session', '?source=point', '/practice'], ['/session', '?source=mistakes&from=practice', '/practice'], ['/session', '?source=mistakes', '/'], ['/session', '?source=review', '/'],
    ['/writing', '?piece=old', '/me/archive'], ['/writing', '?mode=exam', '/practice/output'],
    ['/writing', '?from=practice', '/practice/output'], ['/listening', '?result=saved', '/me/archive'],
    ['/listening', '?textbook=x&media=1', '/listening'], ['/listening', '?source=rfi', '/listening'],
    ['/writing', '?prompt=material&back=/library/literature/x', '/library/literature'],
    ['/speaking', '?prompt=material&back=/library/cahiers/x', '/library/cahiers'],
    ['/writing', '?prompt=material&back=/library/textbooks/x/3', '/library/textbooks'],
    ['/speaking', '?prompt=material&back=/listening', '/practice/output'],
    ['/writing', '?prompt=material', '/practice/output'],
    ['/library/literature/book-0123456789abcdef', '?from=books', '/library/literature'],
    ['/writing', '?prompt=material&back=/library/magazines/book-0123456789abcdef-a1', '/library/cahiers'],
    ['/library/cahiers', '?issue=book-0123456789abcdef', '/library/cahiers'],
  ])('resolves origin for %s%s', (path, query, expected) => expect(navigationFor(path, query)).toBe(expected))
  it('keeps one level of six entries; their parts are tabs, each with one owner', () => {
    expect(navigation.map((item) => item.label)).toEqual(['今天', '书架', '盲听', '练习', '我的', 'AI'])
    const tabs = navigation.flatMap((item) => item.tabs ?? [])
    expect(new Set(tabs.map((tab) => tab.to)).size).toBe(tabs.length)
    expect(navigation.find((item) => item.to === '/library')?.tabs?.map((tab) => tab.label)).toEqual(['课本', '文学', '电影手册', '书库'])
    expect(navigation.find((item) => item.to === '/practice')?.tabs?.map((tab) => tab.label)).toEqual(['语法与错题', '流利度', '写与说', '阶梯任务', '考试与参考'])
    expect(navigation.find((item) => item.to === '/me')?.tabs?.map((tab) => tab.label)).toEqual(['进步', '词汇', '例句', '档案'])
    expect(groupOf(navigationFor('/library/textbooks/x/3'))?.label).toBe('书架')
    expect(groupOf(navigationFor('/tasks'))?.label).toBe('练习')
    expect(groupOf(navigationFor('/verbs/aller'))?.label).toBe('练习')
    expect(groupOf(navigationFor('/words'))?.label).toBe('我的')
    expect(groupOf(navigationFor('/listening/edito/workbook/3'))?.label).toBe('盲听')
    expect(groupOf(navigationFor('/library/books/x'))?.label).toBe('书架')
    expect(groupOf(navigationFor('/settings'))).toBeUndefined()
    expect(navigationFor('/verbs-other')).toBe('/')
  })
  it.each([
    ['/', '', undefined], ['/library/textbooks', '', undefined], ['/tasks', '', undefined], ['/words', '', undefined], ['/settings', '', undefined], ['/listening', '', undefined],
    ['/library/books', '', undefined], ['/library/books/b', '', undefined], ['/verbs/aller', '', undefined], ['/tenses', '', undefined], ['/verbs/aller', '?from=words', '词汇 /words'],
    ['/session', '?mode=today', '今天 /'], ['/session', '?source=point&point=x', '语法与错题 /practice'], ['/session', '?source=mistakes&from=me', '档案 /me/archive?tab=%E9%94%99%E9%A2%98'],
    ['/fluency', '?mode=conjugation', '流利度 /practice/fluency'], ['/writing', '?piece=old', '档案 /me/archive'],
    ['/listening', '?textbook=x&media=1', '盲听 /listening'], ['/listening', '?mode=today&activity=a', '今天 /'], ['/listening', '?result=saved', '档案 /me/archive'],
    ['/writing', '?prompt=material&back=/library/literature/x', '文学 /library/literature/x'],
    ['/exams/1/co', '', '考试与参考 /exams?exam=1'], ['/exams/1/mock', '', '考试与参考 /exams?exam=1'],
    ['/listening/edito/workbook/3', '', '盲听 /listening?edito=workbook'], ['/speaking', '?prompt=material&back=/listening?group=rfi', '盲听 /listening?group=rfi'],
    ['/library/textbooks/x', '', '课本 /library/textbooks'], ['/library/textbooks/x/3', '', '目录 /library/textbooks/x'],
    ['/library/textbooks/imported/b', '', '课本 /library/textbooks'], ['/library/textbooks/imported/b/pages/3', '', '目录 /library/textbooks/imported/b'],
    ['/library/edito/student', '', '课本 /library/textbooks'], ['/library/literature/x', '', '文学 /library/literature'],
    ['/library/cahiers/a', '', '电影手册 /library/cahiers'], ['/library/magazines/a', '', '电影手册 /library/cahiers'], ['/library/cahiers', '?issue=b', '电影手册 /library/cahiers'],
  ])('the way back from %s%s is %s', (path, query, expected) => {
    const parent = parentFor(path, query)
    expect(parent && `${parent.label} ${parent.to}`).toBe(expected)
  })
  // spec.md §5: the sidebar keeps the entry a page was opened from, and the back pill returns there.
  const fromToday = [
    ['/fluency', '?mode=conjugation&activity=a&book=b&unit=1&from=today'], // main-line fluency (learn/mainline.ts)
    ['/fluency', '?mode=chunks&due=1&from=today'], // due chunks
    ['/fluency', '?mode=conjugation&from=today'], // the warm-up after a break
    ['/retell', '?activity=a&book=b&unit=1&from=today'],
    ['/library/textbooks/latelier-a1/12', '?activity=a&book=latelier-a1&unit=1&from=today'],
    ['/library/textbooks/latelier-a1/12', '?from=today'],
    ['/library/literature/x', '?source=today&activity=a'],
    ['/library/literature/x', '?paragraph=3&from=today'],
  ] as const
  it.each(fromToday)('%s%s opened from 今天 stays on 今天 and goes back there', (path, query) => {
    expect(navigationFor(path, query)).toBe('/')
    expect(parentFor(path, query)).toEqual({ to: '/', label: '今天' })
  })
  const fromShelf = [
    ['/session', '?source=quiz&book=b&unit=1&from=shelf&back=%2Flibrary%2Ftextbooks%2Fb'],
    ['/session', '?source=today&book=b&unit=1&from=shelf&back=%2Flibrary%2Ftextbooks%2Fb'],
    ['/writing', '?mode=today&book=b&unit=1&from=shelf&back=%2Flibrary%2Ftextbooks%2Fb'],
    ['/speaking', '?mode=today&book=b&unit=1&from=shelf&back=%2Flibrary%2Ftextbooks%2Fb'],
    ['/fluency', '?mode=conjugation&book=b&unit=1&from=shelf&back=%2Flibrary%2Ftextbooks%2Fb'],
    ['/library/textbooks/b/12', '?from=shelf&back=%2Flibrary%2Ftextbooks%2Fb'],
  ] as const
  it.each(fromShelf)('%s%s opened from 书架 › 课本 stays on 书架 and goes back to the contents', (path, query) => {
    expect(groupOf(navigationFor(path, query))?.label).toBe('书架')
    expect(parentFor(path, query)).toEqual({ to: '/library/textbooks/b', label: '目录' })
  })
  it('keeps the free-practice ways in under 练习', () => {
    expect(navigationFor('/fluency', '?mode=chunks')).toBe('/practice/fluency')
    expect(parentFor('/retell', '')).toEqual({ to: '/practice/fluency', label: '流利度' })
    expect(navigationFor('/session', '?source=quiz&book=b&unit=1&from=practice')).toBe('/practice')
    // A shelf mark needs the contents it goes back to.
    expect(navigationFor('/session', '?source=quiz&from=shelf')).toBe('/')
  })
  it('counts the steps back and turns two places into a push', () => {
    expect(depthOf('/library/textbooks')).toBe(0)
    expect(depthOf('/library/textbooks/x/3')).toBe(2)
    // Always sideways. Deeper: the new page covers from the right. Back: it uncovers. Tabs and sidebar entries: side by side, in their listed order.
    expect(moveBetween(placeOf('/library/textbooks'), placeOf('/library/textbooks/x'))).toEqual({ kind: 'cover', sign: 1 })
    expect(moveBetween(placeOf('/library/textbooks/x'), placeOf('/library/textbooks'))).toEqual({ kind: 'cover', sign: -1 })
    expect(moveBetween(placeOf('/library/cahiers'), placeOf('/library/literature'))).toEqual({ kind: 'deck', sign: -1 })
    expect(moveBetween(placeOf('/me'), placeOf('/'))).toEqual({ kind: 'deck', sign: -1 })
    expect(moveBetween(placeOf('/'), placeOf('/ai'))).toEqual({ kind: 'deck', sign: 1 })
    expect(moveBetween(placeOf('/'), placeOf('/session', '?mode=today'))).toEqual({ kind: 'cover', sign: 1 })
    expect(moveBetween(placeOf('/verbs'), placeOf('/verbs/aller'))).toBeUndefined()
  })
})
