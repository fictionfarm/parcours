// Pure sRGB contrast calculation against the checked-in tokens; no profile or browser access.
import { readFileSync } from 'node:fs'
const css = readFileSync(new URL('../../src/v3/app3.css', import.meta.url), 'utf8')
const tokens = Object.fromEntries([...css.matchAll(/--v-([\w-]+):\s*(#[\da-f]{6});/gu)].map((match) => [match[1], match[2]]))
const luminance = (hex) => hex.slice(1).match(/../gu).map((c) => parseInt(c, 16) / 255)
  .map((c) => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
  .reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0)
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05)
const surfaces = ['paper', 'paper-2', 'sage', 'sage-2', 'oat', 'oat-2', 'rose', 'rose-2']
const inks = ['ink', 'ink-2', 'dim', 'good', 'bad']
console.log('| 底色 | 深墨 | 次墨 | 小字 | 灰绿 | 灰红 |')
console.log('| --- | ---: | ---: | ---: | ---: | ---: |')
for (const surface of surfaces) {
  console.log(`| --v-${surface} | ${inks.map((ink) => contrast(tokens[ink], tokens[surface]).toFixed(2)).join(' | ')} |`)
  if (['ink', 'ink-2', 'dim'].some((ink) => contrast(tokens[ink], tokens[surface]) < 4.5)) process.exitCode = 1
}
console.log(`\n主按钮纸色字 / 深墨底：${contrast(tokens.paper, tokens.ink).toFixed(2)}；深墨焦点环 / 桌面：${contrast(tokens.ink, tokens.desk).toFixed(2)}。`)
console.log('桌面不排小字；灰绿和灰红按定稿保留，本批仅用于有文字说明的状态图形，不用作小字号正文。')
