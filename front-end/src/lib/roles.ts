import type { Role } from '@/lib/api'

export const ROLE_LABEL: Record<Role, string> = {
  viewer: 'ผู้ชม (ผู้บริหาร)',
  staff: 'เจ้าหน้าที่เคลม',
  lead: 'หัวหน้างาน',
  admin: 'ผู้ดูแลระบบ',
  superadmin: 'ผู้ดูแลสูงสุด',
}

export const ROLES: Role[] = ['viewer', 'staff', 'lead', 'admin', 'superadmin']

const RANK: Record<Role, number> = { viewer: 1, staff: 2, lead: 3, admin: 4, superadmin: 5 }

/** บทบาทนี้อยู่ในระดับ `min` หรือสูงกว่าไหม (เป็นแค่ UX — back-end ตรวจสิทธิ์เองเสมอ) */
export function hasRole(role: Role | undefined, min: Role): boolean {
  return role !== undefined && RANK[role] >= RANK[min]
}
