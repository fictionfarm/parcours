import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { blocks, looksFrench } from './french'
import { MessageText } from './text'

afterEach(cleanup)

describe('AI 回复排版', () => {
  it('guesses French by accents or common words, not Chinese or English', () => {
    expect(looksFrench('Je bois du café.')).toBe(true)
    expect(looksFrench('Il fait beau dans le jardin')).toBe(true)
    expect(looksFrench('passé composé')).toBe(true)
    expect(looksFrench('I am on a train')).toBe(false)
    expect(looksFrench('这是中文')).toBe(false)
    expect(looksFrench('OK')).toBe(false)
  })

  it('splits paragraphs, lines and lists', () => {
    expect(blocks('第一段\n第二行\n\n- un\n- deux\n\n3. trois\n4. quatre')).toEqual([
      { kind: 'p', lines: ['第一段', '第二行'] },
      { kind: 'ul', items: ['un', 'deux'], start: undefined },
      { kind: 'ol', items: ['trois', 'quatre'], start: 3 },
    ])
  })

  it('marks French blocks and French runs inside Chinese, and renders bold', () => {
    const { container } = render(<MessageText text={'**Bonsoir** 用在晚上：Bonsoir, comment allez-vous ?\n\nJe vais très bien, merci.\n\n- 礼貌：Je voudrais un café.'} />)
    const paragraphs = container.querySelectorAll('p')
    expect(paragraphs[0]).not.toHaveAttribute('lang')
    expect(paragraphs[0].querySelector('strong')).toHaveTextContent('Bonsoir')
    expect([...paragraphs[0].querySelectorAll('[lang="fr"]')].map((node) => node.textContent)).toContain('Bonsoir, comment allez-vous ?')
    expect(paragraphs[1]).toHaveAttribute('lang', 'fr')
    expect(container.querySelector('li [lang="fr"]')).toHaveTextContent('Je voudrais un café.')
  })

  it('renders **bold** right next to Chinese as <strong> and leaves no stars on the page', () => {
    const { container } = render(<MessageText text={'说这种**不确定的量**时，用 **du pain**。\n\n- 阴性：**de la soupe**'} />)
    const strong = [...container.querySelectorAll('strong')].map((node) => node.textContent)
    expect(strong).toEqual(['不确定的量', 'du pain', 'de la soupe'])
    expect(container.textContent).not.toContain('*')
    expect(container.textContent).toContain('说这种不确定的量时，用 du pain。')
  })
})
