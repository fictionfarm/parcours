import type { DictationWord } from '../learn/listening'
const labels = { equal: '正确', wrong: '写错', missing: '漏写', extra: '多写' }
export function SentenceDiff({ words }: { words: DictationWord[] }) {
  return <div className="listening5-word-diff" role="group" aria-label="整句听写逐词差异">
    {words.map((word, index) => <span key={index} className={`listening5-word is-${word.kind}`}>
      <span className="note3">{labels[word.kind]} </span>
      <span lang="fr">{word.kind === 'wrong' ? `${word.actual} → ${word.expected}` : word.expected ?? word.actual}</span>{' '}
    </span>)}
  </div>
}
