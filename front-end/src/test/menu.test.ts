import { describe, expect, it } from 'vitest'
import { hasRole } from '@/lib/roles'
import { visibleMenu } from '@/menu'

const slugs = (role: Parameters<typeof visibleMenu>[0]) => visibleMenu(role).flatMap((g) => g.items.map((i) => i.slug))

describe('hasRole', () => {
  it('ลำดับสิทธิ์ viewer < staff < lead < admin < superadmin', () => {
    expect(hasRole('superadmin', 'admin')).toBe(true)
    expect(hasRole('admin', 'superadmin')).toBe(false)
    expect(hasRole('admin', 'lead')).toBe(true)
    expect(hasRole('lead', 'lead')).toBe(true)
    expect(hasRole('staff', 'lead')).toBe(false)
    expect(hasRole(undefined, 'viewer')).toBe(false)
  })
})

describe('visibleMenu', () => {
  it('ผู้ชมเห็นเฉพาะหน้าสรุปและข้อมูลอ้างอิง ไม่เห็นงานเคลมหรือตั้งค่า', () => {
    const s = slugs('viewer')
    expect(s).toContain('codes')
    expect(s).toContain('funds')
    expect(s).not.toContain('rep-upload')
    expect(s).not.toContain('users')
  })

  it('เจ้าหน้าที่เห็นงานเคลม แต่ไม่เห็นเมนูผู้ดูแลระบบ', () => {
    const s = slugs('staff')
    expect(s).toContain('rep-upload')
    expect(s).toContain('pre-submit')
    expect(s).not.toContain('users')
    expect(s).not.toContain('audit')
  })

  it('เจ้าหน้าที่เห็นและจัดการ สิทธิการรักษา + รายการพิเศษ (ADP) ได้ ผู้ดูข้อมูลไม่เห็น และไม่มีเมนูงานของฉัน/งวดส่ง', () => {
    expect(slugs('staff')).toEqual(expect.arrayContaining(['schemes', 'adp-items']))
    expect(slugs('staff')).not.toContain('usage')
    expect(slugs('viewer')).not.toContain('schemes')
    expect(slugs('viewer')).not.toContain('adp-items')
    expect(slugs('superadmin')).not.toContain('my-work')
    expect(slugs('superadmin')).not.toContain('batches')
  })

  it('เมนูผู้ใช้งานต้องมีสิทธิ์จัดการผู้ใช้ด้วย (ไม่ใช่แอดมินทุกคน)', () => {
    expect(slugs('admin')).not.toContain('users')
    expect(slugs('superadmin')).not.toContain('users')
    expect(visibleMenu('admin', { manageUsers: true }).flatMap((g) => g.items.map((i) => i.slug))).toContain('users')
    expect(visibleMenu('staff', { manageUsers: true }).flatMap((g) => g.items.map((i) => i.slug))).not.toContain('users')
  })

  it('แอดมินเห็นครบ และไม่มีกลุ่มว่าง', () => {
    const groups = visibleMenu('admin', { manageUsers: true })
    expect(groups.flatMap((g) => g.items.map((i) => i.slug))).toEqual(expect.arrayContaining(['users', 'audit', 'schemes']))
    expect(groups.every((g) => g.items.length > 0)).toBe(true)
  })

  it('ผู้ดูแลสูงสุดเห็นเมนูตั้งค่าครบ', () => {
    expect(slugs('superadmin')).toEqual(expect.arrayContaining(['audit', 'schemes']))
  })

  it('slug เป็น ASCII ล้วนและไม่ซ้ำกัน', () => {
    const all = visibleMenu('admin').flatMap((g) => g.items.map((i) => i.slug))
    expect(new Set(all).size).toBe(all.length)
    expect(all.every((s) => /^[a-z-]*$/.test(s))).toBe(true)
  })
})
