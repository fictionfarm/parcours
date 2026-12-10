/** Canonical readable text from an inert DOM document; browser and local service share this extractor. */
export function documentTextFromDocument(document) {
  const excluded = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'APPLET', 'CANVAS', 'SVG', 'AUDIO', 'VIDEO', 'LINK', 'META', 'BASE'])
  const blocks = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TBODY', 'THEAD', 'TFOOT', 'TR', 'UL'])
  const childrenText = (node) => Array.from(node.childNodes, textForNode).join('')
  function preformattedText(node) {
    if (node.nodeType === 3) return node.nodeValue ?? ''
    if (node.nodeType !== 1 || excluded.has(node.tagName.toUpperCase())) return ''
    return Array.from(node.childNodes, preformattedText).join('')
  }
  function textForNode(node) {
    if (node.nodeType === 3) return (node.nodeValue ?? '').replace(/[\t\n\r\f ]+/g, ' ')
    if (node.nodeType !== 1) return ''
    const element = node
    if (excluded.has(element.tagName.toUpperCase())) return ''
    if (element.tagName === 'BR') return '\n'
    if (element.tagName === 'PRE') return `\n${preformattedText(element)}\n`
    if (element.tagName === 'TR') {
      // Keep table cells distinct, with one line per row even when cells contain paragraphs.
      const cells = Array.from(element.children).filter((child) => child.tagName === 'TD' || child.tagName === 'TH')
      return `\n${cells.map((cell) => childrenText(cell).trim().replace(/\s*\n\s*/g, ' ')).join('\t')}\n`
    }
    const content = childrenText(element)
    return blocks.has(element.tagName) ? `\n${content}\n` : content
  }
  return childrenText(document.body)
    .replace(/[\t ]*\n[\t ]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
