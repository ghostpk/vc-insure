<?php

/**
 * วิเคราะห์เบื้องต้น: เคสผู้ป่วยนอกนี้ "น่าจะส่งเบิกกองทุนไหนได้" จากข้อมูลที่ดึงจาก HOSxP
 * และเทียบผลที่คาดว่าจะเบิกได้กับผล REP จริง (รองรับหลายผล REP ต่อ 1 เคส + ส่วนต่างยอดเงิน)
 *
 * ใช้เงื่อนไขจากเอกสารในโฟลเดอร์ doc (UC-CLAIM-RULES-2569.md, PP-AND-ADP.md, FUND-SCHEMES.md)
 *
 * ⚠ เป็นตัวช่วยคัดกรองให้ทีมเคลม ไม่ใช่ผลตัดสินของ สปสช./กรมบัญชีกลาง — ผลที่ได้มี 3 ระดับ:
 *     likely = เข้าเงื่อนไขตามข้อมูลที่มี · check = ต้องตรวจเพิ่ม (ระบุเหตุผลไว้) · info = ข้อมูลประกอบ
 *
 * คำนวณตอนอ่าน (ไม่เก็บลงฐาน) — แก้กฎแล้วมีผลทันทีโดยไม่ต้องดึงข้อมูลใหม่
 */
class fundRules
{
    /** รหัสโรคเรื้อรังที่ใช้กับ LAB นอกหน่วย (PP-AND-ADP.md §2) */
    private const CHRONIC = [['E10', 'E14'], ['I10', 'I15'], ['I20', 'I25'], ['J41', 'J44'], ['I60', 'I64']];

    /**
     * ตาราง PP fee schedule ปี 68 (PP-AND-ADP.md §1) เฉพาะรายการที่มีรหัสโรค (dx) ใช้จับคู่กับรหัสโรคหลัก/โรครองได้
     * dx = ขึ้นต้นด้วย · sex = F/M/'' · ช่วงอายุเป็นปี · ch = ช่องทางส่งเบิก (KTB / E-Claim / NPRP)
     *
     * @var array<int, array<string,mixed>>
     */
    private const PP = [
        ['no' => 1,  'name' => 'คัดกรองมะเร็งปากมดลูก', 'dx' => ['Z014', 'Z124', 'R876'], 'sex' => 'F', 'min' => 30, 'max' => 59, 'ch' => 'KTB'],
        ['no' => 2,  'name' => 'ฝากครรภ์ (ANC)', 'dx' => ['Z320', 'Z321', 'Z34', 'Z35', 'Z36'], 'sex' => 'F', 'min' => 0, 'max' => 120, 'ch' => 'E-Claim'],
        ['no' => 3,  'name' => 'ตรวจหลังคลอด', 'dx' => ['Z390', 'Z391', 'Z392'], 'sex' => 'F', 'min' => 0, 'max' => 120, 'ch' => 'E-Claim'],
        ['no' => 4,  'name' => 'วางแผนครอบครัว', 'dx' => ['Z30'], 'sex' => '', 'min' => 0, 'max' => 120, 'ch' => 'E-Claim (ถุงยาง: KTB)'],
        ['no' => 5,  'name' => 'ยุติการตั้งครรภ์ด้วยยา', 'dx' => ['O049'], 'sex' => 'F', 'min' => 0, 'max' => 120, 'ch' => 'E-Claim', 'note' => 'ต้องผ่านการขึ้นทะเบียนกรมอนามัย', 'check' => true],
        ['no' => 6,  'name' => 'แว่นตาเด็ก 3–12 ปี', 'dx' => ['Z135'], 'sex' => '', 'min' => 3, 'max' => 12, 'ch' => 'E-Claim'],
        ['no' => 7,  'name' => 'คัดกรองมะเร็งช่องปาก', 'dx' => ['Z128'], 'sex' => '', 'min' => 40, 'max' => 120, 'ch' => 'E-Claim'],
        ['no' => 8,  'name' => 'คัดกรองโลหิตจาง', 'dx' => ['Z138'], 'sex' => 'F', 'min' => 13, 'max' => 24, 'ch' => 'E-Claim'],
        ['no' => 9,  'name' => 'ยาเสริมธาตุเหล็ก', 'dx' => ['Z130'], 'sex' => 'F', 'min' => 13, 'max' => 45, 'ch' => 'E-Claim'],
        ['no' => 10, 'name' => 'เคลือบฟลูออไรด์ (กลุ่มเสี่ยง)', 'dx' => ['K020', 'K060', 'K117', 'Z298'], 'sex' => '', 'min' => 25, 'max' => 59, 'ch' => 'E-Claim'],
        ['no' => 11, 'name' => 'ตรวจ BRCA / แมมโมแกรม', 'dx' => ['Z123'], 'sex' => '', 'min' => 18, 'max' => 120, 'ch' => 'E-Claim', 'note' => 'BRCA ≥ 18 ปี (1 ครั้งตลอดชีวิต) · แมมโมแกรมหญิง ≥ 40 ปี', 'check' => true],
        ['no' => 12, 'name' => 'Fit test ลำไส้ใหญ่', 'dx' => ['Z121'], 'sex' => '', 'min' => 50, 'max' => 70, 'ch' => 'E-Claim'],
        ['no' => 13, 'name' => 'คัดกรองเบาหวาน (FPG)', 'dx' => ['Z131'], 'sex' => '', 'min' => 35, 'max' => 59, 'ch' => 'E-Claim'],
        ['no' => 14, 'name' => 'คัดกรองไขมัน (Chol/HDL)', 'dx' => ['Z136'], 'sex' => '', 'min' => 45, 'max' => 70, 'ch' => 'E-Claim'],
        ['no' => 15, 'name' => 'ไวรัสตับอักเสบ ซี', 'dx' => ['Z114', 'B181', 'B182'], 'sex' => '', 'min' => 0, 'max' => 120, 'ch' => 'KTB (คัดกรอง) / E-Claim (ยืนยัน)', 'note' => 'ต้องอยู่ในกลุ่มเป้าหมาย (เกิดก่อน 2535 หรือกลุ่มเสี่ยง)', 'check' => true],
    ];

    /** คีย์เวิร์ดในคอลัมน์ fund_main/fund_sub ของ REP ที่ถือว่าตรงกับกลุ่มกองทุนที่คาดไว้ */
    private const REP_KEYWORDS = [
        'HC16 WALKIN'        => ['WALKIN', 'HC16', 'OP', 'HC'],
        'HC16 CANCER'        => ['CANCER', 'CA', 'HC16', 'HC'],
        'AE04 OPAE'          => ['AE', 'OPAE', 'ER'],
        'HC14 DRUG_DELIVERY' => ['HC14', 'DELIVERY', 'HMD', 'DRUG', 'HC'],
        'HC15 TELEMED'       => ['HC15', 'TELEMED', 'HC'],
        'HC LAB นอกหน่วย'     => ['SPECC', 'LAB', 'HC'],
        'HC_HIGH_COST'       => ['HC', 'DRUG', 'DMIS'],
        'INST'               => ['INST'],
        'HERB'               => ['HERB', 'TTM', 'DRUG'],
    ];

    private static function norm($dx): string
    {
        return strtoupper(str_replace('.', '', trim((string) $dx)));
    }

    private static function startsWith(string $s, string $prefix): bool
    {
        return $prefix !== '' && strncmp($s, $prefix, strlen($prefix)) === 0;
    }

    /** รหัสโรคอยู่ในช่วง [from, to] ของตัวอักษร+เลข 2 หลัก เช่น E10–E14 */
    private static function inRange(string $dx, string $from, string $to): bool
    {
        if (strlen($dx) < 3) {
            return false;
        }
        $head = substr($dx, 0, 3);
        return $head >= $from && $head <= $to;
    }

    private static function isChronic(string $dx): bool
    {
        foreach (self::CHRONIC as $r) {
            if (self::inRange($dx, $r[0], $r[1])) {
                return true;
            }
        }
        return false;
    }

    /**
     * รวมรหัสโรคทั้งหมดของเคส: [รหัสปกติ => ['code' => ..., 'primary' => bool]]
     *
     * @return array<int, array{code:string, primary:bool}>
     */
    private static function allDiagnoses(array $c): array
    {
        $out = [];
        $seen = [];
        $pdx = self::norm($c['pdx'] ?? '');
        if ($pdx !== '') {
            $out[] = ['code' => $pdx, 'primary' => true];
            $seen[$pdx] = true;
        }
        $other = trim((string) ($c['dx_other'] ?? ''));
        if ($other !== '') {
            foreach (explode(',', $other) as $raw) {
                $d = self::norm($raw);
                if ($d !== '' && !isset($seen[$d])) {
                    $out[] = ['code' => $d, 'primary' => false];
                    $seen[$d] = true;
                }
            }
        }
        return $out;
    }

    /** หารหัสโรคแรกในเคสที่ตรงกับ predicate */
    private static function findDx(array $dxs, callable $fn): ?array
    {
        foreach ($dxs as $d) {
            if ($fn($d['code'])) {
                return $d;
            }
        }
        return null;
    }

    private static function dxLabel(array $hit): string
    {
        return ($hit['primary'] ? 'รหัสโรคหลัก ' : 'รหัสโรครอง ') . $hit['code'];
    }

    private static function item(string $code, string $name, string $status, string $reason, string $repGroup = 'OTHER', string $channel = 'e-Claim'): array
    {
        return [
            'code'      => $code,
            'name'      => $name,
            'status'    => $status,
            'reason'    => $reason,
            'rep_group' => $repGroup,
            'channel'   => $channel,
        ];
    }

    /**
     * @param array<string,mixed> $c เคส: scheme_main, hospmain, pdx, dx_other, age_y, sex, auth_code, adp_flags
     * @return array<int, array{code:string, name:string, status:string, reason:string, rep_group:string, channel:string}>
     */
    public static function evaluate(array $c): array
    {
        $scheme = strtoupper(trim((string) ($c['scheme_main'] ?? '')));
        $dxs = self::allDiagnoses($c);
        $pdx = self::norm($c['pdx'] ?? '');
        $hmain = trim((string) ($c['hospmain'] ?? ''));
        $hcode = (string) Config::get('HCODE', '10741');
        $age = isset($c['age_y']) && $c['age_y'] !== null && $c['age_y'] !== '' ? (int) $c['age_y'] : null;
        $sex = strtoupper(trim((string) ($c['sex'] ?? '')));
        $sex = $sex === '1' || $sex === 'M' ? 'M' : ($sex === '2' || $sex === 'F' ? 'F' : '');
        $hasAuth = trim((string) ($c['auth_code'] ?? '')) !== '';
        $flags = array_filter(array_map('trim', explode(',', (string) ($c['adp_flags'] ?? ''))));
        $out = [];
        $isUc = $scheme === 'UCS' || $scheme === 'WEL';

        // ── สิทธิ UC (บัตรทอง) ───────────────────────────────────
        if ($isUc) {
            $outsideMain = $hmain !== '' && $hmain !== $hcode;
            if ($outsideMain) {
                $out[] = self::item(
                    'HC16 WALKIN', 'OP Anywhere (30 บาทรักษาทุกที่)', $hasAuth ? 'likely' : 'check',
                    'หน่วยบริการประจำเป็น ' . $hmain . ' ไม่ใช่ ' . $hcode . ($hasAuth ? '' : ' · ยังไม่พบ Authen Code (ไม่มี → C349)') . ' · ต้องมี ADP walkin และเหตุสมควรข้ามจังหวัด',
                    'HC'
                );
            }
            $cancerHit = self::findDx($dxs, static function (string $d): bool {
                return self::startsWith($d, 'C');
            });
            if ($cancerHit !== null) {
                $out[] = self::item(
                    'HC16 CANCER', 'มะเร็งรับบริการได้ทุกที่', $cancerHit['primary'] ? 'likely' : 'check',
                    self::dxLabel($cancerHit) . ' ขึ้นต้น C · ต้องมี ADP cancer',
                    'HC'
                );
            }
            if ($outsideMain) {
                $aeHit = self::findDx($dxs, static function (string $d): bool {
                    return self::startsWith($d, 'S') || self::startsWith($d, 'T');
                });
                if ($aeHit !== null) {
                    $out[] = self::item(
                        'AE04 OPAE', 'อุบัติเหตุ/ฉุกเฉิน นอกหน่วยบริการประจำ', 'check',
                        self::dxLabel($aeHit) . ' (กลุ่มบาดเจ็บ) นอกหน่วยบริการประจำ · ต้องเป็นข้ามจังหวัด/เข้าเงื่อนไข และเลือก "เงื่อนไขการเรียกเก็บ" ให้ตรง (ไม่ตรง → C512)',
                        'AE'
                    );
                }
            }
            if (in_array('DRUG_DELIVERY', $flags, true)) {
                $out[] = self::item(
                    'HC14 DRUG_DELIVERY', 'ค่าจัดส่งยาถึงบ้าน (50 บาท/ครั้ง)', $hasAuth ? 'likely' : 'check',
                    'พบรายการรับยาที่บ้าน' . ($hasAuth ? '' : ' · ยังไม่ปิดสิทธิ (Authen)') . ' · ต้องเป็นโรคไม่ซับซ้อน สมัครใจ และบันทึกหมวด 19',
                    'HC'
                );
            }
            if (in_array('TELEMED', $flags, true)) {
                $out[] = self::item(
                    'HC15 TELEMED', 'บริการสาธารณสุขทางไกล (50 บาท/ครั้ง)', $hasAuth ? 'likely' : 'check',
                    'พบรายการค่าบริการ Telemed' . ($hasAuth ? '' : ' · ยังไม่ปิดสิทธิ (Authen)') . ' · ต้องเป็นโรคเรื้อรังรายเก่า อาการคงที่ และ รพ. ขึ้นทะเบียน H24',
                    'HC'
                );
            }
            if (in_array('SPECC', $flags, true)) {
                $chronicHit = self::findDx($dxs, static function (string $d): bool {
                    return self::isChronic($d);
                });
                $out[] = self::item(
                    'HC LAB นอกหน่วย', 'ค่าเก็บสิ่งส่งตรวจ LAB นอกหน่วยบริการ (80 บาท)', $chronicHit !== null ? 'likely' : 'check',
                    $chronicHit !== null
                        ? 'พบรายการ LAB นอกหน่วย และ' . self::dxLabel($chronicHit) . ' อยู่ในกลุ่มโรคเรื้อรัง'
                        : 'พบรายการ LAB นอกหน่วย แต่รหัสโรค ' . ($pdx !== '' ? $pdx : '(ว่าง)') . ' ไม่อยู่ในกลุ่มโรคเรื้อรังที่กำหนด (PA23)',
                    'HC'
                );
            }
            if (in_array('HC_HIGH_COST', $flags, true)) {
                $out[] = self::item(
                    'HC_HIGH_COST', 'ค่าใช้จ่ายสูง / ยาบัญชี จ(2) (HC)', 'check',
                    'พบรายการที่ผูกกลุ่ม HC / ยาบัญชี จ(2) ใน HOSxP · ตรวจข้อบ่งชี้และเอกสารแนบก่อนส่งเบิก',
                    'HC'
                );
            }
            if (in_array('INST', $flags, true)) {
                $out[] = self::item(
                    'INST', 'อวัยวะเทียม / อุปกรณ์การแพทย์ (INST)', 'check',
                    'พบรายการที่ผูกกลุ่มอวัยวะเทียม/อุปกรณ์ (INST) ใน HOSxP · ตรวจรหัสอุปกรณ์ตามรายการ สปสช.',
                    'INST'
                );
            }
            if (in_array('HERB', $flags, true)) {
                $out[] = self::item(
                    'HERB', 'ยาสมุนไพรในบัญชียาหลัก (HERB)', $hasAuth ? 'likely' : 'check',
                    'พบรายการยาสมุนไพรใน HOSxP' . ($hasAuth ? '' : ' · ยังไม่พบ Authen Code') . ' · ตรวจรหัส TMT/เงื่อนไข 32 กลุ่ม',
                    'DRUG'
                );
            }
        }

        // ── บริการส่งเสริมป้องกัน (PP) — ตรวจทั้งโรคหลัก (pdx) และโรครอง (dx0–dx5) ──
        if ($isUc && !empty($dxs)) {
            foreach (self::PP as $r) {
                $hit = self::findDx($dxs, static function (string $code) use ($r): bool {
                    foreach ($r['dx'] as $prefix) {
                        if (self::startsWith($code, $prefix)) {
                            return true;
                        }
                    }
                    return false;
                });
                if ($hit === null) {
                    continue;
                }
                $fit = $age !== null && $age >= $r['min'] && $age <= $r['max'] && ($r['sex'] === '' || $r['sex'] === $sex);
                $status = $fit && empty($r['check']) ? 'likely' : 'check';
                $why = self::dxLabel($hit) . ' ตรงรายการ PP ข้อ ' . $r['no'];
                if (!$fit) {
                    $why .= ' แต่อายุ/เพศไม่ตรงกลุ่มเป้าหมาย' . ($age === null ? ' (ไม่ทราบอายุ)' : '') . ' (PA25)';
                } elseif (!empty($r['note'])) {
                    $why .= ' · ' . $r['note'];
                }
                $why .= ' · ส่งผ่าน ' . $r['ch'] . ' · ยังไม่ได้ตรวจความถี่จากประวัติย้อนหลัง';
                $channel = $r['ch'] === 'KTB' ? 'KTB' : 'e-Claim';
                $out[] = self::item('PP ' . $r['name'], 'PP · ' . $r['name'], $status, $why, 'PP', $channel);
            }
        }

        // ── สิทธิอื่น ─────────────────────────────────────────────
        if ($scheme === 'OFC') {
            $out[] = self::item('OFC OPCS', 'ข้าราชการ ผู้ป่วยนอก (กรมบัญชีกลาง)', $hasAuth ? 'likely' : 'check', $hasAuth ? 'มีรหัสอนุมัติ (Approval Code) แล้ว' : 'ยังไม่พบ Approval Code — ผู้ป่วยนอกข้าราชการต้องมีรหัสอนุมัติก่อนส่งเบิก', 'SCHEME');
        } elseif ($scheme === 'LGO') {
            $out[] = self::item('LGO', 'ข้าราชการ อปท. (ส่ง e-Claim ตามสิทธิจริง)', 'check', 'ส่งใน e-Claim ตามสิทธิจริง · ต้องตรวจสิทธิ/รหัสอนุมัติ', 'SCHEME');
        } elseif ($scheme === 'BKK') {
            $out[] = self::item('BKK', 'ข้าราชการ กทม. (ส่ง e-Claim ตามสิทธิจริง)', 'check', 'ส่งใน e-Claim ตามสิทธิจริง · ต้องตรวจสิทธิ/รหัสอนุมัติ', 'SCHEME');
        } elseif ($scheme === 'SSS') {
            $out[] = self::item('SSS', 'ประกันสังคม — เหมาจ่ายรายหัว', 'info', 'ผู้ป่วยนอกประกันสังคมเหมาจ่ายรายหัวให้ รพ. ไม่ส่งเบิกรายครั้ง (ส่งเบิกเฉพาะผู้ป่วยในค่าใช้จ่ายสูง AdjRW ≥ 2)', 'INFO');
        } elseif ($scheme === 'FWF') {
            $out[] = self::item('FWF', 'ประกันสุขภาพคนต่างด้าว', 'check', 'ตามที่ สสจ. แจ้ง — เอกสารที่หาได้ยังไม่ครบ ต้องตรวจเงื่อนไขกับกระทรวงสาธารณสุข', 'SCHEME');
        }

        return $out;
    }

    /** ตรวจว่ากองทุนที่คาดไว้ ($fund) ปรากฏอยู่ในชุดข้อความกองทุนของ REP ที่จับคู่แล้วหรือไม่ */
    private static function fundCoveredByRep(array $fund, string $repFundHaystack): bool
    {
        $group = (string) ($fund['rep_group'] ?? 'OTHER');
        if ($group === 'SCHEME' || $group === 'INFO') {
            return true;
        }
        $code = (string) ($fund['code'] ?? '');
        $keywords = self::REP_KEYWORDS[$code] ?? ($group === 'PP' ? ['PP', 'ANC', 'FP', 'SCREEN'] : [$group]);
        foreach ($keywords as $kw) {
            if ($kw !== '' && strpos($repFundHaystack, $kw) !== false) {
                return true;
            }
        }
        return false;
    }

    /**
     * เปรียบเทียบ "กองทุนที่คาดว่าเบิกได้ (HOSxP)" กับ "ผล REP จริงทั้งหมดของเคส" และยอดเงิน
     *
     * @param array<int, array<string,mixed>> $funds      ผลจาก evaluate()
     * @param array<int, array<string,mixed>> $repResults แถวจาก insure_claim_result ทั้งหมดของเคสนี้
     * @param float                           $payFund    ยอดลูกหนี้สิทธิใน HOSxP (paidst = 02)
     * @return array<string,mixed>
     */
    public static function reconcile(array $funds, array $repResults, float $payFund): array
    {
        $repCount = count($repResults);
        $repClaimTotal = 0.0;
        $repPaidTotal = 0.0;
        $repFunds = [];
        $hasIssue = false;
        $haystackParts = [];

        foreach ($repResults as $r) {
            $repClaimTotal += (float) ($r['claim_amount'] ?? 0);
            $repPaidTotal += (float) ($r['paid_amount'] ?? 0);
            $st = (string) ($r['status'] ?? '');
            if ($st === 'error' || $st === 'denied' || $st === 'partial') {
                $hasIssue = true;
            }
            $fm = trim((string) ($r['fund_main'] ?? ''));
            $fs = trim((string) ($r['fund_sub'] ?? ''));
            $label = $fm !== '' && $fs !== '' ? "{$fm} / {$fs}" : ($fm !== '' ? $fm : $fs);
            if ($label !== '' && !in_array($label, $repFunds, true)) {
                $repFunds[] = $label;
            }
            if ($fm !== '' || $fs !== '') {
                $haystackParts[] = strtoupper($fm . ' ' . $fs);
            }
        }

        $repClaimTotal = round($repClaimTotal, 2);
        $repPaidTotal = round($repPaidTotal, 2);
        $claimDiff = $repCount > 0 ? round($repClaimTotal - $payFund, 2) : null;
        $underclaimed = $repCount > 0 && $payFund > 0 && ($payFund - $repClaimTotal) >= 1.0;

        $missedFunds = [];
        $haystack = implode(' ', $haystackParts);
        if ($repCount > 0 && $haystack !== '') {
            foreach ($funds as $f) {
                if (($f['status'] ?? '') === 'info' || ($f['channel'] ?? '') === 'KTB') {
                    continue;
                }
                if (!self::fundCoveredByRep($f, $haystack)) {
                    $missedFunds[] = [
                        'code'   => (string) $f['code'],
                        'name'   => (string) $f['name'],
                        'status' => (string) $f['status'],
                    ];
                }
            }
        }

        if ($repCount === 0) {
            $rStatus = 'pending';
            $rLabel = 'ยังไม่มีผล REP';
        } elseif ($hasIssue) {
            $rStatus = 'issue';
            $rLabel = 'มีรายการติด C / DENY / จ่าย 0';
        } elseif (!empty($missedFunds)) {
            $rStatus = 'missed_fund';
            $rLabel = 'อาจตกหล่น ' . count($missedFunds) . ' กองทุน';
        } elseif ($underclaimed) {
            $rStatus = 'underclaimed';
            $rLabel = 'ส่งเบิกต่ำกว่ายอดสิทธิ ' . number_format($payFund - $repClaimTotal, 2) . ' ฿';
        } else {
            $rStatus = 'complete';
            $rLabel = 'ครบตามคาด';
        }

        return [
            'status'          => $rStatus,
            'label'           => $rLabel,
            'rep_count'       => $repCount,
            'rep_funds'       => $repFunds,
            'rep_claim_total' => $repClaimTotal,
            'rep_paid_total'  => $repPaidTotal,
            'claim_diff'      => $claimDiff,
            'underclaimed'    => $underclaimed,
            'missed_funds'    => $missedFunds,
        ];
    }
}
