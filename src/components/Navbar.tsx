import { NavLink } from 'react-router-dom';
import { useModelHealth } from '../hooks/useModelHealth';

const NAV_ITEMS = [
  { to: '/',        label: 'Home',    icon: '🏠' },
  { to: '/analyze', label: 'Analyze', icon: '🩻' },
  { to: '/history', label: 'History', icon: '📋' },
];

export default function Navbar() {
  const { loaded, error, loading } = useModelHealth();

  const dotClass  = loading ? 'engine-dot loading' : loaded ? 'engine-dot online' : 'engine-dot offline';
  const dotLabel  = loading ? 'Checking engine…'  : loaded ? 'GIT-large + LoRA — Ready' : `Engine offline${error ? `: ${error}` : ''}`;
  const modeText  = loading ? 'Checking…' : loaded ? 'GIT + LoRA' : 'Demo Mode';

  return (
    <nav className="navbar">
      <div className="container navbar-inner">
        {/* Brand */}
        <NavLink to="/" className="navbar-brand">
          <div className="navbar-logo-icon">🩻</div>
          <span className="navbar-brand-text">
            Radiology<span>AI</span>
          </span>
        </NavLink>

        {/* Nav links */}
        <div className="navbar-nav">
          {NAV_ITEMS.map(({ to, label, icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
            >
              <span>{icon}</span>
              {label}
            </NavLink>
          ))}
        </div>

        {/* Engine status indicator */}
        <div className="engine-status" title={dotLabel}>
          <span className={dotClass} />
          <span className="engine-status-text">{modeText}</span>
        </div>
      </div>
    </nav>
  );
}
