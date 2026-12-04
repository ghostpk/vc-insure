<?php

require_once __DIR__ . '/../Crypto.php';
require_once __DIR__ . '/match_rep.php';
require_once __DIR__ . '/adp_config.php';

/**
 * ดึงเคส OPD ของสิทธิที่ตั้งให้ "ติดตามเบิก" จาก HOSxP เข้า insure_claim_case (อ่านอย่างเดียวฝั่ง HOSxP)
 *
 *  - key = vn · เคสใหม่ = INSERT · เคสเดิมที่ his_hash เปลี่ยน (ค่าใช้จ่าย/Dx/สิทธิถูกแก้ใน HOSxP) = UPDATE + เขียนค่าใช้จ่ายรายหมวดใหม่
 *  - เคสที่เคยดึงแล้วแต่ไม่พบใน HOSxP รอบนี้ (ถูกลบ/เปลี่ยนสิทธิ) = นับเป็น missing ไม่ลบทิ้ง
 *  - ดึงเสร็จแล้วจับคู่กับผล REP ที่มีอยู่ทันที (models/match_rep.php)
 *  - เลขบัตรเข้ารหัสก่อนบันทึก (Crypto) — ไม่เก็บชื่อ-สกุล
 */
class syncHisData
{
    public const MAX_DAYS_WEB = 14;
    public const MAX_DAYS_CLI = 62;

    private PDO $conn;
    private HisRepository $his;
    private postInsureData $audit;

    public function __construct(PDO $conn, HisRepository $his, postInsureData $audit)
    {
        $this->conn  = $conn;
        $this->his   = $his;
        $this->audit = $audit;
    }

    /** @return array{0:?string,1:?string,2:?string} [from, to, ข้อความผิดพลาด] */
    public static function checkRange($from, $to, int $maxDays): array
    {
        $from = is_string($from) ? trim($from) : '';
        $to   = is_string($to) ? trim($to) : '';
        $d1 = DateTime::createFromFormat('!Y-m-d', $from);
        $d2 = DateTime::createFromFormat('!Y-m-d', $to);
        if (!$d1 || $d1->format('Y-m-d') !== $from || !$d2 || $d2->format('Y-m-d') !== $to) {
            return [null, null, 'รูปแบบวันที่ไม่ถูกต้อง (ต้องเป็น ปี-เดือน-วัน)'];
        }
        $today = new DateTime('today');
        if ($d2 > $today) {
            $d2 = $today;
            $to = $today->format('Y-m-d');
        }
        if ($d1 > $d2) {
            return [null, null, 'วันที่เริ่มต้องไม่เกินวันที่สิ้นสุด'];
        }
        if ($d1 < new DateTime('2020-01-01')) {
            return [null, null, 'วันที่เริ่มเก่าเกินไป'];
        }
        if ($d1->diff($d2)->days + 1 > $maxDays) {
            return [null, null, "ดึงได้ครั้งละไม่เกิน {$maxDays} วัน"];
        }
        return [$from, $to, null];
    }

    /**
     * ค่า hash ของเคส: เปลี่ยนเมื่อยอด/หมวดค่าใช้จ่าย/Dx/สิทธิ/รหัสปิดสิทธิ รวมถึงข้อมูลที่กฎตรวจก่อนส่งใช้ (เลขบัตร เพศ อายุ HN หน่วยบริการหลัก/รอง แผนก)
     * เปลี่ยนเมื่อแก้ใน HOSxP → รอบดึงถัดไป (ที่ช่วงวันที่ครอบเคสนั้น) จะอัปเดตเคส ·
     * $pidHash = แฮชแบบมีกุญแจของเลขบัตร ('' = ไม่มีเลขบัตร/ไม่ได้ตั้งกุญแจ) ไม่ใส่เลขบัตรจริงลงใน hash
     */
    private static function hashOf(array $v, array $charges, array $split, string $flags, string $pidHash = ''): string
    {
        ksort($charges);
        $c = [];
        foreach ($charges as $inc => $x) {
            $c[] = $inc . ':' . number_format($x['amount'], 2, '.', '') . ':' . $x['items'];
        }
        return md5(implode('|', [number_format($v['income'], 2, '.', ''), $v['pttype'], $v['pdx'], (string) ($v['dx_other'] ?? ''), $v['auth_code'], $v['claim_code'], $v['ucae_code'], implode(',', $c), number_format($split['fund'], 2, '.', ''), number_format($split['self_claimable'], 2, '.', ''), number_format($split['self_other'], 2, '.', ''), $flags,
            $pidHash, $v['hn'], $v['sex'], $v['age_y'] === null ? '' : (string) $v['age_y'], $v['hospmain'], $v['hospsub'], $v['dept'], $v['spclty']]));
    }

    /**
     * ดึงของ "วันนี้" ตอนเปิดหน้ารายการเคส (เจ้าหน้าที่ทุกคนเรียกได้ — ดึงได้เฉพาะวันนี้) · ถ้าเพิ่งดึงสำเร็จภายใน $freshSeconds วินาที
     * จะไม่ยิง HOSxP ซ้ำ (หลายคนเปิดหน้าพร้อมกัน) ยกเว้น $force (ปุ่ม "ดึงใหม่")
     */
    public function runToday(string $actor, string $ip, bool $force = false, int $freshSeconds = 120): array
    {
        $today = date('Y-m-d');
        if (!$force) {
            try {
                $q = $this->conn->prepare(
                    "SELECT MAX(finished_at) FROM insure_sync_log
                     WHERE status = 'ok' AND date_from = :d AND date_to = :d2 AND finished_at >= (NOW() - INTERVAL " . (int) $freshSeconds . ' SECOND)'
                );
                $q->execute(['d' => $today, 'd2' => $today]);
                $last = $q->fetchColumn();
                if ($last) {
                    return ['success' => true, 'message' => 'ข้อมูลวันนี้เพิ่งดึงจาก HOSxP ไปแล้ว', 'data' => ['skipped' => true, 'reason' => 'recent', 'from' => $today, 'to' => $today, 'last_sync' => $last]];
                }
            } catch (PDOException $e) {
                error_log('VC-Insure runToday check failed: ' . $e->getMessage());
            }
        }
        return $this->run($today, $today, $actor, $ip, 1);
    }

    /**
     * ดึงเคสเฉพาะ "วันที่ที่มีผล REP ค้างจับคู่" ทีละไม่เกิน $maxDates วัน (หน้าจอเรียกซ้ำจนกว่า dates_left = 0)
     * ดึงทีละวัน (ไม่ใช่ทั้งช่วง) เพราะ REP มักครอบหลายสัปดาห์แต่มีผลไม่กี่วัน
     *
     * @return array{success:bool, message?:string, data?:array<string,mixed>}
     */
    public function runForRep(string $actor, string $ip, int $maxDates = 4): array
    {
        try {
            $days = $this->conn->query(
                "SELECT DISTINCT DATE(service_dt) FROM insure_claim_result WHERE case_id IS NULL AND service_dt IS NOT NULL
                 AND DATE(service_dt) <= CURDATE() AND DATE(service_dt) >= '2020-01-01' ORDER BY 1"
            )->fetchAll(PDO::FETCH_COLUMN);
        } catch (PDOException $e) {
            error_log('VC-Insure runForRep failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'อ่านผล REP ที่ค้างจับคู่ไม่สำเร็จ (ตรวจว่ารัน migration ครบ)'];
        }
        $todo = array_slice($days, 0, max(1, $maxDates));
        $sum = ['seen' => 0, 'new' => 0, 'changed' => 0, 'missing' => 0, 'matched' => 0];
        $done = 0;
        foreach ($todo as $d) {
            $r = $this->run($d, $d, $actor, $ip, 1);
            if (!$r['success']) {
                return $r + ['data' => ['dates_done' => $done, 'dates_left' => count($days) - $done]];
            }
            if (!empty($r['data']['skipped'])) {
                return ['success' => true, 'message' => $r['message'], 'data' => ['skipped' => true, 'reason' => 'busy', 'dates_done' => $done, 'dates_left' => count($days) - $done] + $sum];
            }
            foreach (array_keys($sum) as $k) {
                $sum[$k] += (int) ($r['data'][$k] ?? 0);
            }
            $done++;
        }
        return ['success' => true, 'message' => "ดึงเคสของวันที่ใน REP แล้ว {$done} วัน", 'data' => ['dates_done' => $done, 'dates_left' => count($days) - $done] + $sum];
    }

    /**
     * ดึงช่วงวันที่ [from, to] — กันสองคนกดพร้อมกัน: ถ้ามีรอบอื่นกำลังดึงอยู่จะไม่ดึงซ้อน (skipped = true)
     */
    public function run($from, $to, string $actor, string $ip, int $maxDays = self::MAX_DAYS_WEB): array
    {
        $locked = false;
        try {
            $locked = (int) $this->conn->query("SELECT GET_LOCK('insure_sync_his', 0)")->fetchColumn() === 1;
        } catch (PDOException $e) {
            $locked = true; // ฐานไม่รองรับล็อก → ทำงานต่อโดยไม่ล็อก
        }
        if (!$locked) {
            return ['success' => true, 'message' => 'มีการดึงข้อมูลจาก HOSxP อยู่ในขณะนี้ — รอสักครู่แล้วโหลดรายการใหม่', 'data' => ['skipped' => true, 'reason' => 'busy']];
        }
        try {
            return $this->doRun($from, $to, $actor, $ip, $maxDays);
        } finally {
            try {
                $this->conn->query("SELECT RELEASE_LOCK('insure_sync_his')")->fetchColumn();
            } catch (PDOException $e) {
                // ล็อกหมดเองเมื่อจบการเชื่อมต่อ
            }
        }
    }

    private function doRun($from, $to, string $actor, string $ip, int $maxDays): array
    {
        [$from, $to, $err] = self::checkRange($from, $to, $maxDays);
        if ($err !== null) {
            return ['success' => false, 'message' => $err];
        }

        try {
            $map = [];
            foreach ($this->conn->query(
                "SELECT pttype, scheme_main, scheme_sub FROM insure_cfg_pttype_map
                 WHERE track = 1 AND COALESCE(inactive_override, IF(his_isuse = 0, 1, 0)) = 0"
            )->fetchAll() as $r) {
                $map[trim((string) $r['pttype'])] = $r;
            }
        } catch (PDOException $e) {
            error_log('VC-Insure sync: read pttype map failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'อ่านการตั้งค่าสิทธิไม่สำเร็จ (ตรวจว่ารัน migration ครบ)'];
        }
        if (!$map) {
            return ['success' => false, 'message' => 'ยังไม่มีสิทธิที่ตั้งให้ "ติดตามเบิก" — ไปตั้งที่ ตั้งค่า › สิทธิการรักษา ก่อน'];
        }

        $logId = null;
        try {
            $this->conn->prepare("INSERT INTO insure_sync_log (kind, date_from, date_to, actor) VALUES ('opd', :a, :b, :u)")
                ->execute(['a' => $from, 'b' => $to, 'u' => mb_substr($actor, 0, 50)]);
            $logId = (int) $this->conn->lastInsertId();
        } catch (PDOException $e) {
            error_log('VC-Insure sync: log failed: ' . $e->getMessage());
        }

        try {
            $visits  = $this->his->getOpdVisits($from, $to, array_keys($map));
            $charges = $this->his->getOpdCharges($from, $to);
            $splits  = $this->his->getOpdPaySplit($from, $to);
            $icodeFlag = adpConfigData::activeMap($this->conn); // icode → flag ตามหน้าตั้งค่า ตั้งค่า › รายการพิเศษ (ADP)
            $special = $this->his->getOpdSpecialItems($from, $to, array_keys($icodeFlag));
            $incomeNames = $this->his->getIncomeNames();
        } catch (PDOException $e) {
            error_log('VC-Insure sync: HIS unavailable: ' . $e->getMessage());
            $this->finishLog($logId, 'failed', 0, 0, 0, 0, 0, 'เชื่อมต่อ HOSxP ไม่ได้');
            return ['success' => false, 'message' => 'เชื่อมต่อ HOSxP ไม่ได้ในขณะนี้ (ตรวจการตั้งค่า HOSXP_DB_* และสิทธิ SELECT)'];
        }

        $canEncrypt = Config::get('CID_ENC_KEY', '') !== '' && Config::get('CID_HASH_KEY', '') !== '';
        try {
            $exist = [];
            $q = $this->conn->prepare(
                'SELECT id, vn, his_hash, status, hn, sex, age_y, pttype, hospmain, hospsub, pdx, dx_other, auth_code, claim_code, ucae_code, project_code,
                        income_total, pay_fund, pay_self_claimable, pay_self_other, adp_flags, pid_hash
                 FROM insure_claim_case WHERE service_dt BETWEEN :a AND :b'
            );
            $q->execute(['a' => $from . ' 00:00:00', 'b' => $to . ' 23:59:59']);
            foreach ($q->fetchAll() as $r) {
                $exist[$r['vn']] = $r;
            }

            $ins = $this->conn->prepare(
                'INSERT INTO insure_claim_case
                   (case_type, vn, hn, pid_enc, pid_hash, sex, age_y, service_dt, pttype, scheme_main, scheme_sub, hospmain, hospsub, dept, spclty,
                    pdx, dx_other, income_total, uc_money, paid_money, pay_fund, pay_self_claimable, pay_self_other, auth_code, claim_code, ucae_code, project_code, adp_flags, his_hash)
                 VALUES (\'OP\', :vn, :hn, :pe, :ph, :sex, :age, :sdt, :pt, :sm, :ss, :hm, :hs, :dept, :sp, :pdx, :dxo, :inc, :uc, :pd, :pf, :psc, :pso, :auth, :claim, :ucae, :proj, :flags, :hash)'
            );
            $upd = $this->conn->prepare(
                'UPDATE insure_claim_case SET hn = :hn, sex = :sex, age_y = :age, pttype = :pt, scheme_main = :sm, scheme_sub = :ss, hospmain = :hm, hospsub = :hs,
                    dept = :dept, spclty = :sp, pdx = :pdx, dx_other = :dxo, income_total = :inc, uc_money = :uc, paid_money = :pd, pay_fund = :pf, pay_self_claimable = :psc, pay_self_other = :pso, auth_code = :auth, claim_code = :claim,
                    ucae_code = :ucae, project_code = :proj, adp_flags = :flags, his_hash = :hash, last_sync_at = NOW() WHERE id = :id'
            );
            $updPid = $this->conn->prepare('UPDATE insure_claim_case SET pid_enc = :pe, pid_hash = :ph WHERE id = :id');
            $delC = $this->conn->prepare('DELETE FROM insure_claim_case_charge WHERE case_id = :id');
            $insC = $this->conn->prepare('INSERT INTO insure_claim_case_charge (case_id, income, amount, items) VALUES (:c, :i, :a, :n)');
            $touch = $this->conn->prepare('UPDATE insure_claim_case SET last_sync_at = NOW() WHERE id = :id');

            $new = 0;
            $changed = 0;
            $changedAfterSubmit = 0;
            $seen = [];
            $this->conn->beginTransaction();
            foreach ($visits as $v) {
                $vn = $v['vn'];
                if ($vn === '' || isset($seen[$vn])) {
                    continue;
                }
                $seen[$vn] = true;
                $ch = $charges[$vn] ?? [];
                $sp = $splits[$vn] ?? ['fund' => 0.0, 'self_claimable' => 0.0, 'self_other' => 0.0];
                $fl = [];
                foreach ($special[$vn] ?? [] as $ic) {
                    if (isset($icodeFlag[$ic])) {
                        $fl[$icodeFlag[$ic]] = true;
                    }
                }
                ksort($fl);
                $flags = implode(',', array_keys($fl));
                $pid = preg_match('/^\d{13}$/', $v['cid']) ? $v['cid'] : '';
                $pidHash = $pid !== '' && $canEncrypt ? Crypto::hashCid($pid) : '';
                $hash = self::hashOf($v, $ch, $sp, $flags, $pidHash);
                $m = $map[$v['pttype']] ?? ['scheme_main' => '', 'scheme_sub' => ''];
                $time = preg_match('/^\d{2}:\d{2}:\d{2}$/', $v['vsttime']) ? $v['vsttime'] : '00:00:00';
                $p = [
                    'hn' => mb_substr($v['hn'], 0, 20), 'sex' => mb_substr($v['sex'], 0, 1), 'age' => $v['age_y'], 'pt' => mb_substr($v['pttype'], 0, 4),
                    'sm' => (string) $m['scheme_main'], 'ss' => (string) $m['scheme_sub'], 'hm' => mb_substr($v['hospmain'], 0, 10), 'hs' => mb_substr($v['hospsub'], 0, 10),
                    'dept' => mb_substr($v['dept'], 0, 10), 'sp' => mb_substr($v['spclty'], 0, 4), 'pdx' => mb_substr($v['pdx'], 0, 10), 'dxo' => mb_substr((string) ($v['dx_other'] ?? ''), 0, 100),
                    'inc' => $v['income'], 'uc' => $v['uc_money'], 'pd' => $v['paid_money'], 'pf' => $sp['fund'], 'psc' => $sp['self_claimable'], 'pso' => $sp['self_other'], 'auth' => mb_substr($v['auth_code'], 0, 20),
                    'claim' => mb_substr($v['claim_code'], 0, 30), 'ucae' => mb_substr($v['ucae_code'], 0, 4), 'proj' => mb_substr($v['project_code'], 0, 15), 'flags' => $flags, 'hash' => $hash,
                ];
                if (!isset($exist[$vn])) {
                    $ins->execute($p + [
                        'vn' => mb_substr($vn, 0, 20), 'sdt' => $v['vstdate'] . ' ' . $time,
                        'pe' => $pid !== '' && $canEncrypt ? Crypto::encryptCid($pid) : '', 'ph' => $pidHash,
                    ]);
                    $id = (int) $this->conn->lastInsertId();
                    foreach ($ch as $inc => $x) {
                        $insC->execute(['c' => $id, 'i' => mb_substr((string) $inc, 0, 4), 'a' => $x['amount'], 'n' => $x['items']]);
                    }
                    $new++;
                } elseif ($exist[$vn]['his_hash'] !== $hash) {
                    $id = (int) $exist[$vn]['id'];
                    // เคสที่มีผล REP แล้ว (ส่งไปแล้ว) ถูกแก้ใน HOSxP → บันทึกเป็น "ข้อมูลเปลี่ยนหลังส่งเบิก" (ต้องทำก่อนเขียนค่าใหม่ทับ)
                    if ($exist[$vn]['status'] !== 'pending' && $this->logChangeAfterSubmit($exist[$vn], $p, $ch, $pidHash, $flags)) {
                        $changedAfterSubmit++;
                    }
                    $upd->execute($p + ['id' => $id]);
                    if ($pidHash !== '') {
                        // เลขบัตรถูกแก้ใน HOSxP (เช่น แก้ตามกฎ PA01) → เขียนทับของเดิม · ไม่มีเลขบัตร/ไม่ได้ตั้งกุญแจ = คงค่าเดิมไว้
                        $updPid->execute(['pe' => Crypto::encryptCid($pid), 'ph' => $pidHash, 'id' => $id]);
                    }
                    $delC->execute(['id' => $id]);
                    foreach ($ch as $inc => $x) {
                        $insC->execute(['c' => $id, 'i' => mb_substr((string) $inc, 0, 4), 'a' => $x['amount'], 'n' => $x['items']]);
                    }
                    $changed++;
                } else {
                    $touch->execute(['id' => (int) $exist[$vn]['id']]);
                }
            }
            $missing = count(array_diff_key($exist, $seen));
            $upI = $this->conn->prepare('INSERT INTO insure_mas_income (income, name) VALUES (:i, :n) ON DUPLICATE KEY UPDATE name = VALUES(name)');
            foreach ($incomeNames as $code => $name) {
                $upI->execute(['i' => mb_substr((string) $code, 0, 4), 'n' => mb_substr($name, 0, 200)]);
            }
            $this->conn->commit();
        } catch (PDOException $e) {
            if ($this->conn->inTransaction()) {
                $this->conn->rollBack();
            }
            error_log('VC-Insure sync failed: ' . $e->getMessage());
            $this->finishLog($logId, 'failed', count($visits), 0, 0, 0, 0, 'บันทึกลงฐานไม่สำเร็จ');
            return ['success' => false, 'message' => 'บันทึกเคสไม่สำเร็จ (ไม่มีข้อมูลถูกบันทึก) กรุณาลองใหม่'];
        }

        $matched = 0;
        try {
            $m = (new matchRepData($this->conn))->run();
            $matched = $m['matched_cases'];
        } catch (Throwable $e) {
            error_log('VC-Insure sync: match failed: ' . $e->getMessage());
        }

        $this->finishLog($logId, 'ok', count($seen), $new, $changed, $missing, $matched, '');
        $this->audit->audit($actor, 'sync_opd', "{$from}..{$to}", ['seen' => count($seen), 'new' => $new, 'changed' => $changed, 'changed_after_submit' => $changedAfterSubmit, 'missing' => $missing], $ip);
        $msg = "ดึงจาก HOSxP แล้ว {$from} ถึง {$to}: พบ " . count($seen) . " visit · ใหม่ {$new} · เปลี่ยน {$changed}"
            . ($changedAfterSubmit > 0 ? " · แก้หลังส่งเบิก {$changedAfterSubmit}" : '')
            . ($missing > 0 ? " · หายไปจาก HOSxP {$missing}" : '');
        return ['success' => true, 'message' => $msg, 'data' => [
            'from' => $from, 'to' => $to, 'seen' => count($seen), 'new' => $new, 'changed' => $changed, 'changed_after_submit' => $changedAfterSubmit, 'missing' => $missing, 'matched' => $matched,
            'cid_not_encrypted' => !$canEncrypt,
        ]];
    }

    /**
     * เคสที่ส่งแล้วถูกแก้ใน HOSxP: เทียบค่าเดิมในฐานกับค่าใหม่จาก HOSxP แล้วเขียนแถวใน insure_claim_case_change (ถ้ามีกลุ่มข้อมูลที่ต่างจริง)
     * ไม่เขียนถ้าแค่สูตร hash เปลี่ยนแต่ค่าจริงเท่าเดิม (เช่น รอบดึงแรกหลังอัปเดตระบบ) · ตารางยังไม่มี (ไม่ได้รัน migration 011) = ข้ามเงียบๆ ไม่ให้การดึงพัง
     *
     * @param array<string,mixed> $old  แถวเดิมใน insure_claim_case
     * @param array<string,mixed> $new  พารามิเตอร์ค่าใหม่ ($p ของ UPDATE)
     * @param array<string,array{amount:float,items:int}> $newCharges ค่าใช้จ่ายรายหมวดใหม่
     */
    private function logChangeAfterSubmit(array $old, array $new, array $newCharges, string $pidHash, string $flags): bool
    {
        $money = static function ($a, $b): bool {
            return abs((float) $a - (float) $b) >= 0.005;
        };
        $f = [];
        if ($money($old['income_total'], $new['inc'])) {
            $f[] = 'income';
        }
        if ($money($old['pay_fund'], $new['pf']) || $money($old['pay_self_claimable'], $new['psc']) || $money($old['pay_self_other'], $new['pso'])) {
            $f[] = 'pay';
        }
        if ((string) $old['pdx'] !== (string) $new['pdx'] || (string) $old['dx_other'] !== (string) $new['dxo']) {
            $f[] = 'pdx';
        }
        if ((string) $old['pttype'] !== (string) $new['pt']) {
            $f[] = 'scheme';
        }
        if ((string) $old['auth_code'] !== (string) $new['auth'] || (string) $old['claim_code'] !== (string) $new['claim']
            || (string) $old['ucae_code'] !== (string) $new['ucae'] || (string) $old['project_code'] !== (string) $new['proj']) {
            $f[] = 'authen';
        }
        if ((string) $old['hospmain'] !== (string) $new['hm'] || (string) $old['hospsub'] !== (string) $new['hs']) {
            $f[] = 'hosp';
        }
        if ($pidHash !== '' && (string) $old['pid_hash'] !== $pidHash) {
            $f[] = 'cid';
        }
        $oldAge = $old['age_y'] === null ? '' : (string) $old['age_y'];
        $newAge = $new['age'] === null ? '' : (string) $new['age'];
        if ((string) $old['hn'] !== (string) $new['hn'] || (string) $old['sex'] !== (string) $new['sex'] || $oldAge !== $newAge) {
            $f[] = 'patient';
        }
        try {
            $oc = $this->conn->prepare('SELECT income, amount, items FROM insure_claim_case_charge WHERE case_id = :id');
            $oc->execute(['id' => (int) $old['id']]);
            $oldMap = [];
            foreach ($oc->fetchAll() as $r) {
                $oldMap[(string) $r['income']] = number_format((float) $r['amount'], 2, '.', '') . ':' . (int) $r['items'];
            }
            $newMap = [];
            foreach ($newCharges as $inc => $x) {
                $newMap[(string) $inc] = number_format((float) $x['amount'], 2, '.', '') . ':' . (int) $x['items'];
            }
            ksort($oldMap);
            ksort($newMap);
            if ($oldMap !== $newMap || (string) $old['adp_flags'] !== $flags) {
                $f[] = 'items';
            }
            if (!$f) {
                return false;
            }
            $this->conn->prepare(
                'INSERT INTO insure_claim_case_change (case_id, fields, status_before, income_old, income_new, pay_fund_old, pay_fund_new)
                 VALUES (:id, :f, :st, :io, :inw, :po, :pn)'
            )->execute([
                'id' => (int) $old['id'], 'f' => implode(',', $f), 'st' => mb_substr((string) $old['status'], 0, 10),
                'io' => $old['income_total'], 'inw' => $new['inc'], 'po' => $old['pay_fund'], 'pn' => $new['pf'],
            ]);
            return true;
        } catch (PDOException $e) {
            error_log('VC-Insure sync: change log failed (ตรวจว่ารัน migration 011): ' . $e->getMessage());
            return false;
        }
    }

    private function finishLog(?int $id, string $status, int $seen, int $new, int $changed, int $missing, int $matched, string $msg): void
    {
        if ($id === null) {
            return;
        }
        try {
            $this->conn->prepare(
                'UPDATE insure_sync_log SET finished_at = NOW(), status = :s, visits_seen = :a, cases_new = :n, cases_changed = :c, cases_missing = :m, matched = :t, message = :g WHERE id = :id'
            )->execute(['s' => $status, 'a' => $seen, 'n' => $new, 'c' => $changed, 'm' => $missing, 't' => $matched, 'g' => $msg, 'id' => $id]);
        } catch (PDOException $e) {
            error_log('VC-Insure sync: finish log failed: ' . $e->getMessage());
        }
    }
}
