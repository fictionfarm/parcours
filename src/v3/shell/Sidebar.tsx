import { Link, useLocation } from 'react-router-dom'
import { groupOf, lastTab, navigation, navigationFor } from './navigation'
import { EntryIcon, GearIcon, SidebarIcon } from './icons'

/** Six entries, one level, each with its icon; collapsed, only the icons stay. An entry with tabs
    opens on the tab it was last left on. 设置 at the foot opens a sheet over the page. */
export function Sidebar({ collapsed, toggle, openSettings, todayOpen }: { collapsed: boolean; toggle: () => void; openSettings?: () => void; todayOpen?: boolean }) {
  const location = useLocation()
  const current = groupOf(navigationFor(location.pathname, location.search))
  return <>
    <aside className="sidebar" aria-label="学习侧栏">
    <div className="sidebar-head" />
    <nav id="app-navigation" aria-label="主导航">
      <ul className="nav-groups">{navigation.map((item) => {
        const active = current?.to === item.to
        return <li key={item.to}>
          <Link to={lastTab(item.to)} aria-label={item.label} title={collapsed ? item.label : undefined} aria-current={active ? 'page' : undefined} className={active ? 'active' : undefined} draggable={false}>
            <span className="nav-ic"><EntryIcon name={item.icon} /></span>
            <span className="nav-label" aria-hidden="true">{item.label}</span>
            {/* Today's round is still open: a quiet dot, only while you are somewhere else. */}
            {item.to === '/' && todayOpen && !active && <span className="nav-dot" aria-hidden="true" />}
          </Link>
        </li>
      })}</ul>
    </nav>
    <div className="sidebar-foot">
      <button className="sidebar-settings" type="button" aria-label="设置" title="设置 ⌘," aria-haspopup="dialog" onClick={openSettings}>
        <span className="nav-ic"><GearIcon /></span><span className="nav-label" aria-hidden="true">设置</span>
      </button>
    </div>
  </aside>
    <button className="sidebar-toggle" type="button" aria-label={collapsed ? '展开左栏' : '收起左栏'} title={collapsed ? '展开左栏' : '收起左栏'}
      aria-expanded={!collapsed} aria-controls="app-navigation" onClick={toggle}><SidebarIcon /></button>
  </>
}
