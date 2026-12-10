import { useBook } from './context'

export function ProgressWarning() {
  const { progressError, retryProgress } = useBook()
  return progressError ? <div className="textbook3-warning" role="alert">{progressError} <button type="button" className="btn3" onClick={retryProgress}>重试读取进度</button></div> : null
}
