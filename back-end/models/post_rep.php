<?php

require_once __DIR__ . '/RepReader.php';
require_once __DIR__ . '/../Crypto.php';

/**
 * อัปโหลด REP: อ่านแล้วแสดงตัวอย่าง (preview) → ยืนยันแล้วบันทึกผลลงฐาน (commit)
 * "ใครเป็นคนทำ" ($actor) มาจาก JWT ที่ controller ยืนยันแล้วเท่านั้น
 *
 * ไฟล์ต้นฉบับมีเลขบัตรและชื่อผู้ป่วย: เก็บใน storage/ (นอก webroot, .htaccess ปิดไว้) · ในฐานไม่เก็บชื่อ เก็บเลขบัตรแบบเข้ารหัส
 */
class postRepData
{
    private const OLE2_MAGIC = "\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1";

    private PDO $conn;
    private postInsureData $audit;

    public function __construct(PDO $conn, postInsureData $audit)
    {
        $this->conn  = $conn;
        $this->audit = $audit;
    }

    private static function storageDir(string $sub = ''): string
    {
        return dirname(__DIR__) . '/storage/rep' . ($sub !== '' ? '/' . $sub : '');
    }

    private static function ensureDir(string $dir): bool
    {
        return is_dir($dir) || @mkdir($dir, 0750, true) || is_dir($dir);
    }

    private function hcode(): string
    {
        return (string) Config::get('HCODE', '10741');
    }

    // ── 1) อัปโหลด + ตัวอย่าง ────────────────────────────────────

    public function postUpload(string $bytes, string $filename, string $actor, string $ip): array
    {
        $maxMb = max(1, Config::getInt('REP_MAX_MB', 20));
        if ($bytes === '') {
            return ['success' => false, 'message' => 'ไม่ได้รับไฟล์ (ถ้าไฟล์ใหญ่ ตรวจ post_max_size ของ PHP บนเซิร์ฟเวอร์)'];
        }
        if (strlen($bytes) > $maxMb * 1048576) {
            return ['success' => false, 'message' => "ไฟล์ใหญ่เกิน {$maxMb} MB"];
        }
        $filename = basename(str_replace('\\', '/', $filename));
        if (!preg_match('/\.xls$/i', $filename)) {
            return ['success' => false, 'message' => 'รองรับเฉพาะไฟล์ .xls ที่ดาวน์โหลดจากระบบ e-Claim (REP) — ไม่รับ .xlsx/.csv'];
        }
        if (strncmp($bytes, self::OLE2_MAGIC, 8) !== 0) {
            return ['success' => false, 'message' => 'ไฟล์นี้ไม่ใช่ Excel 97-2003 (.xls) จริง — ให้ดาวน์โหลดไฟล์ REP ใหม่จาก e-Claim'];
        }
        $filename = mb_substr($filename, 0, 255);
        $sha = hash('sha256', $bytes);

        try {
            $dup = $this->conn->prepare("SELECT id, status, committed_at FROM insure_rep_file WHERE sha256 = :s ORDER BY (status = 'committed') DESC LIMIT 1");
            $dup->execute(['s' => $sha]);
            $old = $dup->fetch();
            if ($old && $old['status'] === 'committed') {
                return ['success' => false, 'message' => 'ไฟล์นี้เคยบันทึกแล้วเมื่อ ' . $old['committed_at'] . ' (อัปโหลดซ้ำไม่ได้)'];
            }
            if ($old) { // preview เก่าของไฟล์เดียวกัน → ทิ้งแล้วทำใหม่
                $this->dropPreview((int) $old['id']);
            }

            $tmpDir = self::storageDir('tmp');
            if (!self::ensureDir($tmpDir)) {
                error_log('VC-Insure rep: cannot create ' . $tmpDir);
                return ['success' => false, 'message' => 'เซิร์ฟเวอร์เขียนโฟลเดอร์เก็บไฟล์ไม่ได้ (storage/rep) กรุณาแจ้งผู้ดูแล'];
            }
            $tmp = $tmpDir . '/' . $sha . '.xls';
            if (file_put_contents($tmp, $bytes) === false) {
                return ['success' => false, 'message' => 'บันทึกไฟล์ชั่วคราวไม่ได้ กรุณาแจ้งผู้ดูแล'];
            }

            $read = RepReader::readFile($tmp, $filename);
            if (!$read['success']) {
                @unlink($tmp);
                $this->audit->audit($actor, 'rep_rejected', $filename, ['reason' => $read['message']], $ip);
                return $read;
            }
            $d = $read['data'];

            if ($d['meta']['hcode'] !== '' && $d['meta']['hcode'] !== $this->hcode()) {
                @unlink($tmp);
                return ['success' => false, 'message' => 'ไฟล์นี้เป็นของหน่วยบริการ ' . $d['meta']['hcode'] . ' ไม่ใช่ ' . $this->hcode()];
            }

            $reps = array_values(array_unique(array_column($d['cases'], 'rep_no')));
            $in = implode(',', array_fill(0, count($reps), '?'));
            $q = $this->conn->prepare("SELECT r.rep_no, f.filename FROM insure_claim_result r JOIN insure_rep_file f ON f.id = r.rep_file_id WHERE r.rep_no IN ({$in}) AND f.status = 'committed' LIMIT 1");
            $q->execute($reps);
            if ($hit = $q->fetch()) {
                @unlink($tmp);
                return ['success' => false, 'message' => 'REP เลข ' . $hit['rep_no'] . ' ถูกบันทึกไปแล้วจากไฟล์ ' . $hit['filename']];
            }

            $payload = $this->buildPreview($d, $filename);
            $cnt = $payload['counts'];
            $ins = $this->conn->prepare(
                "INSERT INTO insure_rep_file (filename, sha256, hcode, case_type, send_date, rep_no, status, case_count, pass_count, fail_count,
                                              total_claim, total_paid, reconciled, summary, stored_path, uploaded_by)
                 VALUES (:fn, :sha, :hc, :ct, :sd, :rn, 'preview', :cc, :pc, :fc, :tc, :tp, :rec, :sum, :path, :u)"
            );
            $ins->execute([
                'fn' => $filename, 'sha' => $sha, 'hc' => $d['meta']['hcode'], 'ct' => $d['meta']['case_type'], 'sd' => $d['meta']['send_date'],
                'rn' => mb_substr(implode(',', $reps), 0, 100), 'cc' => $cnt['total'], 'pc' => $cnt['passed'], 'fc' => $cnt['failed'],
                'tc' => $payload['totals']['claim_all'], 'tp' => $payload['totals']['paid'], 'rec' => $d['checks']['reconciled'] ? 1 : 0,
                'sum' => json_encode($payload, JSON_UNESCAPED_UNICODE), 'path' => $tmp, 'u' => $actor,
            ]);
            $id = (int) $this->conn->lastInsertId();
            $payload['id'] = $id;
            $this->audit->audit($actor, 'rep_upload', $filename, ['id' => $id, 'cases' => $cnt['total']], $ip);
            return ['success' => true, 'data' => $payload];
        } catch (PDOException $e) {
            error_log('VC-Insure rep upload failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'อัปโหลดไม่สำเร็จ กรุณาลองใหม่'];
        } catch (Throwable $e) {
            if (isset($tmp) && is_file($tmp)) {
                @unlink($tmp);
            }
            error_log('VC-Insure rep upload error: ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
            return ['success' => false, 'message' => 'อ่านไฟล์ไม่สำเร็จ (ไฟล์อาจเสียหรือใหญ่เกินหน่วยความจำของเซิร์ฟเวอร์)'];
        }
    }

    /** ข้อมูลที่แสดงในหน้าตัวอย่าง (ไม่มีเลขบัตร/ชื่อ) */
    private function buildPreview(array $d, string $filename): array
    {
        $cases = $d['cases'];
        $counts = ['total' => count($cases), 'passed' => 0, 'failed' => 0];
        $cls = ['none' => 0, 'c' => 0, 'deny' => 0, 'other' => 0];
        $claimAll = 0.0;
        $paid = 0.0;
        $claimPassed = 0.0;
        $codes = [];
        $schemes = [];
        foreach ($cases as $c) {
            $cls[$c['error_class']]++;
            $claimAll += $c['claim_amount'];
            if ($c['error_class'] === 'none') {
                $counts['passed']++;
                $paid += $c['paid_amount'];
                $claimPassed += $c['claim_amount'];
            } else {
                $counts['failed']++;
                $codes[$c['error_code']] = ($codes[$c['error_code']] ?? 0) + 1;
            }
            $s = $c['scheme_main'] !== '' ? $c['scheme_main'] : '(ไม่ระบุ)';
            $schemes[$s] = ($schemes[$s] ?? 0) + 1;
        }

        $groups = [];
        foreach ($d['summary'] as $s) {
            foreach ($s['groups'] as $name => $g) {
                $groups[$name] = $groups[$name] ?? ['claim' => 0.0, 'paid' => 0.0];
                $groups[$name]['claim'] += $g['claim'];
                $groups[$name]['paid'] += $g['paid'];
            }
        }

        // รหัสที่ติด + รหัส DENY รายการย่อย พร้อมความหมายจากตาราง master
        $denyCount = [];
        foreach ($d['items'] as $i) {
            if ($i['kind'] === 'DENY' && $i['deny_code'] !== '') {
                $denyCount[$i['deny_code']] = ($denyCount[$i['deny_code']] ?? 0) + 1;
            }
        }
        $errCodes = $this->describe('insure_mas_error_code', array_keys($codes));
        $denyCodes = $this->describe('insure_mas_deny_code', array_keys($denyCount));
        $errList = [];
        foreach ($codes as $code => $n) {
            $isNum = preg_match('/^\d+$/', (string) $code);
            $m = $isNum ? ($errCodes[(string) $code] ?? null) : null;
            $class = RepReader::errorClass((string) $code);
            $desc = $m['description'] ?? '';
            if ($class === 'deny') {
                $desc = 'มีรายการถูกปฏิเสธ (DENY) ระดับรายการ — ดูรหัส DENY ในตารางถัดไป';
            } elseif ($code === 'D001') {
                $desc = 'ไม่ผ่านการตรวจก่อนจ่ายของระบบ OSR — ต้องตัดสินใจภายใน 10 วันนับจากวันส่ง';
            }
            $errList[] = ['code' => (string) $code, 'count' => $n, 'class' => $class,
                'description' => $desc, 'fix' => $m['fix'] ?? '', 'known' => $m !== null || !$isNum];
        }
        $denyList = [];
        foreach ($denyCount as $code => $n) {
            $m = $denyCodes[(string) $code] ?? null;
            $denyList[] = ['code' => (string) $code, 'count' => $n, 'description' => $m['description'] ?? '', 'fix' => $m['fix'] ?? '', 'known' => $m !== null];
        }
        usort($errList, function ($a, $b) { return $b['count'] <=> $a['count']; });
        usort($denyList, function ($a, $b) { return $b['count'] <=> $a['count']; });

        $warnings = [];
        if (!$d['meta']['filename_ok']) {
            $warnings[] = 'ชื่อไฟล์ไม่ตรงรูปแบบ eclaim_{HCODE}_{OP|IP}_{วันที่}_{ลำดับ}.xls — ระบบอ่านประเภท/วันส่งจากชื่อไฟล์ไม่ได้';
        }
        if (!$d['checks']['reconciled']) {
            $warnings[] = 'จำนวนเคสหรือยอดชดเชยของเคสที่ผ่านไม่ตรงกับชีต Summary — ตรวจว่าไฟล์ครบและไม่ถูกแก้ไข';
        }
        foreach ($errList as $e) {
            if (!$e['known'] && $e['class'] === 'c') {
                $warnings[] = 'รหัส C ' . $e['code'] . ' ยังไม่มีในตารางรหัส (ฉบับ 2565) — เติมความหมายได้ที่หน้า "ค้นรหัส C / DENY"';
            }
        }
        foreach ($denyList as $e) {
            if (!$e['known']) {
                $warnings[] = 'รหัส DENY ' . $e['code'] . ' ยังไม่มีความหมายในตาราง — เติมได้ที่หน้า "ค้นรหัส C / DENY"';
            }
        }
        foreach ($errList as $e) {
            if ($e['code'] === 'D001') {
                $warnings[] = 'มีเคส D001 (ไม่ผ่านตรวจก่อนจ่ายของระบบ OSR) — ต้องตัดสินใจภายใน 10 วันนับจากวันส่ง';
            }
        }

        // ตัวอย่างเคสที่ไม่ผ่าน (ไม่มี PID/ชื่อ)
        $sample = [];
        foreach ($cases as $c) {
            if ($c['error_class'] !== 'none' && count($sample) < 15) {
                $sample[] = ['tran_id' => $c['tran_id'], 'hn' => $c['hn'], 'error_code' => $c['error_code'], 'fund_main' => $c['fund_main'],
                             'claim_amount' => $c['claim_amount'], 'paid_amount' => $c['paid_amount']];
            }
        }

        return [
            'filename'    => $filename,
            'meta'        => $d['meta'],
            'counts'      => $counts,
            'class_counts' => $cls,
            'totals'      => ['claim_all' => round($claimAll, 2), 'claim_passed' => round($claimPassed, 2), 'paid' => round($paid, 2)],
            'groups'      => $groups,
            'schemes'     => $schemes,
            'summary'     => $d['summary'],
            'checks'      => $d['checks'],
            'error_codes' => $errList,
            'deny_codes'  => $denyList,
            'sample'      => $sample,
            'items'       => count($d['items']),
            'note_rows'   => $d['note_rows'],
            'warnings'    => $warnings,
        ];
    }

    /** ความหมาย/วิธีแก้ของรหัสจากตาราง master (คีย์ = รหัส) */
    private function describe(string $table, array $codes): array
    {
        $codes = array_values(array_filter(array_map('strval', $codes), 'strlen'));
        if (!$codes || !in_array($table, ['insure_mas_error_code', 'insure_mas_deny_code'], true)) {
            return [];
        }
        $in = implode(',', array_fill(0, count($codes), '?'));
        $q = $this->conn->prepare("SELECT code, description, fix FROM {$table} WHERE code IN ({$in})");
        $q->execute($codes);
        $out = [];
        foreach ($q->fetchAll() as $r) {
            $out[(string) $r['code']] = ['description' => (string) $r['description'], 'fix' => (string) $r['fix']];
        }
        return $out;
    }

    // ── 2) ยืนยันบันทึก ─────────────────────────────────────────

    public function postCommit($input, string $actor, string $ip): array
    {
        $id = isset($input['id']) ? (int) $input['id'] : 0;
        $ack = !empty($input['ack_mismatch']);
        if ($id <= 0) {
            return ['success' => false, 'message' => 'ไม่พบไฟล์ที่จะบันทึก'];
        }
        try {
            $q = $this->conn->prepare("SELECT * FROM insure_rep_file WHERE id = :id AND status = 'preview'");
            $q->execute(['id' => $id]);
            $f = $q->fetch();
            if (!$f) {
                return ['success' => false, 'message' => 'ไม่พบไฟล์ตัวอย่างนี้ (อาจถูกบันทึกหรือยกเลิกไปแล้ว) ให้อัปโหลดใหม่'];
            }
            if (!(int) $f['reconciled'] && !$ack) {
                return ['success' => false, 'message' => 'ยอดไม่ตรงกับชีต Summary — ต้องติ๊กรับทราบก่อนจึงจะบันทึกได้'];
            }
            if (!is_file($f['stored_path']) || hash_file('sha256', $f['stored_path']) !== $f['sha256']) {
                return ['success' => false, 'message' => 'ไฟล์ชั่วคราวหายหรือเปลี่ยนไป ให้อัปโหลดใหม่'];
            }
            if (Config::get('CID_ENC_KEY', '') === '' || Config::get('CID_HASH_KEY', '') === '') {
                return ['success' => false, 'message' => 'เซิร์ฟเวอร์ยังไม่ได้ตั้งคีย์เข้ารหัสเลขบัตร (CID_ENC_KEY / CID_HASH_KEY) กรุณาแจ้งผู้ดูแล'];
            }

            $read = RepReader::readFile($f['stored_path'], $f['filename']);
            if (!$read['success']) {
                return $read;
            }
            $d = $read['data'];

            $reps = array_values(array_unique(array_column($d['cases'], 'rep_no')));
            $in = implode(',', array_fill(0, count($reps), '?'));
            $dupq = $this->conn->prepare("SELECT rep_no FROM insure_claim_result WHERE rep_no IN ({$in}) LIMIT 1");
            $dupq->execute($reps);
            if ($hit = $dupq->fetch()) {
                return ['success' => false, 'message' => 'REP เลข ' . $hit['rep_no'] . ' ถูกบันทึกไปแล้ว'];
            }

            // เคสที่มีรายการ DENY / จ่าย 0 → partial
            $hasItems = [];
            foreach ($d['items'] as $i) {
                if ($i['kind'] === 'DENY' || $i['kind'] === 'ZERO') {
                    $hasItems[$i['tran_id']] = true;
                }
            }

            $this->conn->beginTransaction();
            $insR = $this->conn->prepare(
                'INSERT INTO insure_claim_result
                   (rep_file_id, rep_no, tran_id, seq_no, hn, an, pid_enc, pid_hash, case_type, service_dt, discharge_dt, error_code, error_class,
                    status, fund_main, fund_sub, scheme_main, scheme_sub, claim_amount, paid_amount, late_pct, drg, rw, adjrw,
                    fund_breakdown, remark, audit_result, invoice_no, osr_deadline)
                 VALUES (:f, :rep, :tran, :seq, :hn, :an, :pe, :ph, :ct, :sdt, :ddt, :ec, :ecl, :st, :fm, :fs, :sm, :ss, :cl, :pd, :late, :drg, :rw, :adj,
                         :fb, :rm, :au, :inv, :osr)'
            );
            $resultId = [];
            $pairs = [];
            foreach ($d['cases'] as $c) {
                $status = 'passed';
                if ($c['error_class'] === 'c' || $c['error_class'] === 'other') {
                    $status = 'error';
                } elseif ($c['error_class'] === 'deny') {
                    $status = 'denied'; // มีรายการถูก DENY = ต้องแก้ (ยอดที่ได้ยังเก็บใน paid_amount)
                } elseif (isset($hasItems[$c['tran_id']])) {
                    $status = 'partial';
                }
                $osr = null;
                if ($c['error_code'] === 'D001' && $d['meta']['send_date']) {
                    $osr = date('Y-m-d', strtotime($d['meta']['send_date'] . ' +10 days'));
                }
                $pid = preg_match('/^\d{13}$/', $c['pid']) ? $c['pid'] : '';
                $insR->execute([
                    'f' => $id, 'rep' => $c['rep_no'], 'tran' => $c['tran_id'], 'seq' => mb_substr($c['seq_no'], 0, 30),
                    'hn' => mb_substr($c['hn'], 0, 20), 'an' => mb_substr($c['an'], 0, 20),
                    'pe' => $pid !== '' ? Crypto::encryptCid($pid) : '', 'ph' => $pid !== '' ? Crypto::hashCid($pid) : '',
                    'ct' => mb_substr($c['case_type'], 0, 4), 'sdt' => $c['service_dt'], 'ddt' => $c['discharge_dt'],
                    'ec' => mb_substr($c['error_code'], 0, 20), 'ecl' => $c['error_class'], 'st' => $status,
                    'fm' => mb_substr($c['fund_main'], 0, 100), 'fs' => mb_substr($c['fund_sub'], 0, 100),
                    'sm' => mb_substr($c['scheme_main'], 0, 10), 'ss' => mb_substr($c['scheme_sub'], 0, 30),
                    'cl' => $c['claim_amount'], 'pd' => $c['paid_amount'], 'late' => $c['late_pct'], 'drg' => mb_substr($c['drg'], 0, 10),
                    'rw' => $c['rw'], 'adj' => $c['adjrw'], 'fb' => $c['fund_breakdown'] ? json_encode($c['fund_breakdown']) : null,
                    'rm' => $c['remark'] !== '' ? $c['remark'] : null, 'au' => $c['audit_result'] !== '' ? $c['audit_result'] : null,
                    'inv' => mb_substr($c['invoice_no'], 0, 50), 'osr' => $osr,
                ]);
                $resultId[$c['rep_no'] . '|' . $c['tran_id']] = (int) $this->conn->lastInsertId();
                $resultId['t|' . $c['tran_id']] = $resultId[$c['rep_no'] . '|' . $c['tran_id']];
                foreach (preg_split('/\s*,\s*/', $c['fund_main'], -1, PREG_SPLIT_NO_EMPTY) as $fm) {
                    $key = mb_substr($fm, 0, 20) . '|' . mb_substr($c['fund_sub'], 0, 60);
                    $pairs[$key] = ($pairs[$key] ?? 0) + 1;
                }
            }

            $insI = $this->conn->prepare(
                'INSERT INTO insure_claim_result_item (result_id, kind, fund, claim_code, tmt, category, qty_claim, qty_paid, amount_claim, amount_paid, deny_code, reason)
                 VALUES (:r, :k, :fu, :cc, :tmt, :cat, :qc, :qp, :ac, :ap, :dc, :rs)'
            );
            $skipped = 0;
            foreach ($d['items'] as $i) {
                $rid = $resultId['t|' . $i['tran_id']] ?? null;
                if ($rid === null) {
                    $skipped++;
                    continue;
                }
                $insI->execute([
                    'r' => $rid, 'k' => $i['kind'], 'fu' => mb_substr($i['fund'], 0, 100), 'cc' => mb_substr($i['claim_code'], 0, 30),
                    'tmt' => mb_substr($i['tmt'], 0, 20), 'cat' => mb_substr($i['category'], 0, 20), 'qc' => $i['qty_claim'], 'qp' => $i['qty_paid'],
                    'ac' => $i['amount_claim'], 'ap' => $i['amount_paid'], 'dc' => mb_substr($i['deny_code'], 0, 20),
                    'rs' => $i['reason'] !== '' ? $i['reason'] : null,
                ]);
            }

            // คู่กองทุนหลัก/ย่อยที่เจอ → master (แอดมินเติมชื่อทีหลัง)
            $up = $this->conn->prepare(
                'INSERT INTO insure_mas_fund_code (fund_main, fund_sub, seen_count, first_seen_at, last_seen_at)
                 VALUES (:m, :s, :n, NOW(), NOW())
                 ON DUPLICATE KEY UPDATE seen_count = seen_count + VALUES(seen_count), last_seen_at = NOW()'
            );
            foreach ($pairs as $key => $n) {
                [$m, $s] = explode('|', $key, 2);
                $up->execute(['m' => $m, 's' => $s, 'n' => $n]);
            }

            // ย้ายไฟล์ต้นฉบับไปที่ถาวร storage/rep/YYYY/MM/
            $when = $d['meta']['send_date'] ?: date('Y-m-d');
            $dest = self::storageDir(substr($when, 0, 4) . '/' . substr($when, 5, 2));
            $final = $f['stored_path'];
            if (self::ensureDir($dest)) {
                $target = $dest . '/' . $id . '_' . substr($f['sha256'], 0, 8) . '.xls';
                if (@rename($f['stored_path'], $target)) {
                    $final = $target;
                }
            }
            $this->conn->prepare("UPDATE insure_rep_file SET status = 'committed', committed_at = NOW(), stored_path = :p WHERE id = :id")
                ->execute(['p' => $final, 'id' => $id]);
            $this->conn->commit();

            // จับคู่ผลกับเคสที่ดึงจาก HOSxP (ถ้ายังไม่มีตารางเคส/ไม่มีเคสก็ข้าม ไม่ทำให้การบันทึกล้ม)
            $matched = null;
            try {
                require_once __DIR__ . '/match_rep.php';
                $matched = (new matchRepData($this->conn))->run($id);
            } catch (Throwable $e) {
                error_log('VC-Insure rep commit: match skipped: ' . $e->getMessage());
            }
            $this->audit->audit($actor, 'rep_commit', $f['filename'], ['id' => $id, 'cases' => count($d['cases']), 'ack_mismatch' => $ack], $ip);
            return ['success' => true, 'message' => 'บันทึกผล REP เรียบร้อย ' . count($d['cases']) . ' เคส',
                    'data' => ['id' => $id, 'cases' => count($d['cases']), 'items' => count($d['items']) - $skipped, 'items_skipped' => $skipped,
                    'matched' => $matched ? $matched['matched_results'] : null, 'unmatched' => $matched ? $matched['unmatched_results'] : null]];
        } catch (PDOException $e) {
            if ($this->conn->inTransaction()) {
                $this->conn->rollBack();
            }
            error_log('VC-Insure rep commit failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'บันทึกไม่สำเร็จ (ไม่มีข้อมูลถูกบันทึก) กรุณาลองใหม่'];
        } catch (Throwable $e) {
            if ($this->conn->inTransaction()) {
                $this->conn->rollBack();
            }
            error_log('VC-Insure rep commit error: ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
            return ['success' => false, 'message' => 'บันทึกไม่สำเร็จ (ไม่มีข้อมูลถูกบันทึก) กรุณาแจ้งผู้ดูแล'];
        }
    }

    // ── 3) ยกเลิกตัวอย่าง ───────────────────────────────────────

    private function dropPreview(int $id): void
    {
        $q = $this->conn->prepare("SELECT stored_path FROM insure_rep_file WHERE id = :id AND status = 'preview'");
        $q->execute(['id' => $id]);
        $path = $q->fetchColumn();
        if ($path !== false && $path !== '' && is_file($path)) {
            @unlink($path);
        }
        $this->conn->prepare("DELETE FROM insure_rep_file WHERE id = :id AND status = 'preview'")->execute(['id' => $id]);
    }

    public function postDiscard($input, string $actor, string $ip): array
    {
        $id = isset($input['id']) ? (int) $input['id'] : 0;
        if ($id <= 0) {
            return ['success' => false, 'message' => 'ไม่พบไฟล์'];
        }
        try {
            $this->dropPreview($id);
            $this->audit->audit($actor, 'rep_discard', (string) $id, null, $ip);
            return ['success' => true, 'message' => 'ยกเลิกแล้ว'];
        } catch (PDOException $e) {
            error_log('VC-Insure rep discard failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'ยกเลิกไม่สำเร็จ กรุณาลองใหม่'];
        }
    }
}
