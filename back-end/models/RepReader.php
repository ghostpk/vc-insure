<?php

/**
 * อ่านไฟล์ REP (.xls) ที่ดาวน์โหลดจาก e-Claim ของ สปสช. — ไม่ติดต่อฐานข้อมูล ไม่เขียนไฟล์
 * คืน ['success'=>true,'data'=>[...]] หรือ ['success'=>false,'message'=>ข้อความไทยบอกเหตุ]
 *
 * ตรวจ "ลายเซ็น" ก่อนอ่าน (ชื่อชีต + หัวคอลัมน์สำคัญ) ถ้า สปสช. เปลี่ยนแบบฟอร์มจะปฏิเสธพร้อมบอกว่าคอลัมน์ไหนหาย
 * คอลัมน์ค้นจาก "ข้อความหัวตาราง" ไม่ใช้เลขลำดับตายตัว เพื่อทนต่อการสลับ/เพิ่มคอลัมน์
 *
 * ผลที่ตรวจกับไฟล์จริง (OP 25690929, 407 เคส):
 *  - ชีต Summary นับเฉพาะเคสที่ "ผ่าน" (Error Code = '-') → ยอดชดเชยรวมต้องเท่ากับผลรวมคอลัมน์ "ชดเชยสุทธิ" ของเคสที่ผ่าน
 *  - 30 แถวท้ายชีต Detail ที่คอลัมน์แรกมีข้อความ คือ "หมายเหตุ" ไม่ใช่เคส (เคสจริงคือแถวที่ REP No. เป็นตัวเลขและมี TRAN_ID)
 *  - วันที่ในชีต Detail เป็น ค.ศ. ชีตอื่นเป็น พ.ศ. → แปลงอัตโนมัติ (ปี > 2400 = พ.ศ.)
 */
class RepReader
{
    /** ชีตที่ต้องมีเสมอในไฟล์ REP (ชีตรายการย่อยอย่าง Data DENY / Data sheet 0 / Data Drug สปสช. จะสร้างเฉพาะเมื่อมีรายการจริง) */
    public const REQUIRED_SHEETS = ['Detail', 'Summary'];
    public const SHEETS = self::REQUIRED_SHEETS;
    /** แถวหัวตารางของชีต Detail (index เริ่ม 0) = แถว 6–8 ในไฟล์ และแถวข้อมูลเริ่มที่ index 8 */
    private const DETAIL_HEAD = [5, 6, 7];
    private const DETAIL_FIRST = 8;

    /**
     * @param string $path path ไฟล์ .xls  @param string $originalName ชื่อไฟล์เดิม (ใช้แยก hcode/ประเภท/วันส่ง)
     *
     * ไฟล์ .xls ที่เสียหาย/ถูกตัดท้าย ทำให้ตัวอ่านพ่นคำเตือนต่อเนื่องเป็นล้านครั้ง (กิน log และเวลา)
     * → นับคำเตือนระหว่างอ่าน เกิน 200 ครั้งถือว่าไฟล์เสีย หยุดทันที
     */
    public static function readFile(string $path, string $originalName): array
    {
        // ตัวอ่าน .xls (SimpleXLS ของ shuchkin, MIT) โหลดตอนใช้จริง — ถ้าไฟล์หายบนเซิร์ฟเวอร์จะตอบข้อความชัดเจน ไม่ทำให้ API ส่วนอื่นล้ม
        $lib = __DIR__ . '/../src/XlsBiff.php';
        if (!is_file($lib)) {
            error_log('VC-Insure: src/XlsBiff.php is missing (xls reader)');
            return self::fail('ระบบอ่านไฟล์ REP ยังติดตั้งไม่ครบ (ไม่พบ src/XlsBiff.php บนเซิร์ฟเวอร์) กรุณาแจ้งผู้ดูแล');
        }
        require_once $lib;
        $count = 0;
        set_error_handler(function ($no, $str) use (&$count) {
            if (++$count > 200) {
                throw new \ErrorException('xls too many warnings');
            }
            return true;
        });
        try {
            return self::readFileInner($path, $originalName);
        } catch (\ErrorException $e) {
            return self::fail('ไฟล์เสียหายหรือไม่ครบ (ดาวน์โหลดไม่สมบูรณ์?) — ให้ดาวน์โหลดไฟล์ REP ใหม่จาก e-Claim');
        } finally {
            restore_error_handler();
        }
    }

    private static function readFileInner(string $path, string $originalName): array
    {
        $x = \Shuchkin\SimpleXLS::parseFile($path);
        if (!$x) {
            return self::fail('อ่านไฟล์ไม่ได้ — ต้องเป็นไฟล์ .xls (Excel 97-2003) ที่ดาวน์โหลดจากระบบ e-Claim (REP)');
        }

        $names = array_map('trim', $x->sheetNames());
        $missing = array_values(array_diff(self::REQUIRED_SHEETS, $names));
        if ($missing) {
            return self::fail('ไม่ใช่ไฟล์ REP ของ สปสช. — ไม่พบชีต: ' . implode(', ', $missing));
        }
        $sheet = array_flip($names);

        // ── Detail: หัวตาราง ─────────────────────────────────────
        $det = $x->rows($sheet['Detail']);
        $heads = self::headers($det, self::DETAIL_HEAD);
        $need = [
            'rep_no' => ['eq', 'REP No.'], 'tran_id' => ['eq', 'TRAN_ID'], 'hn' => ['eq', 'HN'], 'an' => ['eq', 'AN'],
            'pid' => ['eq', 'PID'], 'error' => ['eq', 'Error Code'], 'seq_no' => ['eq', 'SEQ NO'],
            'service' => ['eq', 'วันเข้ารักษา'], 'paid' => ['sw', 'ชดเชยสุทธิ'], 'claim' => ['sw', 'รวมยอดเรียกเก็บ'],
        ];
        $opt = [
            'type' => ['eq', 'ประเภทผู้ป่วย'], 'discharge' => ['eq', 'วันจำหน่าย'], 'fund_main' => ['eq', 'กองทุนหลัก'],
            'fund_sub' => ['eq', 'กองทุนย่อย'], 'scheme_main' => ['eq', 'สิทธิหลัก'], 'scheme_sub' => ['eq', 'สิทธิย่อย'],
            'drg' => ['eq', 'DRG'], 'rw' => ['eq', 'RW'], 'adjrw' => ['sw', 'AdjRW_NHSO'], 'late' => ['sw', 'ล่าช้า (PS)'],
            'remark' => ['eq', 'Remark'], 'audit' => ['eq', 'AUDIT RESULTS'], 'invoice' => ['eq', 'INVOICE NO'],
        ];
        $col = [];
        $lack = [];
        foreach ($need as $k => $rule) {
            $c = self::findCol($heads, $rule[0], $rule[1]);
            if ($c === null) {
                $lack[] = $rule[1];
            } else {
                $col[$k] = $c;
            }
        }
        if ($lack) {
            return self::fail('ไฟล์ไม่ตรงรูปแบบ REP ที่ระบบรู้จัก — ชีต Detail ไม่พบคอลัมน์: ' . implode(', ', $lack) . ' (ถ้า สปสช. เปลี่ยนแบบฟอร์ม ให้แจ้งผู้พัฒนา)');
        }
        foreach ($opt as $k => $rule) {
            $col[$k] = self::findCol($heads, $rule[0], $rule[1]);
        }

        // คอลัมน์ยอดรายกองทุน: จาก "ค่าใช้จ่ายสูง (HC)" ถึงก่อน "base rate เดิม" + คอลัมน์ FS/VA ท้ายตาราง
        $fundCols = self::fundColumns($heads);

        // ── เคส ──────────────────────────────────────────────────
        $cases = [];
        $noteRows = 0;
        foreach (array_slice($det, self::DETAIL_FIRST, null, true) as $r) {
            $rep = trim((string) ($r[$col['rep_no']] ?? ''));
            $tran = trim((string) ($r[$col['tran_id']] ?? ''));
            if ($rep === '' && $tran === '') {
                continue; // แถวว่าง
            }
            if (!preg_match('/^\d+$/', $rep) || $tran === '') {
                $noteRows++; // หมายเหตุท้ายตาราง
                continue;
            }
            $err = trim((string) ($r[$col['error']] ?? ''));
            $paid = self::num($r[$col['paid']] ?? 0);
            $break = [];
            foreach ($fundCols as $c => $label) {
                $v = self::num($r[$c] ?? 0);
                if ($v != 0.0) {
                    $break['c' . $c] = $v;
                }
            }
            $cases[] = [
                'rep_no'      => $rep,
                'tran_id'     => $tran,
                'seq_no'      => trim((string) ($r[$col['seq_no']] ?? '')),
                'hn'          => trim((string) ($r[$col['hn']] ?? '')),
                'an'          => trim((string) ($r[$col['an']] ?? '')),
                'pid'         => preg_replace('/\D/', '', (string) ($r[$col['pid']] ?? '')),
                'case_type'   => self::opt($r, $col['type']),
                'service_dt'  => self::dateTime($r[$col['service']] ?? ''),
                'discharge_dt' => self::dateTime(self::opt($r, $col['discharge'])),
                'error_code'  => $err,
                'error_class' => self::errorClass($err),
                'fund_main'   => self::opt($r, $col['fund_main']),
                'fund_sub'    => self::opt($r, $col['fund_sub']),
                'scheme_main' => self::opt($r, $col['scheme_main']),
                'scheme_sub'  => self::opt($r, $col['scheme_sub']),
                'claim_amount' => self::num($r[$col['claim']] ?? 0),
                'paid_amount' => $paid,
                'late_pct'    => self::num(self::opt($r, $col['late'])),
                'drg'         => self::opt($r, $col['drg']),
                'rw'          => self::num(self::opt($r, $col['rw'])),
                'adjrw'       => self::num(self::opt($r, $col['adjrw'])),
                'remark'      => self::opt($r, $col['remark']),
                'audit_result' => self::opt($r, $col['audit']),
                'invoice_no'  => self::opt($r, $col['invoice']),
                'fund_breakdown' => $break,
            ];
        }
        if (!$cases) {
            return self::fail('ไม่พบเคสในชีต Detail (ไฟล์ว่าง หรือรูปแบบไม่ตรง)');
        }

        // ── Summary ──────────────────────────────────────────────
        $summary = self::readSummary($x->rows($sheet['Summary']));
        if ($summary === null) {
            return self::fail('ไม่พบแถวสรุปในชีต Summary (ต้องมีเลข REP 9 หลัก) — รูปแบบไฟล์อาจเปลี่ยน');
        }

        // ── รายการย่อย (แต่ละชีตจะมีเฉพาะเมื่อไฟล์นี้มีรายการประเภทนั้น) ──
        $items = array_merge(
            isset($sheet['Data DENY']) ? self::readDeny($x->rows($sheet['Data DENY'])) : [],
            isset($sheet['Data sheet 0']) ? self::readZero($x->rows($sheet['Data sheet 0'])) : [],
            isset($sheet['Data Drug']) ? self::readDrug($x->rows($sheet['Data Drug'])) : []
        );

        return ['success' => true, 'data' => [
            'meta'      => self::fileMeta($originalName, $cases, $summary),
            'summary'   => $summary,
            'cases'     => $cases,
            'items'     => $items,
            'fund_columns' => $fundCols,
            'note_rows' => $noteRows,
            'checks'    => self::reconcile($cases, $summary),
        ]];
    }

    // ── ส่วนช่วย ─────────────────────────────────────────────────

    private static function fail(string $message): array
    {
        return ['success' => false, 'message' => $message];
    }

    private static function clean($v): string
    {
        return trim((string) preg_replace('/\s+/u', ' ', (string) $v));
    }

    public static function num($v): float
    {
        $s = str_replace([',', ' '], '', (string) $v);
        return is_numeric($s) ? (float) $s : 0.0;
    }

    private static function opt(array $row, $c): string
    {
        return $c === null ? '' : trim((string) ($row[$c] ?? ''));
    }

    /** @return array<int,array<int,string>> col => [ข้อความหัวแต่ละชั้น] */
    private static function headers(array $rows, array $idx): array
    {
        $h = [];
        foreach ($idx as $i) {
            foreach (($rows[$i] ?? []) as $c => $v) {
                $t = self::clean($v);
                if ($t !== '') {
                    $h[$c][] = $t;
                }
            }
        }
        return $h;
    }

    /** หาคอลัมน์ที่หัวชั้นใดชั้นหนึ่ง "เท่ากับ" (eq) หรือ "ขึ้นต้นด้วย" (sw) ข้อความ — คืนคอลัมน์แรกที่เจอ */
    private static function findCol(array $heads, string $mode, string $needle): ?int
    {
        foreach ($heads as $c => $tiers) {
            foreach ($tiers as $t) {
                if ($mode === 'eq' ? strcasecmp($t, $needle) === 0 : (stripos($t, $needle) === 0)) {
                    return (int) $c;
                }
            }
        }
        return null;
    }

    /** @return array<int,string> col => ป้ายชื่อคอลัมน์ยอดรายกองทุน */
    private static function fundColumns(array $heads): array
    {
        $start = self::findCol($heads, 'sw', 'ค่าใช้จ่ายสูง (HC)');
        $baseRate = self::findCol($heads, 'sw', 'base rate เดิม');
        $va = self::findCol($heads, 'eq', 'VA');
        $out = [];
        if ($start === null || $baseRate === null || $baseRate <= $start) {
            return $out;
        }
        $ranges = [[$start, $baseRate - 1]];
        if ($va !== null && $va > $baseRate + 3) {
            $ranges[] = [$baseRate + 3, $va - 1]; // FS ท้ายตาราง (หลัง base rate 3 คอลัมน์)
        }
        foreach ($ranges as [$a, $b]) {
            for ($c = $a; $c <= $b; $c++) {
                $out[$c] = implode(' · ', $heads[$c] ?? ['คอลัมน์ ' . $c]);
            }
        }
        return $out;
    }

    /** '-' = ผ่าน · ตัวเลข = ติดรหัส C · DENY · อื่นๆ (เช่น D001 ไม่ผ่านตรวจก่อนจ่าย OSR) */
    public static function errorClass(string $e): string
    {
        if ($e === '' || $e === '-') {
            return 'none';
        }
        if (strcasecmp($e, 'DENY') === 0) {
            return 'deny';
        }
        if (preg_match('/^\d+$/', $e)) {
            return 'c';
        }
        return 'other';
    }

    /** 'dd/mm/yyyy[ hh:mm[:ss]]' (ค.ศ. หรือ พ.ศ.) → 'Y-m-d H:i:s' หรือ null */
    public static function dateTime($v): ?string
    {
        $s = trim((string) $v);
        if (!preg_match('#^(\d{1,2})/(\d{1,2})/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$#', $s, $m)) {
            return null;
        }
        $y = (int) $m[3];
        if ($y > 2400) {
            $y -= 543;
        }
        if (!checkdate((int) $m[2], (int) $m[1], $y)) {
            return null;
        }
        return sprintf('%04d-%02d-%02d %02d:%02d:%02d', $y, $m[2], $m[1], $m[4] ?? 0, $m[5] ?? 0, $m[6] ?? 0);
    }

    // ── Summary ─────────────────────────────────────────────────

    private static function readSummary(array $rows): ?array
    {
        // หัว: แถว 2 (ชื่อบล็อก) · แถว 4 (ชื่อกลุ่มกองทุน) · แถว 5 (เรียกเก็บ/ชดเชย) → index 1, 3, 4
        $h = self::headers($rows, [1, 3, 4]);
        $totalPaidCol = self::findCol($h, 'sw', 'จ่ายชดเชยทั้งสิ้น');
        $orgPaidCol = self::findCol($h, 'sw', 'จ่ายชดเชยต้นสังกัด');
        $normal = self::findCol($h, 'sw', 'ข้อมูลปกติ');
        if ($normal === null || $totalPaidCol === null) {
            return null;
        }
        $groupNames = ['HC', 'AE', 'INST', 'IP', 'DMIS', 'PP', 'DRUG'];
        $groups = []; // name => [claimCol, paidCol]
        for ($c = $normal + 3; $c < $totalPaidCol; $c++) {
            foreach ($h[$c] ?? [] as $t) {
                if (in_array($t, $groupNames, true)) {
                    $groups[$t] = [$c, $c + 1];
                }
            }
        }
        $out = [];
        foreach ($rows as $i => $r) {
            if ($i < 5 || !preg_match('/^\d{9}$/', trim((string) ($r[2] ?? '')))) {
                continue;
            }
            $g = [];
            foreach ($groups as $name => [$cc, $pc]) {
                $g[$name] = ['claim' => self::num($r[$cc] ?? 0), 'paid' => self::num($r[$pc] ?? 0)];
            }
            $out[] = [
                'period'  => trim((string) ($r[0] ?? '')),
                'hcode'   => trim((string) ($r[1] ?? '')),
                'rep_no'  => trim((string) $r[2]),
                'total'   => (int) self::num($r[$normal] ?? 0),
                'passed'  => (int) self::num($r[$normal + 1] ?? 0),
                'failed'  => (int) self::num($r[$normal + 2] ?? 0),
                'groups'  => $g,
                'paid_org' => $orgPaidCol === null ? 0.0 : self::num($r[$orgPaidCol] ?? 0),
                'paid_total' => self::num($r[$totalPaidCol] ?? 0),
            ];
        }
        return $out ?: null;
    }

    /** เทียบจำนวนเคส/ยอดชดเชยของเคสที่ผ่านกับชีต Summary ต่อ REP */
    private static function reconcile(array $cases, array $summary): array
    {
        $by = [];
        foreach ($cases as $c) {
            $k = $c['rep_no'];
            $by[$k] = $by[$k] ?? ['total' => 0, 'passed' => 0, 'failed' => 0, 'paid_passed' => 0.0, 'claim_passed' => 0.0];
            $by[$k]['total']++;
            if ($c['error_class'] === 'none') {
                $by[$k]['passed']++;
                $by[$k]['paid_passed'] += $c['paid_amount'];
                $by[$k]['claim_passed'] += $c['claim_amount'];
            } else {
                $by[$k]['failed']++;
            }
        }
        $rows = [];
        $ok = true;
        foreach ($summary as $s) {
            $d = $by[$s['rep_no']] ?? ['total' => 0, 'passed' => 0, 'failed' => 0, 'paid_passed' => 0.0, 'claim_passed' => 0.0];
            $countOk = $d['total'] === $s['total'] && $d['passed'] === $s['passed'] && $d['failed'] === $s['failed'];
            $paidOk = abs($d['paid_passed'] - $s['paid_total']) < 0.02;
            $ok = $ok && $countOk && $paidOk;
            $rows[] = ['rep_no' => $s['rep_no'], 'count_ok' => $countOk, 'paid_ok' => $paidOk,
                       'sheet' => ['total' => $s['total'], 'passed' => $s['passed'], 'failed' => $s['failed'], 'paid' => $s['paid_total']],
                       'detail' => ['total' => $d['total'], 'passed' => $d['passed'], 'failed' => $d['failed'], 'paid' => round($d['paid_passed'], 2)]];
        }
        // REP ที่มีเคสแต่ไม่อยู่ในชีต Summary
        foreach ($by as $rep => $d) {
            $rep = (string) $rep; // คีย์ที่เป็นตัวเลขล้วน PHP แปลงเป็น int ให้เอง
            if (!in_array($rep, array_column($summary, 'rep_no'), true)) {
                $ok = false;
                $rows[] = ['rep_no' => $rep, 'count_ok' => false, 'paid_ok' => false, 'sheet' => null,
                           'detail' => ['total' => $d['total'], 'passed' => $d['passed'], 'failed' => $d['failed'], 'paid' => round($d['paid_passed'], 2)]];
            }
        }
        return ['reconciled' => $ok, 'per_rep' => $rows];
    }

    // ── ชื่อไฟล์ ────────────────────────────────────────────────

    /** eclaim_{HCODE}_{OP|IP}_{YYYYMMDD พ.ศ.}_{เลขลำดับ}.xls */
    private static function fileMeta(string $name, array $cases, array $summary): array
    {
        $meta = ['hcode' => $summary[0]['hcode'] ?? '', 'case_type' => '', 'send_date' => null, 'filename_ok' => false];
        if (preg_match('/^eclaim_(\d+)_(OP|IP)_(\d{4})(\d{2})(\d{2})_(\d+)\.xls$/i', $name, $m)) {
            $y = (int) $m[3];
            $y = $y > 2400 ? $y - 543 : $y;
            $meta['filename_ok'] = true;
            $meta['hcode'] = $meta['hcode'] !== '' ? $meta['hcode'] : $m[1];
            $meta['file_hcode'] = $m[1];
            $meta['case_type'] = strtoupper($m[2]);
            $meta['send_date'] = checkdate((int) $m[4], (int) $m[5], $y) ? sprintf('%04d-%02d-%02d', $y, $m[4], $m[5]) : null;
        }
        if ($meta['case_type'] === '') {
            $meta['case_type'] = strtoupper($cases[0]['case_type'] ?? '');
        }
        return $meta;
    }

    // ── ชีตรายการย่อย (แถวข้อมูลเริ่ม index 6) ───────────────────

    private static function itemRows(array $rows): array
    {
        $out = [];
        foreach (array_slice($rows, 6) as $r) {
            if (preg_match('/^\d+$/', trim((string) ($r[0] ?? ''))) && trim((string) ($r[1] ?? '')) !== '') {
                $out[] = $r;
            }
        }
        return $out;
    }

    private static function readDeny(array $rows): array
    {
        $o = [];
        foreach (self::itemRows($rows) as $r) {
            $o[] = ['kind' => 'DENY', 'tran_id' => trim((string) $r[1]), 'fund' => trim((string) ($r[8] ?? '')),
                'claim_code' => trim((string) ($r[9] ?? '')), 'category' => trim((string) ($r[10] ?? '')), 'tmt' => '',
                'qty_claim' => self::num($r[11] ?? 0), 'qty_paid' => 0.0, 'amount_claim' => 0.0, 'amount_paid' => 0.0,
                'deny_code' => trim((string) ($r[12] ?? '')), 'reason' => ''];
        }
        return $o;
    }

    private static function readZero(array $rows): array
    {
        $o = [];
        foreach (self::itemRows($rows) as $r) {
            $o[] = ['kind' => 'ZERO', 'tran_id' => trim((string) $r[1]), 'fund' => trim((string) ($r[8] ?? '')),
                'claim_code' => trim((string) ($r[9] ?? '')), 'tmt' => trim((string) ($r[10] ?? '')), 'category' => trim((string) ($r[11] ?? '')),
                'qty_claim' => self::num($r[12] ?? 0), 'qty_paid' => self::num($r[13] ?? 0), 'amount_claim' => 0.0,
                'amount_paid' => self::num($r[14] ?? 0), 'deny_code' => '', 'reason' => trim((string) ($r[15] ?? ''))];
        }
        return $o;
    }

    /** ชีตยา: ใช้เฉพาะแถวที่ติดรหัสผิดหรือได้รับชดเชยน้อยกว่าที่ขอ (ที่เหลือเป็นแถวปกติ ไม่ต้องเก็บทุกแถว) */
    private static function readDrug(array $rows): array
    {
        $o = [];
        foreach (self::itemRows($rows) as $r) {
            $claim = self::num($r[17] ?? 0);
            $paid = self::num($r[19] ?? 0);
            $err = trim((string) ($r[21] ?? ''));
            if ($err === '' && $paid + 0.005 >= $claim) {
                continue;
            }
            $o[] = ['kind' => 'DRUG', 'tran_id' => trim((string) $r[1]), 'fund' => '',
                'claim_code' => trim((string) ($r[8] ?? '')), 'tmt' => trim((string) ($r[9] ?? '')), 'category' => trim((string) ($r[12] ?? '')),
                'qty_claim' => self::num($r[15] ?? 0), 'qty_paid' => 0.0, 'amount_claim' => $claim, 'amount_paid' => $paid,
                'deny_code' => $err, 'reason' => trim((string) ($r[10] ?? ''))];
        }
        return $o;
    }
}
