import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { materialReturnLabel, materialReturnPath } from '../materials/returnPath'
import type { MaterialPromptItem } from '../materials/types'
import { PageHead } from './PageHead'

export function MaterialPromptSaved({ prompt }: { prompt: MaterialPromptItem }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const back = materialReturnPath(prompt.returnTo)
  const nextKind = prompt.kind === 'writing' ? 'speaking' : 'writing'
  useEffect(() => { heading.current?.focus() }, [])
  return <div className="page3 page5-fixed">
    <PageHead title="已保存" headingRef={heading} info={prompt.kind === 'writing' ? '材料写作' : '材料口语'} />
    <p className="row3">
      {prompt.siblingPromptId && <Link className="btn3 primary" to={`/${nextKind}?prompt=${encodeURIComponent(prompt.siblingPromptId)}&back=${encodeURIComponent(back)}`}>
        {prompt.kind === 'writing' ? '接着去说这题' : '接着去写这题'}
      </Link>}
      <Link className={`btn3${prompt.siblingPromptId ? ' quiet' : ' primary'}`} to={back}>{materialReturnLabel(back)}</Link>
    </p>
  </div>
}
