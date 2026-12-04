import { useEffect, useState } from 'react'
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom'
import { Credit } from '@/components/Credit'
import { IconClose, IconLogout, IconMenu, IconUser } from '@/components/icons'
import { useAuth } from '@/lib/auth'
import { ROLE_LABEL } from '@/lib/roles'
import { findMenuItem, visibleMenu } from '@/menu'

/**
 * โครงหน้าหลังล็อกอิน: topbar + sidebar ซ้าย (≥900px) / ลิ้นชัก (มือถือ) + เนื้อหา + เครดิตท้ายหน้า
 * ยังไม่ล็อกอิน → ไปหน้า login (จำหน้าที่จะไปไว้ใน state.from)
 */
export function AppShell() {
  const { user, logout } = useAuth()
  const location = useLocation()
  const [drawer, setDrawer] = useState(false)

  // เปลี่ยนหน้าแล้วปิดลิ้นชัก + เลื่อนกลับบนสุด + ย้ายโฟกัสไปเนื้อหา (ผู้ใช้คีย์บอร์ด/โปรแกรมอ่านหน้าจอ)
  useEffect(() => {
    setDrawer(false)
    document.getElementById('main')?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [location.pathname])

  useEffect(() => {
    if (!drawer) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [drawer])

  if (user === undefined) {
    return (
      <div className="page" role="status" aria-live="polite">
        <p className="muted">กำลังตรวจสอบการเข้าสู่ระบบ…</p>
      </div>
    )
  }
  if (user === null) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }

  const groups = visibleMenu(user.role, { manageUsers: user.can_manage_users })
  const initial = Array.from(user.fullname.trim())[0] ?? '?'
  const slug = location.pathname.replace(/^\/+/, '').split('/')[0] ?? ''
  const currentTitle = slug === 'account' ? 'บัญชีของฉัน' : (findMenuItem(slug)?.label ?? 'VC-Insure')

  return (
    <div className="app">
      <a className="skip-link" href="#main">
        ข้ามไปยังเนื้อหาหลัก
      </a>
      <header className="topbar">
        <div className="topbar__inner">
          <div className="topbar__brand">
            <Link to="/" aria-label="VC-Insure หน้าแรก">
              <img className="topbar__logo" src={`${import.meta.env.BASE_URL}logo-mark.png`} alt="โรงพยาบาลวชิระภูเก็ต" />
            </Link>
            <p className="topbar__name">VC-Insure · ติดตามการเบิกจ่ายสิทธิ UC</p>
          </div>
          <div className="topbar__user">
            <Link to="/account" className="userchip" aria-label="บัญชีของฉัน">
              <span className="userchip__avatar" aria-hidden="true">
                {initial}
              </span>
              <span className="userchip__name">{user.fullname}</span>
              <span className="userchip__role">{ROLE_LABEL[user.role]}</span>
            </Link>
            <button type="button" className="iconbtn" onClick={logout} aria-label="ออกจากระบบ">
              <IconLogout />
              <span className="iconbtn__label" aria-hidden="true">
                ออกจากระบบ
              </span>
            </button>
          </div>
        </div>
      </header>

      <div className="workspace">
        <div className="workspace__bar">
          <button
            type="button"
            className="iconbtn"
            aria-expanded={drawer}
            aria-controls="sidebar"
            onClick={() => setDrawer(true)}
          >
            <IconMenu />
            <span>เมนู</span>
          </button>
          <span className="workspace__bar-title">{currentTitle}</span>
        </div>
        {drawer && <div className="sidebar-backdrop" aria-hidden="true" onClick={() => setDrawer(false)} />}

        <aside id="sidebar" className={`sidebar${drawer ? ' sidebar--open' : ''}`} aria-label="เมนูระบบ">
          <div className="sidebar__head">
            <div className="sidebar__unit">
              <p className="sidebar__unit-name">{user.fullname}</p>
              <span className="chip">{ROLE_LABEL[user.role]}</span>
            </div>
            <button type="button" className="iconbtn sidebar__close" onClick={() => setDrawer(false)}>
              <IconClose />
              <span className="sr-only">ปิดเมนู</span>
            </button>
          </div>
          <nav className="sidebar__nav" aria-label="เมนูหลัก">
            {groups.map((g, gi) => (
              <div className="sidebar__group" key={g.label ?? gi}>
                {g.label && <p className="sidebar__group-label">{g.label}</p>}
                <ul>
                  {g.items.map((item) => (
                    <li key={item.slug}>
                      <NavLink to={`/${item.slug}`} end={item.slug === ''} className="sidebar__link">
                        <item.icon />
                        <span>{item.label}</span>
                        {!item.ready && <span className="sidebar__soon">เร็วๆ นี้</span>}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <div className="sidebar__group">
              <p className="sidebar__group-label">บัญชี</p>
              <ul>
                <li>
                  <NavLink to="/account" className="sidebar__link">
                    <IconUser />
                    <span>บัญชีของฉัน</span>
                  </NavLink>
                </li>
              </ul>
            </div>
          </nav>
        </aside>

        <div className="workspace__content">
          <main id="main" tabIndex={-1} className="app__main">
            <Outlet />
          </main>
        </div>
      </div>
      <Credit />
    </div>
  )
}
