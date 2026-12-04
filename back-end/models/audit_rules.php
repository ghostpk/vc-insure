<?php

/**
 * กฎ "ตรวจก่อนส่ง" — คำนวณตอนอ่าน แก้กฎแล้วมีผลทันที ไม่ต้องดึงเคสใหม่
 *  level block = ห้ามส่งจนกว่าจะแก้ (ส่งไปแล้วติด C แน่นอน)
 *  level warn  = ควรตรวจก่อนส่ง (เสี่ยงติด C/DENY แต่มีกรณีที่ถูกต้องได้ — ให้คนตัดสิน)
 * รหัส C ที่แต่ละกฎป้องกันมาจาก doc/UC-CLAIM-RULES-2569.md §5
 *
 * ข้อมูลที่ใช้มาจาก insure_claim_case เท่านั้น (ดึงจาก HOSxP) — เลขบัตรถอดจาก pid_enc ในหน่วยความจำเพื่อตรวจหลักตรวจสอบ ไม่ส่งออกไปไหน
 * ยังตรวจไม่ได้เพราะไม่มีข้อมูลรายการ: PA05 ยังไม่จำหน่าย (IPD) · PA06 รหัสยา 24 หลัก/TMT · PA14 วันเวลารับไว้/จำหน่าย (IPD)
 */
class auditRules
{
    /** สิทธิหลักที่เป็น UC (ต้องยืนยันสิทธิเมื่อสิ้นสุดบริการ → C349) */
    public const UC_SCHEMES = ['UCS', 'WEL'];

    public const RULES = [
        // ---------- BLOCK: ห้ามส่ง ----------
        'PA01' => [
            'level'   => 'block',
            'name'    => 'เลขบัตรประชาชนไม่ถูกต้อง',
            'c_codes' => ['104', '116', '118', '119', '137', '138', '139', '140', '141'],
            'fix'     => 'แก้เลขบัตร 13 หลักในทะเบียนผู้ป่วย HOSxP ให้ตรงกับบัตรจริง แล้วดึงเคสใหม่',
        ],
        'PA02' => [
            'level'   => 'block',
            'name'    => 'ไม่มีรหัสโรคหลัก หรือรูปแบบรหัสผิด',
            'c_codes' => ['201', '202'],
            'fix'     => 'ให้แพทย์/ผู้ให้รหัสบันทึกรหัสโรคหลัก (ICD-10) ใน HOSxP',
        ],
        'PA03' => [
            'level'   => 'block',
            'name'    => 'ไม่มี Authen Code (ยังไม่ปิดสิทธิ)',
            'c_codes' => ['349'],
            'fix'     => 'ให้ผู้ป่วยยืนยันตัวตนปิดสิทธิ (เครื่องอ่านบัตร/แอป สปสช.) หรือขอ Authen Code ตามช่องทางของ สปสช. แล้วบันทึกใน HOSxP — กรณีที่ สปสช. ยกเว้น (เช่น ฉุกเฉิน) ตรวจตามคู่มือ',
        ],
        'PA04' => [
            'level'   => 'block',
            'name'    => 'ไม่มีค่าใช้จ่าย (ยอด 0)',
            'c_codes' => ['301', '302', '304'],
            'fix'     => 'ตรวจว่าบันทึกค่ายา/ค่าบริการใน HOSxP ครบหรือไม่ ถ้าเป็น visit ที่ไม่ได้รับบริการจริงไม่ต้องส่ง',
        ],
        'PA09' => [
            'level'   => 'block',
            'name'    => 'สิทธิ (pttype) ยังไม่ได้จับคู่กับสิทธิหลัก',
            'c_codes' => [],
            'fix'     => 'ตั้งค่า › สิทธิการรักษา: จับคู่ pttype นี้กับสิทธิหลัก (ผู้ดูแลระบบ) — ระบบไม่รู้ว่าเคสนี้ต้องส่งเบิกกับกองทุนไหน',
        ],

        // ---------- WARN: ควรตรวจก่อนส่ง ----------
        'PA08' => [
            'level'   => 'warn',
            'name'    => 'สิทธิ UC แต่ไม่มีหน่วยบริการหลัก (hospmain)',
            'c_codes' => ['541'],
            'fix'     => 'ตรวจสิทธิออนไลน์ แล้วบันทึกหน่วยบริการหลัก/รองของสิทธิใน visit ให้ตรง — เคสรักษาข้ามหน่วย/ส่งต่อเบิกไม่ได้ถ้าไม่มีหน่วยบริการหลัก',
        ],
        'PA10' => [
            'level'   => 'warn',
            'name'    => 'รหัสโรคผิดหลักการให้รหัส',
            'c_codes' => ['206', '211', '800'],
            'fix'     => 'ให้ผู้ให้รหัสแก้ใน HOSxP: สาเหตุภายนอก (V–Y) ใช้เป็นรหัสโรครองคู่กับรหัสการบาดเจ็บ (S/T) ห้ามเป็นโรคหลัก · รหัสโรครองต้องเป็น ICD-10 ที่ถูกรูปแบบ',
        ],
        'PA11' => [
            'level'   => 'warn',
            'name'    => 'รหัสโรคไม่สอดคล้องกับเพศ/อายุ หรือไม่มีเพศ/อายุ',
            'c_codes' => ['102', '103', '204', '205', '801', '802'],
            'fix'     => 'ตรวจเพศ/วันเกิดในทะเบียนผู้ป่วย และรหัสโรคใน HOSxP ว่าตรงตัวผู้ป่วย (มักเกิดจากเลือกผู้ป่วยผิดคน หรือเลือกรหัสโรคผิดตัว)',
        ],
        'PA12' => [
            'level'   => 'warn',
            'name'    => 'อาจส่งซ้ำ: ผู้ป่วยคนเดียวกัน วันเดียวกัน โรคหลักเดียวกัน',
            'c_codes' => ['152', '179'],
            'fix'     => 'ตรวจว่าเป็นการมาครั้งเดียวกันหรือไม่ — ถ้าใช่ส่งเพียงรายการเดียว (หรือรวม visit) ถ้าต่างคลินิกจริงให้ตรวจรหัสโรคหลักให้ตรงกับบริการแต่ละครั้ง · ถ้า visit ใดถูกลบใน HOSxP แล้วให้ข้ามได้',
        ],
        'PA13' => [
            'level'   => 'warn',
            'name'    => 'รหัสโรคร่วมขัดกัน',
            'c_codes' => ['215', '216', '811'],
            'fix'     => 'ให้ผู้ให้รหัสเลือกรหัสรวมที่ถูกต้อง (เช่น I11.0 แทน I11.9 เมื่อมีหัวใจล้มเหลว · I12.0 แทน I12.9 เมื่อมีไตวาย · ตัด R73 เมื่อวินิจฉัยเบาหวานแล้ว)',
        ],
        'PA18' => [
            'level'   => 'warn',
            'name'    => 'อุบัติเหตุ/ฉุกเฉินนอกหน่วยประจำ แต่ยังไม่ระบุเงื่อนไขการเรียกเก็บ (UCAE)',
            'c_codes' => ['512'],
            'fix'     => 'ตรวจว่าเป็นอุบัติเหตุ/ฉุกเฉินข้ามจังหวัดที่เข้าเกณฑ์ OPAE หรือไม่ ถ้าใช่ให้ระบุ "เงื่อนไขการเรียกเก็บ" (UCAE) ใน HOSxP ให้ตรง (ไม่ระบุ → C512)',
        ],
        'PA19' => [
            'level'   => 'warn',
            'name'    => 'อุบัติเหตุจากการขนส่ง — ต้องใช้ พ.ร.บ. ก่อน',
            'c_codes' => [],
            'fix'     => 'ตรวจว่าเป็นอุบัติเหตุจราจรหรือไม่ — ถ้าใช่ต้องเบิก พ.ร.บ.ผู้ประสบภัยจากรถจนครบวงเงินก่อน ส่วนเกินจึงเบิก UC (ไม่ใช่จราจร เช่น ล้มเองนอกถนน ให้ตรวจรหัสสาเหตุให้ตรง)',
        ],
        'PA20' => [
            'level'   => 'warn',
            'name'    => 'สิทธิ UC แต่ทุกรายการบันทึกเป็นชำระเอง',
            'c_codes' => [],
            'fix'     => 'ตรวจสถานะการชำระ (paidst) ของรายการใน HOSxP — ถ้าควรเบิกกับสิทธิให้แก้เป็นลูกหนี้สิทธิ (02) ไม่งั้นเคสนี้จะไม่มียอดให้ส่งเบิก',
        ],
        'PA23' => [
            'level'   => 'warn',
            'name'    => 'มีรายการ LAB นอกหน่วย (SPECC) แต่รหัสโรคไม่อยู่ในกลุ่มโรคเรื้อรัง',
            'c_codes' => [],
            'fix'     => 'ตรวจว่าผู้ป่วยเป็นโรคเรื้อรังตามเกณฑ์ LAB นอกหน่วย (เบาหวาน E10–E14 / ความดัน I10–I15 / หัวใจขาดเลือด I20–I25 / COPD J41–J44 / หลอดเลือดสมอง I60–I64) หรือไม่ ถ้าใช่ให้บันทึกรหัสโรคเรื้อรังใน HOSxP',
        ],
        'PA24' => [
            'level'   => 'warn',
            'name'    => 'รายการ PP ที่ต้องส่งเบิกผ่านระบบ KTB (ไม่ใช่ e-Claim)',
            'c_codes' => ['995', '631'],
            'fix'     => 'รายการส่งเสริมป้องกันชุดนี้ สปสช. กำหนดให้ส่งเบิกผ่านระบบ KTB — หลีกเลี่ยงการส่งเข้า e-Claim เพื่อป้องกัน C995 / C631',
        ],
        'PA25' => [
            'level'   => 'warn',
            'name'    => 'รายการ PP อายุหรือเพศไม่ตรงกลุ่มเป้าหมาย',
            'c_codes' => [],
            'fix'     => 'ตรวจอายุ เพศ และรหัสโรคให้ตรงกลุ่มเป้าหมายตามประกาศ PP Fee Schedule ของ สปสช. — หากไม่ตรงกลุ่มเป้าหมายจะเบิกกองทุน PP ไม่ได้',
        ],
    ];

    /** หมวดรหัสโรค (3 ตัวแรก) ที่ใช้ได้กับเพศเดียว — ช่วงปิดหัวท้าย · ตัดชุดที่ไม่แน่นอนออก (เช่น Z38 อยู่ในเวชระเบียนของทารกได้ทั้งสองเพศ) */
    private const FEMALE_ONLY = [['C51', 'C58'], ['D06', 'D06'], ['D25', 'D28'], ['D39', 'D39'], ['E28', 'E28'], ['N70', 'N98'], ['O00', 'O99'], ['Q50', 'Q52'], ['Z32', 'Z37'], ['Z39', 'Z39']];
    private const FEMALE_ONLY_4 = ['Z014', 'Z124'];
    private const MALE_ONLY = [['C60', 'C63'], ['D29', 'D29'], ['D40', 'D40'], ['E29', 'E29'], ['N40', 'N51'], ['Q53', 'Q55']];
    private const MALE_ONLY_4 = ['Z125'];
    /** การตั้งครรภ์/คลอด — อายุนอกช่วงนี้ถือว่าไม่สอดคล้อง */
    private const PREGNANCY = [['O00', 'O99'], ['Z32', 'Z37'], ['Z39', 'Z39']];
    private const PREGNANCY_AGE_MIN = 10;
    private const PREGNANCY_AGE_MAX = 60;
    /** กลุ่มโรคเรื้อรังสำหรับ LAB นอกหน่วย (PA23) */
    private const CHRONIC = [['E10', 'E14'], ['I10', 'I15'], ['I20', 'I25'], ['J41', 'J44'], ['I60', 'I64']];
    /** รายการ PP ที่ส่งผ่านช่องทาง KTB เท่านั้น (PA24) */
    private const PP_KTB_ONLY = [
        ['name' => 'คัดกรองมะเร็งปากมดลูก', 'dx' => ['Z014', 'Z124', 'R876']],
        ['name' => 'คัดกรองซิฟิลิส', 'dx' => ['Z113']],
    ];
    /** รายการ PP ที่มีช่วงอายุ/เพศชัดเจน (PA25 — ตรงกับ fund_rules.php) */
    private const PP_TARGETS = [
        ['name' => 'คัดกรองมะเร็งปากมดลูก', 'dx' => ['Z014', 'Z124', 'R876'], 'sex' => 'F', 'min' => 30, 'max' => 59],
        ['name' => 'แว่นตาเด็ก 3–12 ปี', 'dx' => ['Z135'], 'sex' => '', 'min' => 3, 'max' => 12],
        ['name' => 'คัดกรองมะเร็งช่องปาก', 'dx' => ['Z128'], 'sex' => '', 'min' => 40, 'max' => 120],
        ['name' => 'คัดกรองโลหิตจาง', 'dx' => ['Z138'], 'sex' => 'F', 'min' => 13, 'max' => 24],
        ['name' => 'ยาเสริมธาตุเหล็ก', 'dx' => ['Z130'], 'sex' => 'F', 'min' => 13, 'max' => 45],
        ['name' => 'เคลือบฟลูออไรด์ (กลุ่มเสี่ยง)', 'dx' => ['K020', 'K060', 'K117', 'Z298'], 'sex' => '', 'min' => 25, 'max' => 59],
        ['name' => 'ตรวจ BRCA / แมมโมแกรม', 'dx' => ['Z123'], 'sex' => '', 'min' => 18, 'max' => 120],
        ['name' => 'Fit test ลำไส้ใหญ่', 'dx' => ['Z121'], 'sex' => '', 'min' => 50, 'max' => 70],
        ['name' => 'คัดกรองเบาหวาน (FPG)', 'dx' => ['Z131'], 'sex' => '', 'min' => 35, 'max' => 59],
        ['name' => 'คัดกรองไขมัน (Chol/HDL)', 'dx' => ['Z136'], 'sex' => '', 'min' => 45, 'max' => 70],
    ];

    public static function level(string $code): string
    {
        return self::RULES[$code]['level'] ?? 'block';
    }

    /** หลักตรวจสอบเลขบัตรประชาชนไทย 13 หลัก */
    public static function validThaiCid(string $cid): bool
    {
        if (!preg_match('/^\d{13}$/', $cid)) {
            return false;
        }
        $sum = 0;
        for ($i = 0; $i < 12; $i++) {
            $sum += (int) $cid[$i] * (13 - $i);
        }
        return (11 - $sum % 11) % 10 === (int) $cid[12];
    }

    /** รหัสโรค ICD-10 (ไม่มีจุด) เช่น J00, N390, Z3040 */
    public static function validIcd10(string $dx): bool
    {
        return (bool) preg_match('/^[A-Z][0-9]{2}[0-9A-Z]{0,4}$/', self::normDx($dx));
    }

    public static function normDx(string $dx): string
    {
        return strtoupper(str_replace('.', '', trim($dx)));
    }

    /** รหัสอยู่ในช่วงหมวด (เทียบ 3 ตัวแรกแบบสตริง เช่น N70–N98) */
    private static function inRanges(string $dx, array $ranges): bool
    {
        $cat = substr($dx, 0, 3);
        if (strlen($cat) < 3) {
            return false;
        }
        foreach ($ranges as [$lo, $hi]) {
            if (strcmp($cat, $lo) >= 0 && strcmp($cat, $hi) <= 0) {
                return true;
            }
        }
        return false;
    }

    private static function startsWithAny(string $dx, array $prefixes): bool
    {
        foreach ($prefixes as $p) {
            if (str_starts_with($dx, $p)) {
                return true;
            }
        }
        return false;
    }

    /** เพศที่รหัสนี้ใช้ได้: 'F' / 'M' / '' = ได้ทั้งสองเพศ */
    public static function dxSex(string $dx): string
    {
        $dx = self::normDx($dx);
        if (self::inRanges($dx, self::FEMALE_ONLY) || self::startsWithAny($dx, self::FEMALE_ONLY_4)) {
            return 'F';
        }
        if (self::inRanges($dx, self::MALE_ONLY) || self::startsWithAny($dx, self::MALE_ONLY_4)) {
            return 'M';
        }
        return '';
    }

    /** เพศของ HOSxP (1/2) หรือ M/F → 'M' / 'F' / '' */
    public static function normSex($sex): string
    {
        $s = strtoupper(trim((string) $sex));
        return $s === '1' || $s === 'M' ? 'M' : ($s === '2' || $s === 'F' ? 'F' : '');
    }

    /** รหัสโรครองจาก dx_other (คั่นด้วยจุลภาค) — ตัดว่าง/ซ้ำ */
    private static function otherDx(array $c): array
    {
        $out = [];
        foreach (explode(',', (string) ($c['dx_other'] ?? '')) as $raw) {
            $d = self::normDx($raw);
            if ($d !== '' && !in_array($d, $out, true)) {
                $out[] = $d;
            }
        }
        return $out;
    }

    /**
     * ตรวจเคสเดียว
     *
     * @param array       $c   แถวจาก insure_claim_case (scheme_main, pdx, dx_other, sex, age_y, hospmain, auth_code, income_total, pay_fund, pay_self_*, pttype)
     *                         scheme_main ควรเป็นค่าที่จับคู่ "ปัจจุบัน" (เคสที่ดึงก่อนจับคู่สิทธิจะมี scheme_main ว่างค้าง — ผู้เรียกเติมจาก insure_cfg_pttype_map)
     * @param string|null $cid เลขบัตรที่ถอดแล้ว · '' = ไม่มีเลขบัตรในข้อมูล · null = ตรวจไม่ได้ (ถอดรหัสไม่ได้/ไม่ได้ตั้งคีย์) → ข้าม PA01
     * @param array       $ctx ข้อมูลข้ามเคส: dup_vns = VN อื่นของผู้ป่วยคนเดียวกัน วันเดียวกัน โรคหลักเดียวกัน (PA12) — ไม่ส่งมา = ไม่ตรวจ PA12
     * @return array<int, array{code:string, name:string, level:string, reason:string, fix:string, c_codes:string[]}>
     */
    public static function evaluate(array $c, ?string $cid, array $ctx = []): array
    {
        $out = [];
        $add = static function (string $code, string $reason) use (&$out): void {
            $r = self::RULES[$code];
            foreach ($out as &$o) {
                if ($o['code'] === $code) { // กฎเดียวกันหลายเหตุ → รวมเป็นรายการเดียว
                    $o['reason'] .= ' · ' . $reason;
                    return;
                }
            }
            unset($o);
            $out[] = ['code' => $code, 'name' => $r['name'], 'level' => $r['level'], 'reason' => $reason, 'fix' => $r['fix'], 'c_codes' => $r['c_codes']];
        };

        // ---------- BLOCK ----------
        if ($cid !== null) {
            if ($cid === '') {
                $add('PA01', 'ไม่มีเลขบัตร 13 หลักในข้อมูลที่ดึงจาก HOSxP (ว่างหรือไม่ครบ 13 หลัก)');
            } elseif (!self::validThaiCid($cid)) {
                $add('PA01', 'เลขบัตรไม่ผ่านหลักตรวจสอบ (หลักที่ 13 ไม่ตรง) — น่าจะพิมพ์ผิด');
            }
        }

        $pdxRaw = trim((string) ($c['pdx'] ?? ''));
        $pdx = self::normDx($pdxRaw);
        $pdxOk = $pdx !== '' && self::validIcd10($pdx);
        if ($pdxRaw === '') {
            $add('PA02', 'ยังไม่มีรหัสโรคหลัก');
        } elseif (!$pdxOk) {
            $add('PA02', "รหัสโรคหลัก \"{$pdxRaw}\" ไม่ใช่รูปแบบ ICD-10");
        }

        $scheme = (string) ($c['scheme_main'] ?? '');
        $isUc = in_array($scheme, self::UC_SCHEMES, true);
        if ($isUc && trim((string) ($c['auth_code'] ?? '')) === '') {
            $add('PA03', 'สิทธิ UC ผู้ป่วยนอกต้องยืนยันสิทธิเมื่อสิ้นสุดบริการ แต่ visit นี้ยังไม่มี Authen Code');
        }

        $income = (float) ($c['income_total'] ?? 0);
        if ($income <= 0) {
            $add('PA04', 'ค่าใช้จ่ายรวมของ visit นี้เป็น 0 บาท');
        }

        if ($scheme === '') {
            $pt = (string) ($c['pttype'] ?? '');
            $add('PA09', "สิทธิ HOSxP {$pt} ยังไม่ได้จับคู่กับสิทธิหลัก");
        }

        // ---------- WARN ----------
        if ($isUc && trim((string) ($c['hospmain'] ?? '')) === '') {
            $add('PA08', 'visit นี้ไม่มีหน่วยบริการหลัก (hospmain) ของสิทธิ');
        }

        $others = self::otherDx($c);
        if ($pdxOk && in_array($pdx[0], ['V', 'W', 'X', 'Y'], true)) {
            $add('PA10', "รหัสโรคหลัก {$pdx} เป็นรหัสสาเหตุภายนอก (V–Y) ใช้เป็นโรคหลักไม่ได้");
        }
        $badOthers = array_values(array_filter($others, static fn (string $d): bool => !self::validIcd10($d)));
        if ($badOthers) {
            $add('PA10', 'รหัสโรครองไม่ใช่รูปแบบ ICD-10: ' . implode(', ', $badOthers));
        }

        $sex = self::normSex($c['sex'] ?? '');
        $age = isset($c['age_y']) && $c['age_y'] !== '' && $c['age_y'] !== null ? (int) $c['age_y'] : null;
        if ($sex === '') {
            $add('PA11', 'ไม่มีข้อมูลเพศของผู้ป่วย');
        }
        if ($age === null) {
            $add('PA11', 'ไม่มีอายุ (วันเกิด) ของผู้ป่วย');
        }
        $all = $pdxOk ? array_merge([$pdx], $others) : $others;
        foreach ($all as $i => $d) {
            if (!self::validIcd10($d)) {
                continue;
            }
            $label = $pdxOk && $i === 0 ? 'โรคหลัก' : 'โรครอง';
            $need = self::dxSex($d);
            if ($need !== '' && $sex !== '' && $need !== $sex) {
                $add('PA11', "{$label} {$d} ใช้กับเพศ" . ($need === 'F' ? 'หญิง' : 'ชาย') . 'เท่านั้น แต่ผู้ป่วยเป็นเพศ' . ($sex === 'F' ? 'หญิง' : 'ชาย'));
            }
            if ($age !== null && self::inRanges($d, self::PREGNANCY) && ($age < self::PREGNANCY_AGE_MIN || $age > self::PREGNANCY_AGE_MAX)) {
                $add('PA11', "{$label} {$d} เกี่ยวกับการตั้งครรภ์ แต่ผู้ป่วยอายุ {$age} ปี");
            }
        }

        if (array_key_exists('dup_vns', $ctx) && !empty($ctx['dup_vns'])) {
            $add('PA12', 'มี visit อื่นของผู้ป่วยคนนี้วันเดียวกัน รหัสโรคหลักเดียวกัน: VN ' . implode(', ', array_map('strval', $ctx['dup_vns'])));
        }

        $has = static function (callable $fn) use ($all): bool {
            foreach ($all as $d) {
                if ($fn($d)) {
                    return true;
                }
            }
            return false;
        };
        $pre = static fn (string ...$p): callable => static fn (string $d): bool => self::startsWithAny($d, $p);
        if ($has($pre('I119')) && $has($pre('I50'))) {
            $add('PA13', 'มี I11.9 (ความดันสูงทำให้เกิดโรคหัวใจ ไม่มีหัวใจล้มเหลว) ร่วมกับ I50 (หัวใจล้มเหลว) — ควรเป็น I11.0');
        }
        if ($has($pre('I129')) && $has($pre('N17', 'N18', 'N19'))) {
            $add('PA13', 'มี I12.9 (ความดันสูงทำให้เกิดโรคไต ไม่มีไตวาย) ร่วมกับรหัสไตวาย (N17–N19) — ควรเป็น I12.0');
        }
        if ($has($pre('R73')) && $has($pre('E10', 'E11', 'E12', 'E13', 'E14'))) {
            $add('PA13', 'มี R73 (น้ำตาลในเลือดสูง) ร่วมกับรหัสเบาหวาน (E10–E14)');
        }

        if ($isUc) {
            foreach ($all as $d) {
                $cat = substr($d, 0, 3);
                if (strlen($cat) === 3 && $cat[0] === 'V' && strcmp($cat, 'V01') >= 0 && strcmp($cat, 'V89') <= 0) {
                    $add('PA19', "มีรหัสอุบัติเหตุจากการขนส่งทางบก {$d}");
                    break;
                }
            }
        }

        // ทุกรายการเป็นชำระเอง: ต้องมีข้อมูลแยกยอดแล้ว (ยอดชำระเอง > 0) — เคสเก่าที่ยังไม่มีข้อมูลแยกยอดจะเป็น 0 ทุกช่อง ไม่นับ
        $selfPay = (float) ($c['pay_self_claimable'] ?? 0) + (float) ($c['pay_self_other'] ?? 0);
        if ($isUc && $income > 0 && (float) ($c['pay_fund'] ?? 0) <= 0 && $selfPay > 0) {
            $add('PA20', 'ไม่มียอดลูกหนี้สิทธิ (paidst 02) ทั้งที่มีค่าใช้จ่าย ' . number_format($income, 2) . ' บาท');
        }

        if ($isUc) {
            // PA18: อุบัติเหตุ/ฉุกเฉินนอกหน่วยประจำ (S/T + hospmain ≠ รพ.) แต่ยังไม่ระบุเงื่อนไขการเรียกเก็บ (ucae_code)
            $hmain = trim((string) ($c['hospmain'] ?? ''));
            $hcode = (string) Config::get('HCODE', '10741');
            $outsideMain = $hmain !== '' && $hmain !== $hcode;
            $ucae = trim((string) ($c['ucae_code'] ?? ''));
            if ($outsideMain && $ucae === '') {
                foreach ($all as $d) {
                    if ($d !== '' && ($d[0] === 'S' || $d[0] === 'T')) {
                        $add('PA18', "รหัสการบาดเจ็บ {$d} นอกหน่วยบริการประจำ ({$hmain}) แต่ยังไม่ระบุ UCAE");
                        break;
                    }
                }
            }

            // PA23: มีรายการ LAB นอกหน่วย (SPECC) แต่ไม่มีรหัสโรคเรื้อรัง
            $flags = array_filter(array_map('trim', explode(',', (string) ($c['adp_flags'] ?? ''))));
            if (in_array('SPECC', $flags, true)) {
                $hasChronic = false;
                foreach ($all as $d) {
                    if (self::inRanges($d, self::CHRONIC)) {
                        $hasChronic = true;
                        break;
                    }
                }
                if (!$hasChronic) {
                    $add('PA23', 'พบรายการ LAB นอกหน่วย (SPECC) แต่รหัสโรค ' . ($pdx !== '' ? $pdx : '(ว่าง)') . ' ไม่อยู่ในกลุ่มโรคเรื้อรังที่กำหนด');
                }
            }

            // PA24: รายการ PP ที่ต้องส่งผ่าน KTB (ไม่ส่ง e-Claim)
            foreach (self::PP_KTB_ONLY as $pp) {
                foreach ($all as $d) {
                    if (self::startsWithAny($d, $pp['dx'])) {
                        $add('PA24', "รหัส {$d} ({$pp['name']}) ส่งเบิกผ่านระบบ KTB ไม่ใช่ e-Claim");
                        break;
                    }
                }
            }

            // PA25: รายการ PP ที่อายุ/เพศไม่ตรงกลุ่มเป้าหมาย
            if ($age !== null || $sex !== '') {
                foreach (self::PP_TARGETS as $pp) {
                    foreach ($all as $d) {
                        if (!self::startsWithAny($d, $pp['dx'])) {
                            continue;
                        }
                        $badSex = $pp['sex'] !== '' && $sex !== '' && $pp['sex'] !== $sex;
                        $badAge = $age !== null && ($age < $pp['min'] || $age > $pp['max']);
                        if ($badSex || $badAge) {
                            $why = [];
                            if ($badSex) {
                                $why[] = 'เพศต้องเป็น' . ($pp['sex'] === 'F' ? 'หญิง' : 'ชาย');
                            }
                            if ($badAge) {
                                $why[] = "อายุ {$age} ปี (เกณฑ์ {$pp['min']}–{$pp['max']} ปี)";
                            }
                            $add('PA25', "รหัส {$d} ({$pp['name']}): " . implode(', ', $why));
                        }
                        break;
                    }
                }
            }
        }

        return $out;
    }

    /** แยกผลตรวจเป็นรหัส block / warn */
    public static function splitCodes(array $failures): array
    {
        $b = [];
        $w = [];
        foreach ($failures as $f) {
            if ($f['level'] === 'warn') {
                $w[] = $f['code'];
            } else {
                $b[] = $f['code'];
            }
        }
        return [$b, $w];
    }

    /**
     * ถอดเลขบัตรจาก pid_enc เพื่อใช้ตรวจ PA01 — คืน '' ถ้าไม่มีเลขบัตร, null ถ้าถอดไม่ได้ (คีย์ไม่ตรง/ไม่ได้ตั้งคีย์)
     */
    public static function cidOf(string $pidEnc): ?string
    {
        if ($pidEnc === '') {
            return '';
        }
        try {
            $cid = Crypto::decryptCid($pidEnc);
        } catch (Throwable $e) {
            return null;
        }
        return $cid === null ? null : Crypto::normalizeCid($cid);
    }

    /** กฎข้อนี้น่าจะจับรหัส C นี้ได้ไหม (ใช้ย้อนทดสอบกับผล REP) */
    public static function catches(array $failures, string $errorCode): bool
    {
        foreach ($failures as $f) {
            if (in_array($errorCode, $f['c_codes'], true)) {
                return true;
            }
        }
        return false;
    }
}
