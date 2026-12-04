import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { IconSearch } from '@/components/icons'

type Category = 'all' | 'hc' | 'ae' | 'pp' | 'ipd' | 'inst' | 'other'
type Channel = 'e-Claim' | 'KTB' | 'NPRP' | 'KTB / e-Claim' | 'เหมาจ่ายรายหัว' | 'e-Claim / 43 แฟ้ม'

interface FundRuleDoc {
  id: string
  category: Exclude<Category, 'all'>
  code: string
  name: string
  channel: Channel
  rate: string
  conditions: string[]
  codesHint: string
  paRules: string[]
  cCodes: string[]
}

interface PpItemDoc {
  no: string
  name: string
  target: string
  dx: string
  channel: 'e-Claim' | 'KTB' | 'NPRP' | 'KTB / e-Claim'
  note: string
}

const TABS: { id: Category; label: string }[] = [
  { id: 'all', label: 'ทั้งหมด' },
  { id: 'hc', label: 'OPD / บริการเฉพาะ (HC)' },
  { id: 'ae', label: 'อุบัติเหตุ-ฉุกเฉิน (AE)' },
  { id: 'pp', label: 'ส่งเสริมป้องกัน (PP)' },
  { id: 'inst', label: 'อุปกรณ์ / ยาเฉพาะ' },
  { id: 'ipd', label: 'ผู้ป่วยใน (IPD)' },
  { id: 'other', label: 'สิทธิอื่น' },
]

const CHANNEL_BADGE: Record<string, string> = {
  'e-Claim': 'badge--dispatcher',
  KTB: 'badge--admin',
  NPRP: 'badge--porter',
  'KTB / e-Claim': 'badge--admin',
  'e-Claim / 43 แฟ้ม': 'badge--dispatcher',
  'เหมาจ่ายรายหัว': 'badge--neutral',
}

const FUND_RULES: FundRuleDoc[] = [
  {
    id: 'walkin',
    category: 'hc',
    code: 'HC16 · WALKIN',
    name: '30 บาทรักษาทุกที่ (OP Anywhere)',
    channel: 'e-Claim',
    rate: 'Fee Schedule / Point system (ในจังหวัดเดียวกันตกกอง OP ของหน่วยประจำ)',
    conditions: [
      'สิทธิ UC (UCS/WEL) ที่มีหน่วยบริการประจำ (hospmain) ไม่ใช่ รพ.วชิระภูเก็ต (10741)',
      'มีเหตุสมควรข้ามจังหวัด และต้องปิดสิทธิ/ยืนยันตัวตน (Authen Code) เมื่อสิ้นสุดบริการ',
      'บันทึก ADP TYPE=5, CODE=walkin ในแฟ้ม 16 แฟ้ม',
    ],
    codesHint: 'hospmain ≠ 10741 · ADP walkin',
    paRules: ['PA03', 'PA08'],
    cCodes: ['C349', 'C541', 'H16'],
  },
  {
    id: 'cancer',
    category: 'hc',
    code: 'HC16 · CANCER',
    name: 'มะเร็งรับบริการได้ทุกที่ (Cancer Anywhere)',
    channel: 'e-Claim',
    rate: 'Fee Schedule / ตามรายการที่ สปสช. ประกาศ',
    conditions: [
      'ผู้ป่วยสิทธิ UC ที่ได้รับการวินิจฉัยโรคมะเร็ง (รหัส ICD-10 ขึ้นต้นด้วย C)',
      'บันทึก ADP TYPE=5, CODE=cancer และปิดสิทธิ (Authen Code)',
    ],
    codesHint: 'ICD-10: C00–C97 (โรคหลักหรือโรครอง)',
    paRules: ['PA02', 'PA03'],
    cCodes: ['C349'],
  },
  {
    id: 'drug-delivery',
    category: 'hc',
    code: 'HC14 · DRUG_DELIVERY',
    name: 'ค่าจัดส่งยาถึงบ้าน (Home Delivery)',
    channel: 'e-Claim',
    rate: '50 บาท/ครั้ง',
    conditions: [
      'สิทธิ UC โรคไม่ซับซ้อน ผู้ป่วยสมัครใจรับยาทางไปรษณีย์/จัดส่งถึงบ้าน',
      'ปิดสิทธิ (Authen Code) และบันทึกหมวด 19 / ADP TYPE=3 CODE=DRUG (icode 3034119)',
    ],
    codesHint: 'icode 3034119 (ตั้งค่าได้ที่ รายการพิเศษ ADP)',
    paRules: ['PA03'],
    cCodes: ['C349'],
  },
  {
    id: 'telemed',
    category: 'hc',
    code: 'HC15 · TELEMED',
    name: 'บริการสาธารณสุขทางไกล (Telemedicine)',
    channel: 'e-Claim',
    rate: '50 บาท/ครั้ง (กลุ่ม 42 โรค H40: แนะนำ 100 / รักษา 320 บาท ไม่เกิน 2 ครั้ง/เดือน)',
    conditions: [
      'สิทธิ UC โรคเรื้อรังรายเก่า อาการคงที่ หน่วยบริการขึ้นทะเบียน H24 (หรือ H40 สำหรับ 42 กลุ่มโรค)',
      'ปิดสิทธิ (Authen Code) และบันทึกหมวด 19 / ADP TYPE=3 CODE=TELEMED (icode 3032990)',
    ],
    codesHint: 'icode 3032990 (ตั้งค่าได้ที่ รายการพิเศษ ADP)',
    paRules: ['PA03'],
    cCodes: ['C349'],
  },
  {
    id: 'specc',
    category: 'hc',
    code: 'HC · SPECC',
    name: 'ค่าเก็บสิ่งส่งตรวจ LAB นอกหน่วยบริการ',
    channel: 'e-Claim',
    rate: '80 บาท/ครั้ง',
    conditions: [
      'ผู้ป่วยสิทธิ UC โรคเรื้อรังรายเก่า เจาะเลือด/เก็บสิ่งส่งตรวจที่หน่วยผ่านเกณฑ์กรมวิทย์ฯ',
      'ต้องมีรหัสโรคกลุ่มเรื้อรัง: เบาหวาน (E10–E14), ความดัน (I10–I15), หัวใจขาดเลือด (I20–I25), COPD (J41–J44), หลอดเลือดสมอง (I60–I64)',
      'บันทึกหมวด 19 / ADP TYPE=3 CODE=SPECC (icode 3034580)',
    ],
    codesHint: 'icode 3034580 · โรคเรื้อรัง 5 กลุ่ม',
    paRules: ['PA23'],
    cCodes: [],
  },
  {
    id: 'ophc',
    category: 'hc',
    code: 'HC01/02 · OPHC',
    name: 'ค่าใช้จ่ายสูงผู้ป่วยนอก / ยาบัญชี จ(2)',
    channel: 'e-Claim',
    rate: 'ตามรายการประกาศ (Fee Schedule / Drug Catalog)',
    conditions: [
      'รายการยา/หัตถการที่เข้าเกณฑ์ค่าใช้จ่ายสูงต้องบันทึกในหน้าค่าใช้จ่ายสูงและมีรหัส TMT/24 หลักครบ',
      'ตรวจสอบข้อบ่งชี้และเอกสารแนบตามเงื่อนไขของยา จ(2) หรือหัตถการเฉพาะ (เช่น CAG/PCI ต้องส่ง Data Form)',
    ],
    codesHint: 'ผูก icode กลุ่ม HC_HIGH_COST ได้ที่ ตั้งค่า › รายการพิเศษ',
    paRules: ['PA04'],
    cCodes: ['C549', 'C187', 'C192', 'G47'],
  },
  {
    id: 'opae',
    category: 'ae',
    code: 'AE04 · OPAE',
    name: 'ผู้ป่วยนอกอุบัติเหตุ / ฉุกเฉิน นอกหน่วยบริการประจำ',
    channel: 'e-Claim',
    rate: 'Fee Schedule ตามประกาศ (อาจปรับเป็น Point หากเกินวงเงิน)',
    conditions: [
      'อุบัติเหตุหรือฉุกเฉินข้ามจังหวัดกับหน่วยบริการประจำ (ไม่จำกัดครั้ง) หรือกรณีเข้าเงื่อนไขตามคู่มือ สปสช.',
      'ต้องระบุ "เงื่อนไขการเรียกเก็บ" (UCAE) ให้ตรงทุกครั้ง หากว่างหรือผิดเงื่อนไขจะติด C512',
      'กรณีอุบัติเหตุจราจร (V01–V89) ต้องใช้สิทธิ พ.ร.บ. ผู้ประสบภัยจากรถจนครบวงเงินก่อน ส่วนเกินจึงเบิก UC',
    ],
    codesHint: 'ICD-10: S00–T98 นอก hospmain · ระบุ ucae_code',
    paRules: ['PA18', 'PA19', 'PA10'],
    cCodes: ['C512', 'C206'],
  },
  {
    id: 'herb',
    category: 'inst',
    code: 'HC22 · HERB_FS',
    name: 'ยาสมุนไพรในบัญชียาหลัก 32 กลุ่ม & แพทย์แผนไทย',
    channel: 'e-Claim / 43 แฟ้ม',
    rate: 'ยาสมุนไพรจ่ายต่อ course เต็ม 1 บาท/Point · นวด 200 / ประคบ 150 / นวด+ประคบ 250 Point',
    conditions: [
      'มีรหัสโรค ICD-10 / ICD-10-TM ตรงตามกลุ่มโรคที่กำหนด และบันทึกรหัสยา TMT/TTMT ครบถ้วน',
      'ปิดสิทธิ (Authen Code) ทุกครั้ง (พอกเข่าอายุ ≥ 40 ปี M17/U57.53 ไม่เกิน 5 ครั้งใน 2 สัปดาห์)',
    ],
    codesHint: 'ผูก icode กลุ่ม HERB ได้ที่ ตั้งค่า › รายการพิเศษ',
    paRules: ['PA03'],
    cCodes: ['C349'],
  },
  {
    id: 'inst',
    category: 'inst',
    code: 'INST · OPINST / IPINST',
    name: 'อวัยวะเทียมและอุปกรณ์ในการบำบัดรักษาโรค',
    channel: 'e-Claim',
    rate: 'ตามรหัสอุปกรณ์และเพดานราคาที่ สปสช. กำหนด',
    conditions: [
      'รหัสหัตถการ ICD-9-CM ต้องตรงกับข้อบ่งชี้ของอุปกรณ์ (ไม่ตรง → Deny I04)',
      'จำนวนชิ้นไม่เกินเกณฑ์ต่อครั้ง/ต่อปี (เกิน → Deny I05) กรณีอุทธรณ์ต้องแนบ Operative note + Sticker อุปกรณ์',
    ],
    codesHint: 'ผูก icode กลุ่ม INST ได้ที่ ตั้งค่า › รายการพิเศษ',
    paRules: ['PA02'],
    cCodes: ['C825', 'Deny I04', 'Deny I05'],
  },
  {
    id: 'ipd',
    category: 'ipd',
    code: 'IP · DRG v6',
    name: 'ผู้ป่วยในทั่วไป / ฉุกเฉินวิกฤต / Home Ward',
    channel: 'e-Claim',
    rate: 'ในเขตเบื้องต้น 8,350 บาท/AdjRW · รับส่งต่อข้ามเขต 9,600 บาท/AdjRW',
    conditions: [
      'อยู่ รพ. < 2 ชม. นับเป็น OPD (ยกเว้น Dead, Refer, Escape, Against Advice) · OPD แล้ว Admit ใน 24 ชม. ให้เบิกเป็น IPD',
      'กรณีไม่อยู่ รพ. เกิน 24 ชม. ต้องหักเป็นวันลากลับบ้าน (Leave day)',
      'Home Ward ครอบคลุม 11 กลุ่มโรคเรื้อรัง/จิตเวช/ยาเสพติด ต้องทำ Authen ก่อนบริการและบันทึก AMED',
    ],
    codesHint: 'DRG v6 · AdjRW · Discharge status',
    paRules: ['PA01', 'PA02', 'PA11', 'PA13'],
    cCodes: ['C104', 'C201', 'C215'],
  },
  {
    id: 'pp-overview',
    category: 'pp',
    code: 'PP · Fee Schedule',
    name: 'บริการสร้างเสริมสุขภาพและป้องกันโรค (PP 18 กลุ่ม)',
    channel: 'KTB / e-Claim',
    rate: 'ตามอัตรา Fee Schedule (เช่น ฝากครรภ์ 360 บ./ครั้ง, อัลตราซาวด์ 400 บ./ครรภ์)',
    conditions: [
      'ต้องตรวจ "ช่องทางส่งเบิก" ให้ตรง (ดูตาราง PP 18 กลุ่มด้านล่าง) — รายการ KTB/NPRP ห้ามส่งเข้า e-Claim (ติด C995/C631)',
      'อายุ เพศ รหัสโรค และความถี่ต้องตรงกลุ่มเป้าหมาย (เช่น อัลตราซาวด์ฝากครรภ์ได้ 1 ครั้ง/การตั้งครรภ์ เกิน → C634)',
      'ฝากครรภ์ครั้งแรกต้องบันทึก LMP และผลแล็บให้ครบ (ไม่ครบ → C600–C603)',
    ],
    codesHint: 'Z30, Z32–Z36, Z39, Z121, Z124, Z131, Z136 ฯลฯ',
    paRules: ['PA24', 'PA25', 'PA11'],
    cCodes: ['C995', 'C631', 'C634', 'C217', 'C600–603'],
  },
  {
    id: 'other-schemes',
    category: 'other',
    code: 'OFC / LGO / BKK / SSS / FWF',
    name: 'สิทธิอื่นที่ติดตามคู่กันในระบบ',
    channel: 'เหมาจ่ายรายหัว',
    rate: 'ตามเกณฑ์แต่ละกองทุนต้นสังกัด',
    conditions: [
      'ข้าราชการ (OFC): ผู้ป่วยนอกต้องมี Approval Code ก่อนส่งเบิกกรมบัญชีกลาง',
      'ข้าราชการ อปท. (LGO) / กทม. (BKK): ส่งใน e-Claim ตามสิทธิจริงและตรวจรหัสอนุมัติ',
      'ประกันสังคม (SSS): ผู้ป่วยนอกเหมาจ่ายรายหัวให้ รพ. ไม่ส่งเบิกรายครั้ง (ส่งเบิกเฉพาะ IPD ค่าใช้จ่ายสูง AdjRW ≥ 2)',
      'ต่างด้าว (FWF): ตรวจเงื่อนไขตามแนวทาง สสจ. / กระทรวงสาธารณสุข',
    ],
    codesHint: 'ตั้งค่าจับคู่สิทธิได้ที่ ตั้งค่า › สิทธิการรักษา',
    paRules: ['PA09'],
    cCodes: [],
  },
]

const PP_LIST: PpItemDoc[] = [
  { no: '1', name: 'คัดกรองมะเร็งปากมดลูก (Pap / VIA / HPV)', target: 'หญิงไทย 30–59 ปี (1 ครั้ง/5 ปี)', dx: 'Z014, Z124, R876', channel: 'KTB', note: 'Colposcopy ส่งได้ทั้ง KTB และ e-Claim' },
  { no: '2', name: 'ฝากครรภ์ (ANC + แล็บ + อัลตราซาวด์ + ช่องปาก)', target: 'หญิงตั้งครรภ์ทุกวัย', dx: 'Z320, Z321, Z34–Z36', channel: 'e-Claim', note: 'อัลตราซาวด์ 1 ครั้ง/ครรภ์ (เกิน → C634), บันทึก LMP' },
  { no: '3', name: 'ตรวจหลังคลอด + Triferdine', target: 'หญิงหลังคลอด (≤ 3 ครั้ง/คลอด)', dx: 'Z390–Z392', channel: 'e-Claim', note: 'ยา ≤ 2 ครั้ง' },
  { no: '4', name: 'วางแผนครอบครัว (ยาเม็ด/ฉีด/ห่วง/ฝังยา/ถุงยาง)', target: 'วัยเจริญพันธุ์', dx: 'Z30', channel: 'KTB / e-Claim', note: 'ถุงยางส่ง KTB · อื่นๆ ส่ง e-Claim (ตรวจหัตถการกัน C217)' },
  { no: '5', name: 'ยุติการตั้งครรภ์ด้วยยา', target: '1 ครั้ง/ครรภ์ (ขึ้นทะเบียนกรมอนามัย)', dx: 'O049', channel: 'e-Claim', note: 'หน่วยบริการต้องขึ้นทะเบียน' },
  { no: '6', name: 'แว่นตาเด็ก', target: 'เด็กอายุ 3–12 ปี', dx: 'Z135', channel: 'e-Claim', note: 'ตามความจำเป็น' },
  { no: '7', name: 'คัดกรองมะเร็งช่องปาก', target: 'อายุ ≥ 40 ปี', dx: 'Z128', channel: 'e-Claim', note: '' },
  { no: '8–9', name: 'คัดกรองโลหิตจาง CBC / ยาเสริมธาตุเหล็ก', target: 'หญิง 13–24 ปี (CBC) / 13–45 ปี (ยา)', dx: 'Z138, Z130', channel: 'e-Claim', note: 'CBC 1 ครั้งตลอดชีวิต' },
  { no: '10', name: 'เคลือบฟลูออไรด์ (กลุ่มเสี่ยง)', target: 'อายุ 25–59 ปี', dx: 'K020, K060, K117, Z298', channel: 'e-Claim', note: '' },
  { no: '11', name: 'ตรวจยีน BRCA1/2 · แมมโมแกรม+อัลตราซาวด์', target: 'BRCA ≥ 18 ปี · แมมโมแกรมหญิง ≥ 40 ปี', dx: 'Z123', channel: 'e-Claim', note: 'BRCA 1 ครั้งตลอดชีวิต · แมมโมแกรม 1 ครั้ง/2 ปี (มีญาติสายตรง)' },
  { no: '12', name: 'Fit test คัดกรองมะเร็งลำไส้ใหญ่', target: 'อายุ 50–70 ปี (1 ครั้ง/2 ปี)', dx: 'Z121', channel: 'e-Claim', note: '' },
  { no: '13–14', name: 'คัดกรองเบาหวาน (FPG) / ไขมัน (Chol/HDL)', target: 'FPG 35–59 ปี (1/ปี) · ไขมัน 45–70 ปี (1/5 ปี)', dx: 'Z131, Z136', channel: 'e-Claim', note: '' },
  { no: '15', name: 'คัดกรองซิฟิลิส (VDRL/TPHA)', target: 'กลุ่มเสี่ยงตามประกาศ', dx: 'Z113', channel: 'KTB', note: 'ส่งผ่าน KTB เท่านั้น (กัน C995)' },
  { no: '16', name: 'คัดกรอง/ยืนยันไวรัสตับอักเสบ ซี', target: 'เกิดก่อน 2535 หรือกลุ่มเสี่ยง 5 กลุ่ม', dx: 'Z114, B181, B182', channel: 'KTB / e-Claim', note: 'คัดกรองส่ง KTB · ยืนยันส่ง e-Claim' },
  { no: '17–18', name: 'ธาลัสซีเมีย / Down syndrome ในหญิงตั้งครรภ์', target: 'หญิงตั้งครรภ์ (1 ครั้ง/ครรภ์)', dx: 'ตามชุดตรวจครรภ์', channel: 'NPRP', note: 'ส่งผ่านระบบ NPRP (ไม่ส่ง e-Claim)' },
]

export function FundRulesPage() {
  const [cat, setCat] = useState<Category>('all')
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()

  const filteredFunds = useMemo(() => {
    return FUND_RULES.filter((f) => {
      if (cat !== 'all' && f.category !== cat) return false
      if (!q) return true
      const blob = [f.code, f.name, f.channel, f.rate, f.codesHint, ...f.conditions, ...f.paRules, ...f.cCodes]
        .join(' ')
        .toLowerCase()
      return blob.includes(q)
    })
  }, [cat, q])

  const filteredPp = useMemo(() => {
    if (cat !== 'all' && cat !== 'pp') return []
    if (!q) return PP_LIST
    return PP_LIST.filter((p) =>
      [p.no, p.name, p.target, p.dx, p.channel, p.note].join(' ').toLowerCase().includes(q),
    )
  }, [cat, q])

  return (
    <div className="stack stack--lg">
      <header className="section-head">
        <p className="section-head__eyebrow">ข้อมูลอ้างอิง</p>
        <h1>เงื่อนไขการเบิกรายกองทุน (UC)</h1>
      </header>

      <section className="stat-grid" aria-label="หลักเกณฑ์บังคับภาพรวม">
        <div className="stat stat--primary">
          <p className="stat__label">กำหนดส่งปีงบ 2569</p>
          <p className="stat__value">31 ธ.ค. 69</p>
          <p className="stat__hint">บริการ 16 ก.ย. 68 – 15 ก.ย. 69 (16 ก.ย. 69 เป็นต้นไป = ปีงบ 2570)</p>
        </div>
        <div className="stat stat--danger">
          <p className="stat__label">บังคับทุกเคส OPD</p>
          <p className="stat__value">Authen Code</p>
          <p className="stat__hint">ปิดสิทธิเมื่อสิ้นสุดบริการ · ไม่มี → ติด C349 (ตรวจด้วย PA03)</p>
        </div>
        <div className="stat stat--warn">
          <p className="stat__label">ช่องทางส่ง PP</p>
          <p className="stat__value">3 ระบบ</p>
          <p className="stat__hint">e-Claim / KTB / NPRP · ส่งผิดช่องทางติด C995 / C631</p>
        </div>
        <div className="stat stat--success">
          <p className="stat__label">อุทธรณ์ D001 (OSR)</p>
          <p className="stat__value">ภายใน 10 วัน</p>
          <p className="stat__hint">เกินกำหนดระบบตัดจ่าย 0 บาท · ตรวจเพิ่มได้ที่หน้าเคสติด REP</p>
        </div>
      </section>

      <p className="notice" role="note">
        สรุปจากคู่มือ สปสช. ปีงบ 2569–2570 และแนวทางภายใน รพ.วชิระภูเก็ต เพื่อใช้เทียบก่อนส่งเบิก · ใช้คู่กับหน้า{' '}
        <Link to="/pre-submit">ตรวจก่อนส่ง</Link> และ <Link to="/codes">ค้นรหัส C / DENY</Link> · อัตราจ่ายบางรายการอาจปรับตามประกาศ สปสช. ล่าสุด
      </p>

      <section className="toolbar" aria-label="กรองหมวดกองทุนและค้นหา">
        <div className="role-tabs" role="group" aria-label="หมวดกองทุน">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`role-tab${cat === t.id ? ' role-tab--active' : ''}`}
              aria-pressed={cat === t.id}
              onClick={() => setCat(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="toolbar__search field__control">
          <label htmlFor="fund-rule-search" className="sr-only">
            ค้นหากองทุน รหัสโรค หรือรหัส C
          </label>
          <input
            id="fund-rule-search"
            type="search"
            className="field__input"
            placeholder="ค้นหา เช่น WALKIN, OPAE, Z321, C512, KTB"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </section>

      {filteredFunds.length === 0 && filteredPp.length === 0 ? (
        <div className="empty-card">
          <span className="empty-card__icon">
            <IconSearch />
          </span>
          <h2 className="empty-card__title">ไม่พบเงื่อนไขที่ตรงกับคำค้น</h2>
          <p>ลองพิมพ์รหัสกองทุน (เช่น HC16, AE04, SPECC) หรือรหัสโรค/รหัส C ให้สั้นลง</p>
        </div>
      ) : (
        <>
          {filteredFunds.length > 0 && (
            <section aria-labelledby="h-fund-cards">
              <div className="section-row">
                <h2 id="h-fund-cards">สรุปเงื่อนไขแต่ละกองทุน</h2>
                <p className="section-row__sub">{filteredFunds.length} กองทุน</p>
              </div>
              <div className="rule-grid">
                {filteredFunds.map((f) => (
                  <article key={f.id} className="card rule-card">
                    <div className="rule-card__head">
                      <div>
                        <span className="rule-card__code mono">{f.code}</span>
                        <h3 className="rule-card__title">{f.name}</h3>
                      </div>
                      <span className={`badge ${CHANNEL_BADGE[f.channel] ?? 'badge--neutral'}`}>{f.channel}</span>
                    </div>

                    <p className="rule-card__rate">
                      <strong>อัตราจ่าย:</strong> {f.rate}
                    </p>

                    <ul className="rule-card__list">
                      {f.conditions.map((c, idx) => (
                        <li key={idx}>{c}</li>
                      ))}
                    </ul>

                    <div className="rule-card__foot">
                      <span className="muted rule-card__hint">{f.codesHint}</span>
                      <div className="rule-card__tags">
                        {f.paRules.map((pa) => (
                          <span key={pa} className="badge badge--success">
                            ตรวจ {pa}
                          </span>
                        ))}
                        {f.cCodes.map((cc) => (
                          <span key={cc} className="badge badge--danger">
                            {cc}
                          </span>
                        ))}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {filteredPp.length > 0 && (
            <section className="card stack" aria-labelledby="h-pp-table">
              <div className="card__head">
                <h2 id="h-pp-table">ตารางบริการส่งเสริมป้องกัน (PP Fee Schedule — แยกช่องทางส่งเบิก)</h2>
                <span className="muted">{filteredPp.length} กลุ่มบริการ</span>
              </div>
              <div className="table-wrap">
                <table className="data-table data-table--stack data-table--compact">
                  <caption className="sr-only">รายการ PP Fee Schedule พร้อมกลุ่มเป้าหมาย รหัสโรค และช่องทางส่งเบิก</caption>
                  <thead>
                    <tr>
                      <th scope="col">ข้อ</th>
                      <th scope="col">บริการ PP</th>
                      <th scope="col">กลุ่มเป้าหมาย / ความถี่</th>
                      <th scope="col">รหัสโรค (ICD-10)</th>
                      <th scope="col">ช่องทางส่ง</th>
                      <th scope="col">หมายเหตุ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPp.map((p) => (
                      <tr key={p.no}>
                        <td data-label="ข้อ" className="mono">{p.no}</td>
                        <th scope="row">{p.name}</th>
                        <td data-label="กลุ่มเป้าหมาย">{p.target}</td>
                        <td data-label="รหัสโรค" className="mono">{p.dx}</td>
                        <td data-label="ช่องทางส่ง">
                          <span className={`badge ${CHANNEL_BADGE[p.channel] ?? 'badge--neutral'}`}>{p.channel}</span>
                        </td>
                        <td data-label="หมายเหตุ" className="muted">{p.note || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  )
}
