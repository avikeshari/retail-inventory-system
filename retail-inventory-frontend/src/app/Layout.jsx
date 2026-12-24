import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  ChevronDown,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Settings2,
  Store,
  Tags,
  Truck,
  X,
  Boxes,
  ShoppingCart,
  Upload,
  RotateCcw,
  AlertTriangle,
  BarChart3,
  ClipboardCheck
} from 'lucide-react';
import { useAuth } from '../features/auth/AuthContext';

export function Layout() {
  const { session, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const user = session?.user || {};
  const shop = session?.shop || {};

  useEffect(() => {
    setMenuOpen(false);
    setMobileOpen(false);
  }, [location.pathname]);

  async function logout() {
    setMenuOpen(false);
    await signOut();
    navigate('/login', { replace: true });
  }

  const nav = [
    { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
    { to: '/products', label: 'Products', icon: Package },
    { to: '/categories', label: 'Categories', icon: Tags },
    { to: '/vendors', label: 'Vendors', icon: Truck },
    { to: '/inventory', label: 'Inventory', icon: Boxes },
    { to: '/counts', label: 'Stock counts', icon: ClipboardCheck },
    { to: '/sales', label: 'Sales', icon: ShoppingCart },
    { to: '/imports', label: 'Imports', icon: Upload },
    { to: '/returns', label: 'Returns', icon: RotateCcw },
    { to: '/losses', label: 'Losses', icon: AlertTriangle },
    { to: '/alerts', label: 'Alerts', icon: Bell },
    { to: '/reports', label: 'Reports', icon: BarChart3 }
  ];

  const activeLabel = nav.find(n => n.to === location.pathname)?.label || 'Overview';

  return (
    <div className="app-shell">
      {mobileOpen && (
        <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />
      )}
      <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
        <div className="sidebar-brand">
          <span className="brand-mark"><Store size={19} /></span>
          <span>Stockwise<span className="brand-dot">.</span></span>
          <button className="icon-button mobile-close" onClick={() => setMobileOpen(false)} aria-label="Close menu">
            <X size={19} />
          </button>
        </div>
        <div className="shop-switcher">
          <span className="shop-avatar">{(shop.name || 'S').slice(0, 1).toUpperCase()}</span>
          <span className="shop-name">
            <strong>{shop.name || 'Your shop'}</strong>
            <small>Retail workspace</small>
          </span>
          <ChevronDown size={15} />
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          {nav.map(item => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) => `nav-link ${isActive ? 'nav-active' : ''}`}
              >
                <Icon size={18} />
                {item.label}
              </NavLink>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-tip">
            <div className="tip-icon"><Settings2 size={17} /></div>
            <strong>Keep your catalogue tidy</strong>
            <p>Accurate product and vendor details make inventory workflows more useful.</p>
            <NavLink to="/products">Review products →</NavLink>
          </div>
          <div className="sidebar-user">
            <span className="user-avatar">
              {(user.name || 'U').split(' ').map(x => x[0]).slice(0, 2).join('').toUpperCase()}
            </span>
            <span className="user-meta">
              <strong>{user.name || 'Shop operator'}</strong>
              <small>{user.role || 'Operator'}</small>
            </span>
            <button
              className="icon-button user-menu-button"
              onClick={() => setMenuOpen(v => !v)}
              aria-label="Account menu"
            >
              <ChevronDown size={16} />
            </button>
            {menuOpen && (
              <div className="user-menu">
                <div className="menu-email">{user.email}</div>
                <button onClick={logout}><LogOut size={15} /> Sign out</button>
              </div>
            )}
          </div>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <button className="icon-button mobile-menu" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            <Menu size={21} />
          </button>
          <div className="breadcrumb">
            Workspace <span>/</span> <strong>{activeLabel}</strong>
          </div>
          <div className="topbar-right">
            <span className="secure-label"><span /> Secure workspace</span>
            <button className="icon-button notification-button" title="Open alerts" onClick={() => navigate('/alerts')}>
              <Bell size={18} />
            </button>
            <span className="top-avatar">{(user.name || 'U').slice(0, 1).toUpperCase()}</span>
          </div>
        </header>
        <div className="main-content"><Outlet /></div>
        <footer className="app-footer">
          <span>Stockwise · Retail Inventory Intelligence</span>
          <span>All business records are scoped to your shop</span>
        </footer>
      </main>
    </div>
  );
}