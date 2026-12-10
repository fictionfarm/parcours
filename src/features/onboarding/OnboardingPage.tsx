import { useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { readBackupFile } from '@/db/backup'
import { createPlan } from '@/db/seed'
import { toLocalISODate } from '@/lib/dates'
import { restoreBackupWithSync } from '@/sync/client'
import type { Level } from '@/types/domain'
import { FIRST_COURSE_WEEK } from '@/lib/learningPath'
import { useDialogFocus } from '@/legacy/useArchiveDialogFocus'
import { lessonContentFor } from '@/data/lessonContent'


export function OnboardingPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const backupInput = useRef<HTMLInputElement>(null)
  const optionsDialog = useRef<HTMLDivElement>(null)
  const optionsButton = useRef<HTMLButtonElement>(null)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [startDate, setStartDate] = useState(toLocalISODate())
  const [currentLevel, setCurrentLevel] = useState<Level>('diagnostic')
  const [targetLevel, setTargetLevel] = useState<Exclude<Level, 'diagnostic'>>('B2')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const resetComplete = Boolean((location.state as { resetComplete?: boolean } | null)?.resetComplete)
  useDialogFocus(optionsOpen, optionsDialog, optionsButton)
  const previewWeek = currentLevel === 'diagnostic' ? 3 : FIRST_COURSE_WEEK[currentLevel]
  const preview = lessonContentFor(`grammar-week-${previewWeek}`)

  const start = async () => {
    setBusy(true)
    setError('')
    try {
      await createPlan(startDate, undefined, { currentLevel, targetLevel })
      const week = FIRST_COURSE_WEEK[currentLevel]
      await navigate(currentLevel === 'diagnostic'
        ? '/practice/grammar-week-1?week=1&task=task-w1-grammar&start=1'
        : `/units/grammar-week-${week}?week=${week}&task=task-w${week}-grammar`, { replace: true })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '无法初始化本地学习档案。')
      setBusy(false)
    }
  }

  const restore = async (file?: File) => {
    if (!file) return
    setBusy(true)
    setError('')
    try {
      const repaired = await restoreBackupWithSync(await readBackupFile(file))
      if (!repaired) {
        setError('学习档案已恢复，但排期与证据校正未完成；请重新打开 Parcours 后复核。')
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '备份无效；当前空档案没有变化。')
      setBusy(false)
    } finally {
      if (backupInput.current) backupInput.current.value = ''
    }
  }

  return (
    <main className="learner-welcome" id="main-content">
      <header className="welcome-brand"><img src="/assets/parcours-mark-refined.png" alt="" /><strong>Parcours</strong><span>Un peu, chaque jour.</span></header>
      <div className="welcome-layout" inert={optionsOpen}>
        <section className="welcome-intro">
          <p className="welcome-eyebrow">你的法语学习空间</p>
          <h1>从今天会用的<br />一句法语开始。</h1>
          <p>读懂一个表达，试着用出来，再把需要巩固的部分留到下一次。</p>
          {preview ? <div className="welcome-lesson-preview" aria-label="课程内容示例">
            <span>{currentLevel === 'diagnostic' ? 'A1 课程示例' : `${currentLevel} · 你的第一课`} · 原创教学短段</span>
            <div lang="fr">{preview.sentences.slice(0, 2).map((sentence) => <p key={sentence.id}>{sentence.french}</p>)}</div>
            <p>课上会逐句解释，再由你试着写出自己的表达。</p>
          </div> : null}
          <p className="welcome-local-note">学习记录保存在这台 Mac，可以导出备份。</p>
        </section>
        <form className="welcome-setup" onSubmit={(event) => { event.preventDefault(); void start() }}>
          <h2>从哪里开始？</h2>
          {resetComplete ? <p role="status">学习档案已重置。可以恢复刚才保存的备份，也可以重新开始。</p> : null}
          <label htmlFor="current-level">目前程度</label>
          <select id="current-level" value={currentLevel} onChange={(event) => {
            const level = event.target.value as Level
            setCurrentLevel(level)
            if (level !== 'diagnostic' && level > targetLevel) setTargetLevel(level)
          }}>
            <option value="diagnostic">不确定，先做 8 道起步题</option>
            <option value="A1">A1 · 从基础表达开始</option>
            <option value="A2">A2 · 能进行简单交流</option>
            <option value="B1">B1 · 能叙述经历与表达意见</option>
            <option value="B2">B2 · 想深入阅读与论证</option>
          </select>
          <p className="welcome-placement-note">起步题只帮助选择语法课程，不是正式等级测评。你可以随时选择其他课程。</p>
          <label htmlFor="target-level">希望达到</label>
          <select id="target-level" value={targetLevel} onChange={(event) => setTargetLevel(event.target.value as Exclude<Level, 'diagnostic'>)}>
            {(['A1', 'A2', 'B1', 'B2'] as const).map((level) => <option key={level} value={level} disabled={currentLevel !== 'diagnostic' && level < currentLevel}>{level}</option>)}
          </select>
          <button ref={optionsButton} className="welcome-plan-options" type="button" onClick={() => setOptionsOpen(true)}>课程与开始日期</button>
          <button className="welcome-start" type="submit" disabled={busy}>{busy ? '正在打开学习空间…' : currentLevel === 'diagnostic' ? '开始 8 道起步练习' : '进入我的第一课'}</button>
          <button className="welcome-restore" type="button" disabled={busy} onClick={() => backupInput.current?.click()}>已有记录？从备份恢复</button>
          <input ref={backupInput} className="visually-hidden" aria-label="从备份恢复学习档案" type="file" accept="application/json,.json" onChange={(event) => void restore(event.target.files?.[0])} />
          <p className="form-error" aria-live="assertive">{error}</p>
        </form>
      </div>
      {optionsOpen ? (
        <div className="welcome-options-backdrop" onClick={(event) => { if (event.target === event.currentTarget) setOptionsOpen(false) }}>
          <div ref={optionsDialog} className="welcome-options-dialog" role="dialog" aria-modal="true" aria-labelledby="welcome-options-title" tabIndex={-1} onKeyDown={(event) => { if (event.key === 'Escape') setOptionsOpen(false) }}>
            <h2 id="welcome-options-title">课程与开始日期</h2>
            <p>课程地图包含 A1–B2 的 64 个单元（含可选起步）。编号沿用完整路径，起点按所选程度确定。按实际学习推进，可以随时选择其他课程。</p>
            <label htmlFor="start-date">计划开始日</label>
            <input id="start-date" type="date" value={startDate} onChange={(event) => { if (event.target.value) setStartDate(event.target.value) }} required />
            <p>日期用来整理记录，不会锁住尚未到期的课程。</p>
            <button type="button" onClick={() => setOptionsOpen(false)}>回到起点选择</button>
          </div>
        </div>
      ) : null}
    </main>
  )
}
