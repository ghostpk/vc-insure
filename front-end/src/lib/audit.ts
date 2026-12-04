import type { AuditLevel } from '@/lib/api'

/** ป้ายระดับกฎตรวจก่อนส่ง — มีข้อความเสมอ ไม่สื่อด้วยสีอย่างเดียว */
export const LEVEL_LABEL: Record<AuditLevel, string> = { block: 'ห้ามส่ง', warn: 'ควรตรวจ' }

export const levelBadge = (lv: AuditLevel | undefined) => (lv === 'warn' ? 'badge--warn' : 'badge--danger')

export interface AuditRuleHint {
  name: string
  cCodes?: string
  fix: string
}

/** ความหมายย่อของรหัสกฎตรวจก่อนส่ง (PA) — ตรงกับ back-end/models/audit_rules.php */
export const AUDIT_RULE_HINT: Record<string, AuditRuleHint> = {
  PA01: {
    name: 'เลขบัตรประชาชนไม่ถูกต้อง/ว่าง',
    cCodes: 'C104, 116–119, 137–141',
    fix: 'แก้เลขบัตร 13 หลักในทะเบียนผู้ป่วย HOSxP ให้ตรงบัตรจริง',
  },
  PA02: {
    name: 'ไม่มีรหัสโรคหลัก หรือรูปแบบ ICD-10 ผิด',
    cCodes: 'C201, C202',
    fix: 'ให้แพทย์/ผู้ให้รหัสบันทึกรหัสโรคหลัก (ICD-10) ใน HOSxP',
  },
  PA03: {
    name: 'ไม่มี Authen Code (ยังไม่ปิดสิทธิ)',
    cCodes: 'C349',
    fix: 'ยืนยันตัวตนปิดสิทธิ (บัตรประชาชน/แอป สปสช.) แล้วบันทึกใน HOSxP',
  },
  PA04: {
    name: 'ไม่มีค่าใช้จ่าย (ยอดรวม 0 บาท)',
    cCodes: 'C301, C302, C304',
    fix: 'ตรวจว่าบันทึกค่ายา/ค่าบริการครบหรือไม่ ถ้าไม่ได้รับบริการไม่ต้องส่ง',
  },
  PA08: {
    name: 'สิทธิ UC แต่ไม่มีหน่วยบริการหลัก (hospmain)',
    cCodes: 'C541',
    fix: 'ตรวจสิทธิออนไลน์แล้วบันทึกหน่วยบริการหลัก/รองของ visit ให้ตรง',
  },
  PA09: {
    name: 'สิทธิ (pttype) ยังไม่ได้จับคู่สิทธิหลัก',
    fix: 'ไปที่ ตั้งค่า › สิทธิการรักษา เพื่อจับคู่ pttype กับสิทธิหลัก',
  },
  PA10: {
    name: 'รหัสโรคผิดหลักการให้รหัส (เช่น V–Y เป็นโรคหลัก)',
    cCodes: 'C206, C211, C800',
    fix: 'ให้ผู้ให้รหัสแก้ใน HOSxP: สาเหตุภายนอก (V–Y) ใช้เป็นโรครองคู่กับ S/T',
  },
  PA11: {
    name: 'รหัสโรคไม่สอดคล้องกับเพศ/อายุ หรือขาดข้อมูลเพศ/อายุ',
    cCodes: 'C102–103, 204–205, 801–802',
    fix: 'ตรวจเพศ วันเกิด และรหัสโรคใน HOSxP ว่าตรงตัวผู้ป่วย',
  },
  PA12: {
    name: 'อาจส่งซ้ำ (คนเดียวกัน วันเดียวกัน โรคหลักเดียวกัน)',
    cCodes: 'C152, C179',
    fix: 'ตรวจว่าเป็นการมาครั้งเดียวกันหรือไม่ ถ้าใช่ส่งเพียงรายการเดียว',
  },
  PA13: {
    name: 'รหัสโรคร่วมขัดกัน (เช่น I11.9+I50, I12.9+N18)',
    cCodes: 'C215, C216, C811',
    fix: 'ใช้รหัสรวมที่ถูกต้อง (เช่น I11.0, I12.0 หรือตัด R73 เมื่อเป็นเบาหวาน)',
  },
  PA18: {
    name: 'อุบัติเหตุ/ฉุกเฉินนอกหน่วยประจำ แต่ยังไม่ระบุ UCAE',
    cCodes: 'C512',
    fix: 'ระบุ "เงื่อนไขการเรียกเก็บ" (UCAE) ใน HOSxP ให้ตรงเงื่อนไข OPAE',
  },
  PA19: {
    name: 'อุบัติเหตุจากการขนส่ง — ต้องใช้ พ.ร.บ. ก่อน',
    fix: 'ถ้าเป็นอุบัติเหตุจราจร ต้องเบิก พ.ร.บ. จนครบวงเงินก่อน ส่วนเกินจึงเบิก UC',
  },
  PA20: {
    name: 'สิทธิ UC แต่ทุกรายการบันทึกเป็นชำระเอง',
    fix: 'ตรวจ paidst ใน HOSxP ถ้าเบิกกับสิทธิได้ให้แก้เป็นลูกหนี้สิทธิ (02)',
  },
  PA23: {
    name: 'มี LAB นอกหน่วย (SPECC) แต่โรคไม่อยู่ในกลุ่มเรื้อรัง',
    fix: 'ตรวจและเพิ่มรหัสโรคเรื้อรังตามเกณฑ์ (E10–E14, I10–I15, I20–I25, J41–J44, I60–I64)',
  },
  PA24: {
    name: 'รายการ PP ที่ต้องส่งผ่านระบบ KTB (ไม่ใช่ e-Claim)',
    cCodes: 'C995, C631',
    fix: 'ส่งเบิกรายการนี้ผ่านระบบ KTB เพื่อป้องกันการติด C ใน e-Claim',
  },
  PA25: {
    name: 'รายการ PP อายุหรือเพศไม่ตรงกลุ่มเป้าหมาย',
    fix: 'ตรวจอายุ เพศ และรหัสโรคให้ตรงกลุ่มเป้าหมายตามประกาศ PP Fee Schedule',
  },
}

/** กลุ่มข้อมูลที่ถูกแก้ใน HOSxP หลังส่งเบิก (ตรงกับ back-end/models/case_change.php) */
export const CHANGE_FIELD_LABEL: Record<string, string> = {
  income: 'ค่าใช้จ่ายรวม',
  pay: 'ยอดเบิกกับสิทธิ/จ่ายเอง',
  pdx: 'รหัสโรค',
  scheme: 'สิทธิ (pttype)',
  authen: 'รหัสปิดสิทธิ/โครงการ',
  hosp: 'หน่วยบริการ',
  cid: 'เลขบัตร',
  patient: 'HN/เพศ/อายุ',
  items: 'รายการค่าใช้จ่าย/รายการพิเศษ',
}

export function formatAuditTooltip(prefix: string, codes: string[]): string {
  const lines = codes.map((code) => {
    const info = AUDIT_RULE_HINT[code]
    if (!info) return code
    return `${code}: ${info.name}${info.cCodes ? ` (${info.cCodes})` : ''}`
  })
  return `${prefix}\n${lines.join('\n')}`
}
