import { gradeListeningAnswer, gradeListeningSentence, isListeningChoice, type ListeningQuestion } from '../learn/listening'
import { SentenceDiff } from './SentenceDiff'

export function ListeningAnswers({ questions, answers, onLocate }: {
  questions: ListeningQuestion[]; answers: (number | string)[]; onLocate: (evidence: string) => void
}) {
  const grades = questions.map((question, index) => gradeListeningAnswer(question, answers[index]))
  return (
      <ol className="listening3-results">
        {questions.map((question, index) => <li key={index} className={`feedback3 ${grades[index].correct ? 'is-right' : 'is-wrong'}`}>
          <p className="verdict">第 {index + 1} 题 · {grades[index].correct ? '答对了' : grades[index].nearMiss ? '字母对了，重音或撇号不对' : '答错了'}</p>
          {isListeningChoice(question) ? <>
            <p lang="fr" className="key">{question.kind === 'gist' ? question.question : question.sentence}</p>
            <p>正确答案：<span lang="fr">{question.options[question.answer]}</span></p>
            <p>你的选择：<span lang="fr">{question.options[Number(answers[index])]}</span></p>
            {question.evidence && <blockquote lang="fr">{question.evidence}</blockquote>}
          </> : question.kind === 'sentence' ? <>
            <p lang="fr" className="key">{question.answer}</p>
            <SentenceDiff words={gradeListeningSentence(question.answer, String(answers[index] ?? '')).words} />
          </> : <>
            <p lang="fr" className="key">{question.sentence.split('___')[0]}<mark>{question.answer}</mark>{question.sentence.split('___')[1]}</p>
            <p>你的填法：<span lang="fr">{answers[index]}</span></p>
          </>}
          <p className="why">{question.explanationZh}</p>
          <button type="button" className="btn3 quiet" onClick={() => onLocate(question.evidence)}>定位原文依据</button>
        </li>)}
      </ol>
  )
}
