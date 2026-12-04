import type { ComponentType, SVGProps } from 'react'
import type { Role } from '@/lib/api'
import { hasRole } from '@/lib/roles'
import {
  IconBook,
  IconCases,
  IconChart,
  IconDashboard,
  IconHistory,
  IconSettings,
  IconShieldCheck,
  IconUpload,
  IconUsers,
} from '@/components/icons'

/**
 * เมนูเป็นข้อมูล — เพิ่มที่เดียวโผล่ทั้ง sidebar และทางลัดหน้าแรก
 *  slug   ASCII ล้วน = path ของหน้า (/สลัก)
 *  minRole  บทบาทต่ำสุดที่เห็นเมนู (UX เท่านั้น — back-end ตรวจสิทธิ์เอง)
 *  ready  false = เปิดหน้า "กำลังพัฒนา" บอกว่าจะมาในรุ่นไหน (ตาม doc/DEV-PLAN.md)
 */
export interface MenuItem {
  slug: string
  label: string
  icon: ComponentType<SVGProps<SVGSVGElement>>
  minRole: Role
  /** ต้องมีสิทธิ์พิเศษเพิ่มจากบทบาท (back-end เป็นผู้กำหนด: user.can_manage_users) */
  needs?: 'manage_users'
  ready: boolean
  /** รุ่นที่จะเปิดใช้ ถ้ายังไม่พร้อม */
  release?: string
  desc: string
}

export interface MenuGroup {
  label: string | null
  items: MenuItem[]
}

export const MENU: MenuGroup[] = [
  {
    label: null,
    items: [
      { slug: '', label: 'หน้าแรก', icon: IconDashboard, minRole: 'viewer', ready: true, desc: 'ภาพรวมและทางลัด' },
    ],
  },
  {
    label: 'งานเคลม',
    items: [
      { slug: 'rep-upload', label: 'อัปโหลดไฟล์ REP', icon: IconUpload, minRole: 'staff', ready: true, desc: 'ลากไฟล์ตอบกลับจาก e-Claim แล้วดูตัวอย่างก่อนบันทึก' },
      { slug: 'rep-issues', label: 'เคสที่ติดจาก REP', icon: IconShieldCheck, minRole: 'staff', ready: true, desc: 'เคสที่ สปสช. ไม่ผ่าน/ปฏิเสธ พร้อมความหมายรหัสและวิธีแก้ ให้ทันก่อนครบกำหนดส่ง' },
      { slug: 'cases', label: 'รายการเคส', icon: IconCases, minRole: 'staff', ready: true, desc: 'เคส UC ผู้ป่วยนอกที่ดึงจาก HOSxP พร้อมสถานะการเบิกและผล REP' },
      { slug: 'pre-submit', label: 'ตรวจก่อนส่ง', icon: IconShieldCheck, minRole: 'staff', ready: true, desc: 'เคสที่ข้อมูลใน HOSxP จะทำให้ติดรหัส C ถ้าส่งไปตอนนี้ แยกเป็น "ห้ามส่ง" และ "ควรตรวจ" (เพศ/อายุกับรหัสโรค ส่งซ้ำ พ.ร.บ. ฯลฯ) พร้อมวิธีแก้' },
    ],
  },
  {
    label: 'ผลการเบิก',
    items: [
      { slug: 'funds', label: 'ผลรายกองทุน', icon: IconChart, minRole: 'viewer', ready: true, desc: 'ยอดเรียกเก็บ-ชดเชยรายกองทุน เงื่อนไข และเหตุที่ไม่ผ่าน' },
      { slug: 'monthly', label: 'สรุปรายเดือนตามปีงบ', icon: IconChart, minRole: 'viewer', ready: true, desc: 'กราฟผู้ใช้บริการแต่ละเดือน เลือกปีงบหรือเดือนได้ พร้อมยอดที่ควรเบิกเทียบกับที่ได้รับชดเชยตาม REP' },
      { slug: 'unsent', label: 'เคสที่ยังไม่มีผล REP', icon: IconChart, minRole: 'viewer', ready: true, desc: 'เงินที่อาจหลุดการส่งเบิก: เคสที่ดึงจาก HOSxP แล้วแต่ยังไม่มีผล REP แยกตามอายุ สิทธิ เดือน และกำหนดส่ง' },
    ],
  },
  {
    label: 'ข้อมูลอ้างอิง',
    items: [
      { slug: 'fund-rules', label: 'เงื่อนไขรายกองทุน', icon: IconBook, minRole: 'viewer', ready: true, desc: 'สรุปเงื่อนไขการเบิก อัตราจ่าย ช่องทางส่ง และรหัส C ที่พบบ่อยของแต่ละกองทุน' },
      { slug: 'codes', label: 'ค้นรหัส C / DENY', icon: IconBook, minRole: 'viewer', ready: true, desc: 'ความหมายและวิธีแก้ของรหัสที่ สปสช. ตอบกลับ' },
    ],
  },
  {
    label: 'ตั้งค่า',
    items: [
      { slug: 'schemes', label: 'สิทธิการรักษา', icon: IconSettings, minRole: 'staff', ready: true, desc: 'ดึงสิทธิ (pttype) จาก HOSxP แล้วจับคู่เป็นสิทธิหลัก/ย่อย' },
      { slug: 'adp-items', label: 'รายการพิเศษ (ADP)', icon: IconSettings, minRole: 'staff', ready: true, desc: 'รหัสรายการ (icode) ใน HOSxP ที่ผูกกับกองทุนเฉพาะ เช่น ส่งยาถึงบ้าน Telemed LAB นอกหน่วย' },
      { slug: 'users', label: 'ผู้ใช้งาน', icon: IconUsers, minRole: 'admin', needs: 'manage_users', ready: true, desc: 'ค้นรายชื่อจาก HOSxP แล้วกดเพิ่มผู้เข้าใช้ระบบ กำหนดบทบาท ปลดล็อกบัญชี (เฉพาะผู้ที่ได้รับมอบหมาย)' },
      { slug: 'usage', label: 'สถิติการใช้งาน', icon: IconChart, minRole: 'superadmin', ready: true, desc: 'ใครเข้าใช้ระบบเมื่อไร ใช้อะไรบ้าง ช่วงเวลาที่ใช้มาก (เฉพาะผู้ดูแลสูงสุด)' },
      { slug: 'audit', label: 'บันทึกการใช้งาน', icon: IconHistory, minRole: 'admin', ready: true, desc: 'ใครทำอะไรกับอะไรเมื่อไร' },
    ],
  },
]

/** เมนูที่บทบาทนี้เห็น (ทิ้งกลุ่มที่ว่าง) */
export function visibleMenu(role: Role | undefined, caps: { manageUsers?: boolean } = {}): MenuGroup[] {
  const allowed = (i: MenuItem) => hasRole(role, i.minRole) && (i.needs !== 'manage_users' || caps.manageUsers === true)
  return MENU.map((g) => ({ ...g, items: g.items.filter(allowed) })).filter(
    (g) => g.items.length > 0,
  )
}

export function findMenuItem(slug: string): MenuItem | undefined {
  for (const g of MENU) {
    const found = g.items.find((i) => i.slug === slug)
    if (found) return found
  }
  return undefined
}
