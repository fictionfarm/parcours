export function Pager({ page, pages, onChange, label = '分页' }: {
  page: number; pages: number; onChange: (page: number) => void; label?: string
}) {
  const total = Math.max(1, Math.floor(pages)), current = Math.min(total, Math.max(1, Math.floor(page)))
  return <nav className="pager5" aria-label={label}>
    <button className="btn3 quiet" type="button" disabled={current === 1} onClick={() => onChange(current - 1)}>上一页</button>
    <span aria-hidden="true">·</span><span className="number5" role="status" aria-label={`第 ${current} 页，共 ${total} 页`}>{current} / {total}</span><span aria-hidden="true">·</span>
    <button className="btn3 quiet" type="button" disabled={current === total} onClick={() => onChange(current + 1)}>下一页</button>
  </nav>
}
