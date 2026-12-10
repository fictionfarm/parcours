import { afterEach, expect, it, vi } from 'vitest'
import { locateMaterialEvidence } from './locate'
afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks() })
it('locates a specific article paragraph despite whitespace and apostrophe differences, leaving focus on the practice control', () => {
  HTMLElement.prototype.scrollIntoView = vi.fn()
  const root = document.createElement('article')
  root.innerHTML = '<section data-material-page="2" tabindex="-1"><div class="reading3-paragraph" tabindex="-1"><p>Un début.</p></div><div class="reading3-paragraph" tabindex="-1"><p>L’école&nbsp;ouvre.</p></div></section>'
  const control = document.createElement('button')
  document.body.append(root, control); control.focus()
  locateMaterialEvidence(root, { start: 10, end: 24, page: 2 }, "L'école ouvre.")
  const target = root.querySelectorAll('.reading3-paragraph')[1]
  expect(target).toHaveClass('material5-located'); expect(control).toHaveFocus()
  expect(root.querySelector('section')).not.toHaveClass('material5-located')
})
