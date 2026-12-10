import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import { StarButton } from './StarButton'
import '../pages/pages5.css'
afterEach(cleanup)
it('toggles the star with Space and Enter and retains focus', async () => {
  function Star() { const [pressed, setPressed] = useState(false); return <StarButton pressed={pressed} onClick={() => setPressed(!pressed)} /> }
  const user = userEvent.setup(); render(<Star />)
  const star = screen.getByRole('button', { name: '星标' })
  await user.tab(); await user.keyboard(' '); expect(star).toHaveAttribute('aria-pressed', 'true'); expect(star).toHaveFocus()
  await user.keyboard('{Enter}'); expect(star).toHaveAttribute('aria-pressed', 'false')
})
it('keeps checkbox Space handling and native select semantics without consuming navigation keys', async () => {
  function Controls() {
    const [checked, setChecked] = useState(false), [value, setValue] = useState('recent')
    return <main className="main3"><label><input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} />录音</label><label>排序<select value={value} onChange={(event) => setValue(event.target.value)}><option value="recent">最近添加</option><option value="alpha">字母顺序</option></select></label></main>
  }
  const user = userEvent.setup(); render(<Controls />)
  await user.tab(); await user.keyboard(' '); expect(screen.getByRole('checkbox')).toBeChecked()
  await user.tab(); const select = screen.getByRole('combobox'); expect(select).toHaveFocus()
  const key = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }); fireEvent(select, key); expect(key.defaultPrevented).toBe(false)
  // jsdom does not implement the browser's native select popup or its default arrow action.
  await user.selectOptions(select, 'alpha'); expect(select).toHaveValue('alpha')
})
