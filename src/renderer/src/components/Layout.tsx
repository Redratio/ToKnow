import type { MouseEvent, ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';

export default function Layout({
  today,
  children
}: {
  today: string;
  children: ReactNode;
}) {
  const { pathname } = useLocation();
  const wide = pathname === '/calendar';

  function skipToMain(event: MouseEvent<HTMLAnchorElement>): void {
    // HashRouter 会接管 #main，这里只移动焦点，不改路由。
    event.preventDefault();
    document.getElementById('main')?.focus();
  }

  return (
    <div className="shell">
      <a className="skip-link" href="#main" onClick={skipToMain}>
        跳到正文
      </a>
      <header className="topbar">
        <div className="masthead-brand">
          <span className="brand">ToKnow</span>
          <time className="today-label" dateTime={today}>
            {today}
          </time>
        </div>
        <nav className="nav" aria-label="主导航">
          <NavLink to="/" end>
            今日
          </NavLink>
          <NavLink to="/calendar">日历</NavLink>
          <NavLink to="/tree">知识树</NavLink>
          <NavLink to="/settings">设置</NavLink>
        </nav>
      </header>
      <main
        id="main"
        tabIndex={-1}
        className={`content${wide ? ' content-wide' : ''}`}
      >
        {children}
      </main>
    </div>
  );
}
