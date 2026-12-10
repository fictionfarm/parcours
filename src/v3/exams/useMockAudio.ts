import { useEffect, useRef } from 'react'
import { createPlaybackBudget } from '../shell/player'
import { usePlayer } from '../shell/playerContext'
import type { Exam, MockState } from './types'

export function useMockAudio(exam: Exam | undefined, current: MockState['current']) {
  const { player } = usePlayer()
  const paused = useRef(Boolean(current?.paused))
  useEffect(() => { paused.current = Boolean(current?.paused) }, [current?.paused])
  const activity = current?.section === 'co' ? current.activityId : undefined
  useEffect(() => {
    if (!exam || !activity) return
    const all = exam.sections.co.audio.filter((a) => a.path), integral = all.find((a) => a.integral)
    const tracks = integral ? [integral] : all
    const storage = `mock-audio:${activity}`, key = storage
    let cursor = { index: 0, count: 0, time: 0, done: false, inProgress: false }, live = true
    try {
      const value: unknown = JSON.parse(localStorage.getItem(storage) ?? 'null')
      if (value && typeof value === 'object' && 'index' in value && typeof value.index === 'number' && Number.isInteger(value.index) && value.index >= 0 && value.index < tracks.length
        && 'count' in value && typeof value.count === 'number' && Number.isInteger(value.count) && value.count >= 0
        && 'time' in value && typeof value.time === 'number' && Number.isFinite(value.time) && value.time >= 0 && 'done' in value && typeof value.done === 'boolean') cursor = { index: value.index, count: value.count, time: value.time, done: value.done, inProgress: 'inProgress' in value && value.inProgress === true }
    } catch { /* Optional playback checkpoint. */ }
    const save = () => { try { localStorage.setItem(storage, JSON.stringify(cursor)) } catch { /* Playback limits remain enforced in memory. */ } }
    const load = (autoplay: boolean) => {
      const track = tracks[cursor.index]
      if (!live || !track?.path) return
      const budget = createPlaybackBudget(track.integral ? 1 : 2, (count) => { cursor.count = count; cursor.inProgress = true; save() }, cursor.count)
      player.load({ key, src: `/api/exams/${exam.id}/${track.path}`, title: `${exam.title} · 听力`,
        subtitle: track.integral ? '整段音频' : `音轨 ${cursor.index + 1} / ${tracks.length} · 最多两遍`, examMode: true,
        initialTime: cursor.done ? 0 : cursor.time, resumePass: !cursor.done && cursor.inProgress, playbackBudget: budget,
        onEnded: () => {
          if (!live) return
          cursor.time = 0; cursor.inProgress = false
          if (cursor.count < budget.limit) { save(); load(true) }
          else if (cursor.index + 1 < tracks.length) { cursor = { index: cursor.index + 1, count: 0, time: 0, done: false, inProgress: false }; save(); load(true) }
          else { cursor.done = true; save() }
        },
      })
      player.suspend(key, paused.current)
      if (autoplay && !paused.current && !cursor.done) void player.resume()
    }
    load(false)
    const detach = player.subscribe(() => {
      const snapshot = player.getSnapshot()
      if (snapshot.source?.key === key && snapshot.status === 'playing') { cursor.time = snapshot.time; save() }
    })
    return () => { live = false; detach(); save(); player.release(key) }
  }, [exam, activity, player])
  useEffect(() => {
    if (activity) player.suspend(`mock-audio:${activity}`, Boolean(current?.paused))
  }, [player, activity, current?.paused])
}
