/** Conservative, auditable rules. A leading French subject “Il” is not a bullet. */
export function correctOcrLine(line, { bullet = false } = {}) {
  const rawText = line.rawText ?? line.text
  let text = line.text
  const corrections = []
  const apply = (rule, next) => { if (next !== text) { corrections.push({ rule, before: text, after: next }); text = next } }
  if (bullet || /^(?:Il|II|-)\s*$/u.test(text)) apply('square-bullet', text.replace(/^(?:Il|II|-)\s*/u, '■ ' ).trimEnd())
  apply('reversed-guillemets', text.replace(/»\s*([^«»]+?)\s*«/gu, '« $1 »'))
  // The observed “xxf” is corrected only beside “siècle”; other Roman numerals are retained.
  apply('century-superscript', text.replace(/\bxxf(?=\s+siècles?\b)/giu, 'XXIᵉ').replace(/\b([IVXLCDM]+)\s*\^?e\^?(?=\s+siècles?\b)/gu, '$1ᵉ'))
  return { ...line, text, rawText, accuracy: 'ocr', corrections }
}
