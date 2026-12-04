<?php

/**
 * อ่านเคสที่ดึงจาก HOSxP พร้อมผล REP ที่จับคู่ — อ่านอย่างเดียว คืน array เสมอ
 * ไม่คืนเลขบัตร/ชื่อผู้ป่วยออกไป (เลขบัตรเก็บเข้ารหัสในฐาน ไม่มีหน้าจอให้ถอด)
 */
require_once __DIR__ . '/../Crypto.php';
require_once __DIR__ . '/fund_rules.php';
require_once __DIR__ . '/audit_rules.php';
require_once __DIR__ . '/rep_version.php';

class getCaseData
{
    public const STATUSES = ['pending', 'passed', 'partial', 'denied', 'error'];

    private PDO $conn;
    private ?bool $changeLogOk = null;

    public function __construct(PDO $conn)
    {
        $this->conn = $conn;
    }

    /** มีตารางธง "แก้หลังส่ง" (migration 011) ไหม — ไม่มีก็ข้ามส่วนนี้ ไม่ให้หน้ารายการเคสพังก่อนรัน migration */
    private function hasChangeLog(): bool
    {
        if ($this->changeLogOk === null) {
            try {
                $this->conn->query('SELECT 1 FROM insure_claim_case_change LIMIT 1');
                $this->changeLogOk = true;
            } catch (PDOException $e) {
                $this->changeLogOk = false;
            }
        }
        return $this->changeLogOk;
    }

    /** เงื่อนไข "มีการแก้หลังส่งที่ยังไม่รับทราบ" สำหรับเคสอ้างด้วยอีเลียส $alias */
    private static function openChangeSql(string $alias = 'c'): string
    {
        return "EXISTS (SELECT 1 FROM insure_claim_case_change x WHERE x.case_id = {$alias}.id AND x.ack_at IS NULL)";
    }

    private static function validDate($d): ?string
    {
        $d = is_string($d) ? trim($d) : '';
        $o = DateTime::createFromFormat('!Y-m-d', $d);
        return $o && $o->format('Y-m-d') === $d ? $d : null;
    }

    /**
     * @param string  $status  all | pending | matched | passed | partial | denied | error · หรือคั่นด้วยจุลภาค
     * @param ?string $search  ค้นจาก vn / hn / Dx หรือเลขบัตร 13 หลัก (เทียบแฮช — ไม่ถอดรหัส)
     * @param ?string $scheme  สิทธิหลัก (เช่น UCS) หรือ '-' = ยังไม่ระบุ
     */
    public function getCases($from, $to, string $status, ?string $search, ?string $scheme, int $limit, int $offset): array
    {
        $from = self::validDate($from) ?? date('Y-m-d', strtotime('-6 days'));
        $to = self::validDate($to) ?? date('Y-m-d');
        if ($from > $to) {
            return ['success' => false, 'message' => 'วันที่เริ่มต้องไม่เกินวันที่สิ้นสุด'];
        }
        $limit = max(10, min(200, $limit));
        $offset = max(0, $offset);

        $where = 'c.service_dt BETWEEN ? AND ?';
        $params = [$from . ' 00:00:00', $to . ' 23:59:59'];

        $status = trim($status);
        if ($status === 'matched') {
            $where .= " AND c.status <> 'pending'";
        } elseif ($status === 'overdue') {
            $where .= " AND c.status = 'pending' AND c.service_dt < (NOW() - INTERVAL 15 DAY)";
        } elseif ($status === 'underclaimed') {
            $where .= ' AND c.result_id IS NOT NULL AND c.pay_fund > 0 AND (c.pay_fund - COALESCE((SELECT SUM(r2.claim_amount) FROM insure_claim_result r2 WHERE r2.case_id = c.id' . repVersion::currentOnly($this->conn, 'r2') . '), 0)) >= 1';
        } elseif ($status === 'changed') {
            // เคสที่ส่งไปแล้วแต่ถูกแก้ใน HOSxP ภายหลังและยังไม่มีคนรับทราบ
            $where .= $this->hasChangeLog() ? ' AND ' . self::openChangeSql() : ' AND 1 = 0';
        } elseif ($status !== '' && $status !== 'all') {
            $want = array_values(array_intersect(self::STATUSES, array_map('trim', explode(',', $status))));
            if (!$want) {
                return ['success' => false, 'message' => 'สถานะไม่ถูกต้อง'];
            }
            $where .= ' AND c.status IN (' . implode(',', array_fill(0, count($want), '?')) . ')';
            $params = array_merge($params, $want);
        }
        $scheme = $scheme === null ? '' : trim($scheme);
        if ($scheme !== '' && $scheme !== '-' && !preg_match('/^[A-Za-z0-9]{1,10}$/', $scheme)) {
            return ['success' => false, 'message' => 'สิทธิที่เลือกไม่ถูกต้อง'];
        }
        if ($scheme === '-') {
            $where .= " AND c.scheme_main = ''";
        } elseif ($scheme !== '') {
            $where .= ' AND c.scheme_main = ?';
            $params[] = strtoupper($scheme);
        }
        $search = $search === null ? '' : trim($search);
        if ($search !== '') {
            $like = '%' . str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $search) . '%';
            if (preg_match('/^\d{13}$/', $search) && Config::get('CID_HASH_KEY', '') !== '') {
                $where .= ' AND c.pid_hash = ?';
                $params[] = Crypto::hashCid($search);
            } else {
                $where .= ' AND (c.vn LIKE ? OR c.hn LIKE ? OR c.pdx LIKE ? OR c.dx_other LIKE ?)';
                array_push($params, $like, $like, $like, $like);
            }
        }

        try {
            $cnt = $this->conn->prepare("SELECT COUNT(*) FROM insure_claim_case c WHERE {$where}");
            $cnt->execute($params);
            $total = (int) $cnt->fetchColumn();

            $stmt = $this->conn->prepare(
                "SELECT c.id, c.vn, c.hn, c.service_dt, c.pttype, c.scheme_main, c.scheme_sub, c.dept, c.pdx, c.dx_other, c.sex, c.age_y, c.hospmain, c.ucae_code, c.adp_flags, sc.name AS scheme_name,
                        c.income_total, c.uc_money, c.paid_money, c.pay_fund, c.pay_self_claimable, c.pay_self_other, c.auth_code, c.status, c.match_method, c.last_sync_at,
                        r.id AS result_id, r.error_code, r.error_class, r.claim_amount AS rep_claim, r.paid_amount AS rep_paid, r.fund_main AS rep_fund,
                        r.rep_no, e.description AS error_desc, c.pid_enc, COALESCE(m.scheme_main, '') AS map_scheme,
                        " . ($this->hasChangeLog() ? self::openChangeSql() : '0') . " AS changes_open
                 FROM insure_claim_case c
                 LEFT JOIN insure_mas_scheme sc ON sc.scheme_main = c.scheme_main AND sc.scheme_sub = ''
                 LEFT JOIN insure_cfg_pttype_map m ON m.pttype = c.pttype
                 LEFT JOIN insure_claim_result r ON r.id = c.result_id
                 LEFT JOIN insure_mas_error_code e ON e.code = r.error_code AND r.error_class = 'c'
                 WHERE {$where}
                 ORDER BY c.service_dt DESC, c.id DESC LIMIT {$limit} OFFSET {$offset}"
            );
            $stmt->execute($params);
            $rows = $stmt->fetchAll();

            // ดึงผล REP ทั้งหมดของเคสในหน้านี้ครั้งเดียว (รองรับ 1 เคสหลายใบ REP / หลายกองทุน)
            $repsByCase = [];
            if (!empty($rows)) {
                $ids = array_map('intval', array_column($rows, 'id'));
                $in = implode(',', array_fill(0, count($ids), '?'));
                $rq = $this->conn->prepare(
                    "SELECT case_id, id, rep_no, tran_id, status, fund_main, fund_sub, claim_amount, paid_amount
                     FROM insure_claim_result WHERE case_id IN ({$in})" . repVersion::currentOnly($this->conn) . ' ORDER BY id DESC'
                );
                $rq->execute($ids);
                foreach ($rq->fetchAll() as $rr) {
                    $cid = (int) $rr['case_id'];
                    $repsByCase[$cid][] = $rr;
                }
            }

            $dups = [];
            if (!empty($rows)) {
                $days = array_map(static fn ($x) => substr((string) $x['service_dt'], 0, 10), $rows);
                $dups = $this->dupVisits(min($days), max($days), array_column($rows, 'hn'));
            }

            foreach ($rows as &$r) {
                $r['id'] = (int) $r['id'];
                $r['funds'] = fundRules::evaluate($r);
                $r['age_y'] = $r['age_y'] === null ? null : (int) $r['age_y'];
                $r['income_total'] = (float) $r['income_total'];
                foreach (['uc_money', 'paid_money', 'pay_fund', 'pay_self_claimable', 'pay_self_other'] as $k) {
                    $r[$k] = (float) $r[$k];
                }
                $r['changed_after_submit'] = (int) $r['changes_open'] > 0;
                unset($r['changes_open']);
                $r['result_id'] = $r['result_id'] === null ? null : (int) $r['result_id'];
                $r['rep_claim'] = $r['rep_claim'] === null ? null : (float) $r['rep_claim'];
                $r['rep_paid'] = $r['rep_paid'] === null ? null : (float) $r['rep_paid'];
                $r['reconcile'] = fundRules::reconcile($r['funds'], $repsByCase[$r['id']] ?? [], $r['pay_fund']);
                // ตรวจก่อนส่ง — ส่งแค่รหัสกฎที่ไม่ผ่าน (audit_codes = ห้ามส่ง, audit_warn = ควรตรวจ) รายละเอียดอยู่ในหน้ารายละเอียดเคส/หน้าตรวจก่อนส่ง
                $ar = $r;
                if ($ar['scheme_main'] === '') {
                    $ar['scheme_main'] = (string) $r['map_scheme'];
                }
                [$r['audit_codes'], $r['audit_warn']] = auditRules::splitCodes(
                    auditRules::evaluate($ar, auditRules::cidOf((string) $r['pid_enc']), ['dup_vns' => $dups[$r['id']] ?? []])
                );
                unset($r['pid_enc'], $r['map_scheme']);
            }
            unset($r);

            // สรุปตามช่วงวันที่ (ไม่ขึ้นกับตัวกรองสถานะ/ค้นหา)
            $s = $this->conn->prepare(
                "SELECT status, COUNT(*) c, SUM(income_total) inc, SUM(pay_fund) pf, SUM(pay_self_claimable) psc, SUM(pay_self_other) pso
                 FROM insure_claim_case WHERE service_dt BETWEEN ? AND ? GROUP BY status"
            );
            $s->execute([$from . ' 00:00:00', $to . ' 23:59:59']);
            $by = array_fill_keys(self::STATUSES, 0);
            $all = 0;
            $income = 0.0;
            $payFund = $paySelfClaimable = $paySelfOther = 0.0;
            foreach ($s->fetchAll() as $x) {
                $by[$x['status']] = (int) $x['c'];
                $all += (int) $x['c'];
                $income += (float) $x['inc'];
                $payFund += (float) $x['pf'];
                $paySelfClaimable += (float) $x['psc'];
                $paySelfOther += (float) $x['pso'];
            }
            $ex = $this->conn->prepare(
                "SELECT
                    SUM(CASE WHEN c.status = 'pending' AND c.service_dt < (NOW() - INTERVAL 15 DAY) THEN 1 ELSE 0 END) AS overdue_15d,
                    SUM(CASE WHEN c.result_id IS NOT NULL AND c.pay_fund > 0 AND (c.pay_fund - COALESCE((SELECT SUM(r2.claim_amount) FROM insure_claim_result r2 WHERE r2.case_id = c.id" . repVersion::currentOnly($this->conn, 'r2') . "), 0)) >= 1 THEN 1 ELSE 0 END) AS underclaimed
                 FROM insure_claim_case c WHERE c.service_dt BETWEEN ? AND ?"
            );
            $ex->execute([$from . ' 00:00:00', $to . ' 23:59:59']);
            $exRow = $ex->fetch() ?: ['overdue_15d' => 0, 'underclaimed' => 0];
            $changedOpen = 0;
            if ($this->hasChangeLog()) {
                $cx = $this->conn->prepare('SELECT COUNT(*) FROM insure_claim_case c WHERE c.service_dt BETWEEN ? AND ? AND ' . self::openChangeSql());
                $cx->execute([$from . ' 00:00:00', $to . ' 23:59:59']);
                $changedOpen = (int) $cx->fetchColumn();
            }
            $last = $this->conn->query("SELECT MAX(finished_at) FROM insure_sync_log WHERE status = 'ok'")->fetchColumn();

            return ['success' => true, 'data' => [
                'items' => $rows, 'total' => $total, 'from' => $from, 'to' => $to,
                'summary' => [
                    'all' => $all, 'by_status' => $by, 'income' => round($income, 2), 'last_sync' => $last ?: null,
                    'pay_fund' => round($payFund, 2), 'pay_self_claimable' => round($paySelfClaimable, 2), 'pay_self_other' => round($paySelfOther, 2),
                    'overdue_15d' => (int) ($exRow['overdue_15d'] ?? 0),
                    'underclaimed' => (int) ($exRow['underclaimed'] ?? 0),
                    'changed_open' => $changedOpen,
                ],
                'schemes' => $this->trackedSchemes($from, $to),
            ]];
        } catch (PDOException $e) {
            error_log('VC-Insure getCases failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านรายการเคส (ตรวจว่ารัน migration 006 แล้ว)'];
        }
    }

    /**
     * กลุ่มสิทธิ (สิทธิหลัก) ที่ตั้งให้ "ติดตามเบิก" และยังใช้อยู่ พร้อมจำนวนเคสในช่วงวันที่ — ใช้เป็นตัวเลือกกรอง
     *
     * @return array<int, array{scheme_main:string, name:string, cases:int}>
     */
    private function trackedSchemes(string $from, string $to): array
    {
        try {
            $rows = $this->conn->query(
                "SELECT m.scheme_main, MAX(COALESCE(s.name, '')) AS name
                 FROM insure_cfg_pttype_map m
                 LEFT JOIN insure_mas_scheme s ON s.scheme_main = m.scheme_main AND s.scheme_sub = ''
                 WHERE m.track = 1 AND m.scheme_main <> '' AND COALESCE(m.inactive_override, IF(m.his_isuse = 0, 1, 0)) = 0
                 GROUP BY m.scheme_main ORDER BY m.scheme_main"
            )->fetchAll();
            $cnt = $this->conn->prepare('SELECT scheme_main, COUNT(*) c FROM insure_claim_case WHERE service_dt BETWEEN ? AND ? GROUP BY scheme_main');
            $cnt->execute([$from . ' 00:00:00', $to . ' 23:59:59']);
            $by = [];
            foreach ($cnt->fetchAll() as $x) {
                $by[$x['scheme_main']] = (int) $x['c'];
            }
            $out = [];
            foreach ($rows as $r) {
                $out[] = ['scheme_main' => $r['scheme_main'], 'name' => $r['name'], 'cases' => $by[$r['scheme_main']] ?? 0];
            }
            return $out;
        } catch (PDOException $e) {
            error_log('VC-Insure trackedSchemes failed: ' . $e->getMessage());
            return [];
        }
    }

    /**
     * ผล REP ที่ยังไม่ได้จับคู่ + สาเหตุที่เป็นไปได้ — ให้หน้าจอบอกว่าต้องทำอะไรต่อ
     *  - dates: วันที่รับบริการของผลที่ยังไม่จับคู่ พร้อมจำนวนเคสที่ดึงมาแล้วของวันนั้น (0 = ยังไม่ได้ดึงวันนั้นจาก HOSxP)
     *  - pttypes: (ถ้าต่อ HOSxP ได้) ผลที่ยังไม่จับคู่อยู่ในสิทธิอะไร และสิทธินั้นตั้ง "ติดตามเบิก" ไว้หรือไม่
     *
     * @return array{success:bool, data?:array<string,mixed>, message?:string}
     */
    public function getMatchStatus(?HisRepository $his): array
    {
        try {
            $total = (int) $this->conn->query('SELECT COUNT(*) FROM insure_claim_result')->fetchColumn();
            $unmatched = (int) $this->conn->query('SELECT COUNT(*) FROM insure_claim_result WHERE case_id IS NULL')->fetchColumn();
            // ตารางย่อยจัดกลุ่มก่อน แล้วค่อยนับเคสของแต่ละวัน — ไม่อ้างคอลัมน์นอกกลุ่มใน subquery (ผ่านทั้งโหมด ONLY_FULL_GROUP_BY ของ MySQL 8)
            $dates = $this->conn->query(
                "SELECT g.d, g.unmatched,
                        (SELECT COUNT(*) FROM insure_claim_case c WHERE c.service_dt >= g.d AND c.service_dt < g.d + INTERVAL 1 DAY) AS cases_pulled
                 FROM (SELECT DATE(service_dt) AS d, COUNT(*) AS unmatched
                       FROM insure_claim_result WHERE case_id IS NULL AND service_dt IS NOT NULL
                       GROUP BY DATE(service_dt) ORDER BY d LIMIT 60) g
                 ORDER BY g.d"
            )->fetchAll();
            $noDate = (int) $this->conn->query('SELECT COUNT(*) FROM insure_claim_result WHERE case_id IS NULL AND service_dt IS NULL')->fetchColumn();
            foreach ($dates as &$x) {
                $x['unmatched'] = (int) $x['unmatched'];
                $x['cases_pulled'] = (int) $x['cases_pulled'];
            }
            unset($x);

            // ตรวจกติกา "เลขบัตร + วัน + เวลา": ในคู่ที่ชนกันแล้ว (ด้วย vn) เลขบัตรของ REP ต้องตรงกับของ HOSxP
            // ถ้าส่วนใหญ่ไม่ตรง = คีย์ CID_HASH_KEY ไม่ตรงกันระหว่างเครื่องที่บันทึก REP กับเครื่องที่ดึงเคส (หรือไม่ได้ตั้งคีย์)
            $pc = $this->conn->query(
                "SELECT COUNT(*) AS pairs, COALESCE(SUM(r.pid_hash = c.pid_hash), 0) AS equal_n, COALESCE(SUM(r.pid_hash <> c.pid_hash), 0) AS differ_n
                 FROM insure_claim_result r JOIN insure_claim_case c ON c.id = r.case_id
                 WHERE r.case_id IS NOT NULL AND r.pid_hash <> '' AND c.pid_hash <> ''"
            )->fetch();
            $np = $this->conn->query(
                "SELECT (SELECT COUNT(*) FROM insure_claim_result WHERE pid_hash = '') AS res_empty,
                        (SELECT COUNT(*) FROM insure_claim_case WHERE pid_hash = '') AS case_empty,
                        (SELECT COUNT(*) FROM insure_claim_case) AS case_all"
            )->fetch();
            $pid = [
                'pairs' => (int) $pc['pairs'], 'equal' => (int) $pc['equal_n'], 'differ' => (int) $pc['differ_n'],
                'results_no_pid' => (int) $np['res_empty'], 'cases_no_pid' => (int) $np['case_empty'], 'cases_all' => (int) $np['case_all'],
            ];
            // เตือนเมื่อ: เลขบัตรไม่ตรงเป็นส่วนใหญ่ หรือเคสที่ดึงมาไม่มีแฮชเลขบัตรเลย (ไม่ได้ตั้งคีย์ตอนดึง)
            $pid['warn'] = ($pid['differ'] > 0 && $pid['differ'] > $pid['equal'])
                || ($pid['cases_all'] > 0 && $pid['cases_no_pid'] === $pid['cases_all']);

            $out = ['pid' => $pid, 'results' => $total, 'unmatched' => $unmatched, 'no_date' => $noDate, 'dates' => $dates,
                    'pulled_dates' => count(array_filter($dates, static function ($d) { return $d['cases_pulled'] > 0; })),
                    'pttypes' => [], 'not_in_hosxp' => 0, 'ipd' => 0, 'hn_mismatch' => 0, 'his_ok' => null];

            if ($unmatched > 0 && $his !== null) {
                $vns = $this->conn->query("SELECT seq_no, hn FROM insure_claim_result WHERE case_id IS NULL AND seq_no <> '' LIMIT 1500")->fetchAll();
                try {
                    $visits = $his->getVisitsByVn(array_column($vns, 'seq_no'));
                    $out['his_ok'] = true;
                    $names = [];
                    foreach ($this->conn->query('SELECT pttype, his_name, track, COALESCE(inactive_override, IF(his_isuse = 0, 1, 0)) AS inactive FROM insure_cfg_pttype_map')->fetchAll() as $m) {
                        $names[trim((string) $m['pttype'])] = $m;
                    }
                    $by = [];
                    foreach ($vns as $r) {
                        $v = $visits[trim((string) $r['seq_no'])] ?? null;
                        if ($v === null) {
                            $out['not_in_hosxp']++;
                        } elseif ($v['an'] !== '') {
                            $out['ipd']++;
                        } elseif ($v['hn'] !== trim((string) $r['hn'])) {
                            $out['hn_mismatch']++;
                        } else {
                            $pt = $v['pttype'];
                            $by[$pt] = ($by[$pt] ?? 0) + 1;
                        }
                    }
                    arsort($by);
                    foreach ($by as $pt => $n) {
                        $m = $names[$pt] ?? null;
                        $out['pttypes'][] = [
                            'pttype' => $pt, 'name' => $m ? (string) $m['his_name'] : '', 'count' => $n,
                            'tracked' => $m ? ((int) $m['track'] === 1 && (int) $m['inactive'] === 0) : false,
                            'known' => $m !== null,
                        ];
                    }
                } catch (PDOException $e) {
                    error_log('VC-Insure match status HIS failed: ' . $e->getMessage());
                    $out['his_ok'] = false;
                }
            }
            return ['success' => true, 'data' => $out];
        } catch (PDOException $e) {
            error_log('VC-Insure getMatchStatus failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'อ่านสถานะการจับคู่ไม่สำเร็จ (ตรวจว่ารัน migration ครบ)'];
        }
    }

    /**
     * กำหนดส่งข้อมูลบริการ UC (อนุมานตามกติกาปีงบ 2569): บริการ 16 ก.ย. ปี Y-1 – 15 ก.ย. ปี Y ส่งได้ถึง 31 ธ.ค. ปี Y (ค.ศ.)
     */
    public static function submitDeadline(string $serviceYmd): string
    {
        $y = (int) substr($serviceYmd, 0, 4);
        return (substr($serviceYmd, 5, 5) <= '09-30' ? $y : $y + 1) . '-12-31';
    }

    /** วันเริ่มของปีงบที่ยังส่งได้อยู่ (ปีงบที่เก่าที่สุดซึ่งกำหนดส่งยังไม่ผ่าน) */
    public static function oldestOpenFyStart(string $today): string
    {
        $y = (int) substr($today, 0, 4);
        // ปีงบที่จบ 30 ก.ย. ปี y ส่งได้ถึง 31 ธ.ค. ปี y → ตลอดปี y ยังเปิดอยู่ เริ่ม 1 ต.ค. ปี y-1
        return ($y - 1) . '-10-01';
    }

    /**
     * สรุป "เคสที่ยังไม่มีผล REP" — หาเคสที่อาจหลุดการส่งเบิก (อ่านอย่างเดียว ไม่คืนข้อมูลระบุตัวผู้ป่วย มีแต่ยอดรวม)
     *
     * - REP มาถึงเฉพาะเคสที่ส่งไปแล้ว จึงใช้ "วันรับบริการล่าสุดที่มีใน REP ที่อัปโหลด" เป็นเส้นแบ่ง:
     *   เคสก่อนเส้น = มี REP ของช่วงนั้นแล้วแต่เคสนี้ไม่มี → น่าจะยังไม่ได้ส่ง/ส่งไม่ผ่านถึง สปสช. (ต้องตรวจ)
     *   เคสหลังเส้น = ยังไม่มี REP ของช่วงนั้น → รอผล สรุปไม่ได้
     * - นับเฉพาะเคสที่มียอดเบิกกับสิทธิ (pay_fund > 0) เป็นเงินที่ค้าง · เคสยอด 0 แยกไว้
     * - วันที่ในช่วงที่ไม่มีเคสเลย = น่าจะยังไม่ได้ดึงจาก HOSxP (ข้อมูลไม่ครบ ตัวเลขจะต่ำกว่าจริง)
     */
    public function getUnsent($from, $to): array
    {
        $today = date('Y-m-d');
        $from = self::validDate($from) ?? self::oldestOpenFyStart($today);
        $to = self::validDate($to) ?? $today;
        if ($to > $today) {
            $to = $today;
        }
        if ($from > $to) {
            return ['success' => false, 'message' => 'วันที่เริ่มต้องไม่เกินวันที่สิ้นสุด'];
        }
        if ((new DateTime($from))->diff(new DateTime($to))->days > 800) {
            return ['success' => false, 'message' => 'ช่วงวันที่ยาวเกินไป (ไม่เกิน 2 ปี)'];
        }
        $range = [$from . ' 00:00:00', $to . ' 23:59:59'];

        try {
            $h = $this->conn->query(
                "SELECT MAX(r.service_dt) AS horizon, COUNT(DISTINCT r.rep_file_id) AS files, MAX(f.committed_at) AS last_upload
                 FROM insure_claim_result r JOIN insure_rep_file f ON f.id = r.rep_file_id AND f.status = 'committed'
                 WHERE r.service_dt IS NOT NULL"
            )->fetch() ?: [];
            $horizon = !empty($h['horizon']) ? substr((string) $h['horizon'], 0, 10) : null;
            $hz = $horizon !== null ? $horizon . ' 23:59:59' : '1000-01-01 00:00:00'; // ยังไม่มี REP = ไม่มีเคสไหน "ก่อนเส้น"

            // รายเดือน: เคสทั้งหมด / มีผล REP / ยังไม่มี (แยกมียอดเบิก) — จัดกลุ่มในตารางย่อยก่อน (ผ่าน ONLY_FULL_GROUP_BY)
            $m = $this->conn->prepare(
                "SELECT t.ym,
                        COUNT(*) AS cases,
                        SUM(t.has_rep) AS with_rep,
                        SUM(1 - t.has_rep) AS without_rep,
                        SUM(CASE WHEN t.has_rep = 0 AND t.pay_fund > 0 THEN 1 ELSE 0 END) AS unsent,
                        SUM(CASE WHEN t.has_rep = 0 AND t.pay_fund > 0 THEN t.pay_fund ELSE 0 END) AS unsent_amount,
                        SUM(CASE WHEN t.has_rep = 0 AND t.pay_fund > 0 AND t.before_hz = 1 THEN 1 ELSE 0 END) AS likely_missed,
                        SUM(CASE WHEN t.has_rep = 0 AND t.pay_fund > 0 AND t.before_hz = 1 THEN t.pay_fund ELSE 0 END) AS likely_missed_amount
                 FROM (SELECT DATE_FORMAT(c.service_dt, '%Y-%m') AS ym, c.pay_fund,
                              CASE WHEN c.status = 'pending' THEN 0 ELSE 1 END AS has_rep,
                              CASE WHEN c.service_dt <= ? THEN 1 ELSE 0 END AS before_hz
                       FROM insure_claim_case c WHERE c.service_dt BETWEEN ? AND ?) t
                 GROUP BY t.ym ORDER BY t.ym"
            );
            $m->execute([$hz, $range[0], $range[1]]);
            $months = [];
            $tot = ['cases' => 0, 'with_rep' => 0, 'without_rep' => 0, 'unsent' => 0, 'unsent_amount' => 0.0, 'likely_missed' => 0, 'likely_missed_amount' => 0.0];
            foreach ($m->fetchAll() as $r) {
                $row = [
                    'month' => $r['ym'],
                    'cases' => (int) $r['cases'], 'with_rep' => (int) $r['with_rep'], 'without_rep' => (int) $r['without_rep'],
                    'unsent' => (int) $r['unsent'], 'unsent_amount' => round((float) $r['unsent_amount'], 2),
                    'likely_missed' => (int) $r['likely_missed'], 'likely_missed_amount' => round((float) $r['likely_missed_amount'], 2),
                ];
                $months[] = $row;
                foreach ($tot as $k => $v) {
                    $tot[$k] = $v + $row[$k];
                }
            }
            $tot['unsent_amount'] = round($tot['unsent_amount'], 2);
            $tot['likely_missed_amount'] = round($tot['likely_missed_amount'], 2);
            $tot['zero_fund'] = $tot['without_rep'] - $tot['unsent'];

            // อายุเคส (นับจากวันรับบริการถึงวันนี้) เฉพาะที่ยังไม่มีผลและมียอดเบิก
            $a = $this->conn->prepare(
                "SELECT t.bucket, COUNT(*) AS n, SUM(t.pay_fund) AS amount
                 FROM (SELECT c.pay_fund,
                              CASE WHEN DATEDIFF(CURDATE(), DATE(c.service_dt)) <= 15 THEN 'd15'
                                   WHEN DATEDIFF(CURDATE(), DATE(c.service_dt)) <= 30 THEN 'd30'
                                   WHEN DATEDIFF(CURDATE(), DATE(c.service_dt)) <= 60 THEN 'd60'
                                   WHEN DATEDIFF(CURDATE(), DATE(c.service_dt)) <= 90 THEN 'd90'
                                   ELSE 'older' END AS bucket
                       FROM insure_claim_case c
                       WHERE c.service_dt BETWEEN ? AND ? AND c.status = 'pending' AND c.pay_fund > 0) t
                 GROUP BY t.bucket"
            );
            $a->execute($range);
            $aging = array_fill_keys(['d15', 'd30', 'd60', 'd90', 'older'], ['cases' => 0, 'amount' => 0.0]);
            foreach ($a->fetchAll() as $r) {
                $aging[$r['bucket']] = ['cases' => (int) $r['n'], 'amount' => round((float) $r['amount'], 2)];
            }

            // ตามสิทธิหลัก
            $s = $this->conn->prepare(
                "SELECT t.scheme_main, MAX(t.name) AS name, COUNT(*) AS n, SUM(t.pay_fund) AS amount, SUM(t.before_hz) AS likely_missed
                 FROM (SELECT c.scheme_main, COALESCE(sc.name, '') AS name, c.pay_fund, CASE WHEN c.service_dt <= ? THEN 1 ELSE 0 END AS before_hz
                       FROM insure_claim_case c
                       LEFT JOIN insure_mas_scheme sc ON sc.scheme_main = c.scheme_main AND sc.scheme_sub = ''
                       WHERE c.service_dt BETWEEN ? AND ? AND c.status = 'pending' AND c.pay_fund > 0) t
                 GROUP BY t.scheme_main ORDER BY amount DESC"
            );
            $s->execute([$hz, $range[0], $range[1]]);
            $schemes = [];
            foreach ($s->fetchAll() as $r) {
                $schemes[] = ['scheme_main' => (string) $r['scheme_main'], 'name' => (string) $r['name'], 'cases' => (int) $r['n'], 'amount' => round((float) $r['amount'], 2), 'likely_missed' => (int) $r['likely_missed']];
            }

            // กำหนดส่ง: แยกตามปีงบของวันรับบริการ (ก่อน/หลัง 16 ก.ย.)
            $d = $this->conn->prepare(
                "SELECT t.deadline_year, COUNT(*) AS n, SUM(t.pay_fund) AS amount, MIN(t.d) AS first_d, MAX(t.d) AS last_d
                 FROM (SELECT DATE(c.service_dt) AS d, c.pay_fund,
                              CASE WHEN DATE_FORMAT(c.service_dt, '%m-%d') <= '09-30' THEN YEAR(c.service_dt) ELSE YEAR(c.service_dt) + 1 END AS deadline_year
                       FROM insure_claim_case c
                       WHERE c.service_dt BETWEEN ? AND ? AND c.status = 'pending' AND c.pay_fund > 0) t
                 GROUP BY t.deadline_year ORDER BY t.deadline_year"
            );
            $d->execute($range);
            $deadlines = [];
            foreach ($d->fetchAll() as $r) {
                $dl = ((int) $r['deadline_year']) . '-12-31';
                $deadlines[] = [
                    'deadline' => $dl,
                    'fiscal_year_be' => (int) $r['deadline_year'] + 543,
                    'days_left' => (int) (new DateTime($today))->diff(new DateTime($dl))->format('%r%a'),
                    'cases' => (int) $r['n'], 'amount' => round((float) $r['amount'], 2),
                    'first_date' => (string) $r['first_d'], 'last_date' => (string) $r['last_d'],
                ];
            }

            // วันที่ไม่มีเคสเลย = น่าจะยังไม่ได้ดึงจาก HOSxP (รวมเป็นช่วงต่อเนื่อง)
            $dd = $this->conn->prepare('SELECT DISTINCT DATE(service_dt) AS d FROM insure_claim_case WHERE service_dt BETWEEN ? AND ?');
            $dd->execute($range);
            $have = array_flip(array_map('strval', $dd->fetchAll(PDO::FETCH_COLUMN)));
            $gaps = [];
            $missingDays = 0;
            $start = null;
            $prev = null;
            for ($cur = new DateTime($from), $end = new DateTime($to); $cur <= $end; $cur->modify('+1 day')) {
                $ymd = $cur->format('Y-m-d');
                if (!isset($have[$ymd])) {
                    $missingDays++;
                    $start = $start ?? $ymd;
                    $prev = $ymd;
                } elseif ($start !== null) {
                    $gaps[] = ['from' => $start, 'to' => $prev];
                    $start = null;
                }
            }
            if ($start !== null) {
                $gaps[] = ['from' => $start, 'to' => $prev];
            }
            $daysInRange = (int) (new DateTime($from))->diff(new DateTime($to))->days + 1;

            return ['success' => true, 'data' => [
                'from' => $from, 'to' => $to, 'today' => $today,
                'rep' => ['horizon' => $horizon, 'files' => (int) ($h['files'] ?? 0), 'last_upload' => $h['last_upload'] ?? null],
                'totals' => $tot,
                'aging' => $aging,
                'schemes' => $schemes,
                'deadlines' => $deadlines,
                'months' => $months,
                'coverage' => [
                    'days' => $daysInRange, 'days_missing' => $missingDays,
                    'gaps' => array_slice($gaps, 0, 20), 'gap_ranges' => count($gaps),
                ],
            ]];
        } catch (PDOException $e) {
            error_log('VC-Insure getUnsent failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'อ่านสรุปเคสที่ยังไม่มีผล REP ไม่สำเร็จ (ตรวจว่ารัน migration ครบ)'];
        }
    }

    /** ปีงบประมาณ (พ.ศ.) ของวันที่ — ปีงบเริ่ม 1 ต.ค. จบ 30 ก.ย. เช่น 15 พ.ย. 2568 → 2569 */
    public static function fiscalYearBe(string $ymd): int
    {
        return (int) substr($ymd, 0, 4) + ((int) substr($ymd, 5, 2) >= 10 ? 1 : 0) + 543;
    }

    /**
     * รวมยอดตามเดือน/วัน (ใช้กับ getMonthly) — จัดกลุ่มในตารางย่อยก่อน (ผ่าน ONLY_FULL_GROUP_BY)
     * ผล REP ผูกกับเคสที่จับคู่ได้เท่านั้น (insure_claim_result.case_id) และนับตามเดือนที่ "รับบริการ" ของเคส เพื่อเทียบกับยอดควรเบิกเดือนเดียวกัน
     *
     * @param string $keyExpr นิพจน์คีย์กลุ่ม (ค่าคงที่ในโค้ด ไม่รับจากผู้ใช้)
     * @return array<string, array<string,mixed>>
     */
    private function monthlyAgg(string $keyExpr, string $from, string $to, bool $withRep = true): array
    {
        // ผูกผล REP ผ่าน insure_claim_result.case_id — ถ้าฐานยังไม่มีคอลัมน์นี้ (ยังไม่ได้รัน migration 006) ให้เรียกแบบ $withRep = false (ไม่มียอด REP)
        $repSel = $withRep ? 'COALESCE(r.claim, 0) AS rep_claim, COALESCE(r.paid, 0) AS rep_paid' : '0 AS rep_claim, 0 AS rep_paid';
        $repJoin = $withRep
            ? 'LEFT JOIN (SELECT case_id, SUM(claim_amount) AS claim, SUM(paid_amount) AS paid
                              FROM insure_claim_result WHERE case_id IS NOT NULL' . repVersion::currentOnly($this->conn) . ' GROUP BY case_id) r ON r.case_id = c.id'
            : '';
        $stmt = $this->conn->prepare(
            "SELECT t.k,
                    COUNT(*) AS visits, COUNT(DISTINCT t.pk) AS patients, COUNT(DISTINCT t.d) AS days_with_data,
                    SUM(t.income_total) AS income, SUM(t.pay_fund) AS expected,
                    SUM(t.has_rep) AS with_rep,
                    SUM(CASE WHEN t.has_rep = 0 THEN t.pay_fund ELSE 0 END) AS unsent_amount,
                    SUM(t.rep_claim) AS rep_claim, SUM(t.rep_paid) AS rep_paid,
                    SUM(t.st = 'pending') AS st_pending, SUM(t.st = 'passed') AS st_passed, SUM(t.st = 'partial') AS st_partial,
                    SUM(t.st = 'denied') AS st_denied, SUM(t.st = 'error') AS st_error
             FROM (SELECT {$keyExpr} AS k, DATE(c.service_dt) AS d, c.status AS st,
                          COALESCE(NULLIF(c.pid_hash, ''), CONCAT('hn:', c.hn)) AS pk,
                          c.income_total, c.pay_fund,
                          CASE WHEN c.status = 'pending' THEN 0 ELSE 1 END AS has_rep,
                          {$repSel}
                   FROM insure_claim_case c
                   {$repJoin}
                   WHERE c.service_dt BETWEEN ? AND ?) t
             GROUP BY t.k ORDER BY t.k"
        );
        $stmt->execute([$from . ' 00:00:00', $to . ' 23:59:59']);
        $out = [];
        foreach ($stmt->fetchAll() as $r) {
            $out[(string) $r['k']] = [
                'visits' => (int) $r['visits'], 'patients' => (int) $r['patients'], 'days_with_data' => (int) $r['days_with_data'],
                'income' => round((float) $r['income'], 2), 'expected' => round((float) $r['expected'], 2),
                'with_rep' => (int) $r['with_rep'], 'unsent_amount' => round((float) $r['unsent_amount'], 2),
                'rep_claim' => round((float) $r['rep_claim'], 2), 'rep_paid' => round((float) $r['rep_paid'], 2),
                // จำนวนเคสตามสถานะ (pending = ยังไม่มีผล REP · passed/partial/denied/error ตามผล REP) — ใช้กับกราฟสถานะรายเดือนหน้าแรก
                'status' => [
                    'pending' => (int) $r['st_pending'], 'passed' => (int) $r['st_passed'], 'partial' => (int) $r['st_partial'],
                    'denied' => (int) $r['st_denied'], 'error' => (int) $r['st_error'],
                ],
            ];
        }
        return $out;
    }

    private static function emptyMonthly(): array
    {
        return [
            'visits' => 0, 'patients' => 0, 'days_with_data' => 0, 'income' => 0.0, 'expected' => 0.0, 'with_rep' => 0, 'unsent_amount' => 0.0, 'rep_claim' => 0.0, 'rep_paid' => 0.0,
            'status' => ['pending' => 0, 'passed' => 0, 'partial' => 0, 'denied' => 0, 'error' => 0],
        ];
    }

    /**
     * สรุปรายเดือนของปีงบ (ต.ค.–ก.ย.): ผู้ใช้บริการ · ยอดที่ควรเบิก · ยอดที่ส่งเบิก/ได้รับชดเชยตาม REP (ยอดรวมเท่านั้น ไม่มีข้อมูลระบุตัวผู้ป่วย)
     *
     * - ผู้ใช้บริการ: visits = ครั้งที่รับบริการ (1 visit = 1 เคส) · patients = จำนวนคนไม่ซ้ำ (นับจากแฮชเลขบัตร ถ้าไม่มีใช้ HN)
     * - ควรเบิก (expected) = ยอดเรียกเก็บกับสิทธิ (paidst 02) ตามข้อมูล รพ. · rep_claim = ยอดที่ส่งเบิกใน REP · rep_paid = ยอดที่ สปสช. ชดเชย
     *   ยอดชดเชยมักน้อยกว่ายอดเรียกเก็บ (จ่ายตาม Fee Schedule/Point) จึงเป็นคนละฐานกับ "ควรเบิก" — ใช้ดูแนวโน้มและเดือนที่ขาด ไม่ใช่เทียบเป็นเปอร์เซ็นต์ตรงๆ
     *
     * @param mixed $fy    ปีงบ พ.ศ. (ว่าง = ปีงบปัจจุบัน)
     * @param mixed $month 'Y-m' ในปีงบนั้น → แนบรายวันของเดือนนั้นด้วย
     */
    public function getMonthly($fy, $month): array
    {
        $today = date('Y-m-d');
        $curFy = self::fiscalYearBe($today);
        $fyBe = is_numeric($fy) ? (int) $fy : $curFy;
        if ($fyBe < 2550 || $fyBe > $curFy + 1) {
            $fyBe = $curFy;
        }
        $from = ($fyBe - 544) . '-10-01';
        $to = ($fyBe - 543) . '-09-30';
        $month = is_string($month) && preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $month) ? $month : '';
        if ($month !== '' && ($month . '-01' < $from || $month . '-01' > $to)) {
            $month = '';
        }

        try {
            $repLinked = true;
            try {
                $agg = $this->monthlyAgg("DATE_FORMAT(c.service_dt, '%Y-%m')", $from, $to);
            } catch (PDOException $e) {
                // อ่านผล REP ไม่ได้ (เช่น ยังไม่มีคอลัมน์ case_id) → ยังแสดงผู้ใช้บริการและยอดควรเบิกได้ ยอด REP เป็น 0 และบอกผู้ใช้
                error_log('VC-Insure getMonthly (REP join) failed: ' . $e->getMessage());
                $repLinked = false;
                $agg = $this->monthlyAgg("DATE_FORMAT(c.service_dt, '%Y-%m')", $from, $to, false);
            }
            $months = [];
            $tot = self::emptyMonthly();
            unset($tot['patients'], $tot['days_with_data']);
            for ($cur = new DateTime($from); $cur->format('Y-m-d') <= $to; $cur->modify('first day of next month')) {
                $ym = $cur->format('Y-m');
                $dim = (int) $cur->format('t');
                $elapsed = $today < $ym . '-01' ? 0 : min($dim, (int) (new DateTime($ym . '-01'))->diff(new DateTime($today))->days + 1);
                $row = ($agg[$ym] ?? self::emptyMonthly()) + ['month' => $ym, 'days_in_month' => $dim, 'days_elapsed' => $elapsed];
                $months[] = $row;
                foreach ($tot as $k => $v) {
                    if (is_array($v)) {
                        foreach ($v as $s => $c) {
                            $tot[$k][$s] = $c + ($row[$k][$s] ?? 0);
                        }
                    } else {
                        $tot[$k] = $v + $row[$k];
                    }
                }
            }
            $tot['income'] = round($tot['income'], 2);
            $tot['expected'] = round($tot['expected'], 2);
            $tot['unsent_amount'] = round($tot['unsent_amount'], 2);
            $tot['rep_claim'] = round($tot['rep_claim'], 2);
            $tot['rep_paid'] = round($tot['rep_paid'], 2);
            // คนไม่ซ้ำทั้งปีงบ (ไม่ใช่ผลรวมของรายเดือน — คนเดียวมาหลายเดือนนับครั้งเดียว)
            $p = $this->conn->prepare(
                "SELECT COUNT(DISTINCT COALESCE(NULLIF(pid_hash, ''), CONCAT('hn:', hn))) FROM insure_claim_case WHERE service_dt BETWEEN ? AND ?"
            );
            $p->execute([$from . ' 00:00:00', $to . ' 23:59:59']);
            $tot['patients'] = (int) $p->fetchColumn();

            // ผล REP ที่ยังจับคู่กับเคสไม่ได้ (ไม่รวมในยอดข้างบน) — แสดงเพื่อให้รู้ว่ายอดชดเชยอาจต่ำกว่าจริง
            $un = ['n' => 0, 'paid' => 0];
            if ($repLinked) {
                try {
                    $u = $this->conn->prepare(
                        "SELECT COUNT(*) AS n, COALESCE(SUM(r.paid_amount), 0) AS paid
                         FROM insure_claim_result r JOIN insure_rep_file f ON f.id = r.rep_file_id AND f.status = 'committed'
                         WHERE r.case_id IS NULL AND r.service_dt BETWEEN ? AND ?" . repVersion::currentOnly($this->conn, 'r')
                    );
                    $u->execute([$from . ' 00:00:00', $to . ' 23:59:59']);
                    $un = $u->fetch() ?: $un;
                } catch (PDOException $e) {
                    error_log('VC-Insure getMonthly (unmatched) failed: ' . $e->getMessage());
                }
            }

            $first = $this->conn->query('SELECT MIN(service_dt) FROM insure_claim_case')->fetchColumn();
            $minFy = $first ? min(self::fiscalYearBe(substr((string) $first, 0, 10)), $curFy) : $curFy;
            $options = [];
            for ($y = $curFy; $y >= $minFy; $y--) {
                $options[] = $y;
            }

            $detail = null;
            if ($month !== '') {
                $mFrom = $month . '-01';
                $dim = (int) (new DateTime($mFrom))->format('t');
                $mTo = $month . '-' . str_pad((string) $dim, 2, '0', STR_PAD_LEFT);
                $dAgg = $this->monthlyAgg('DATE(c.service_dt)', $mFrom, $mTo, $repLinked);
                $days = [];
                for ($d = 1; $d <= $dim; $d++) {
                    $date = $month . '-' . str_pad((string) $d, 2, '0', STR_PAD_LEFT);
                    $days[] = ($dAgg[$date] ?? self::emptyMonthly()) + ['date' => $date, 'future' => $date > $today];
                }
                $detail = ['month' => $month, 'days' => $days];
            }

            return ['success' => true, 'data' => [
                'fy_be' => $fyBe, 'from' => $from, 'to' => $to, 'today' => $today,
                'fy_options' => $options, 'months' => $months, 'totals' => $tot,
                'rep_unmatched' => ['rows' => (int) $un['n'], 'paid_amount' => round((float) $un['paid'], 2)],
                'rep_linked' => $repLinked,
                'detail' => $detail,
            ]];
        } catch (PDOException $e) {
            error_log('VC-Insure getMonthly failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'อ่านสรุปรายเดือนไม่สำเร็จ (ตรวจว่ารัน migration ครบ)'];
        }
    }

    public const PRE_AUDIT_MAX_DAYS = 31;

    /**
     * visit ที่อาจส่งซ้ำ (PA12): ผู้ป่วย (HN) เดียวกัน วันเดียวกัน รหัสโรคหลักเดียวกัน มากกว่า 1 VN — นับทุกสถานะ (ซ้ำกับเคสที่ส่งไปแล้วก็ติด C179)
     *
     * @param string[]|null $hns จำกัดเฉพาะ HN เหล่านี้ (null = ทุกคนในช่วง)
     * @return array<int, string[]> id ของเคส → VN อื่นที่ซ้ำ
     */
    private function dupVisits(string $from, string $to, ?array $hns = null): array
    {
        $params = [$from . ' 00:00:00', $to . ' 23:59:59'];
        $hnSql = '';
        if ($hns !== null) {
            $hns = array_values(array_unique(array_filter(array_map('strval', $hns), 'strlen')));
            if (!$hns) {
                return [];
            }
            $hnSql = ' AND hn IN (' . implode(',', array_fill(0, count($hns), '?')) . ')';
            $params = array_merge($params, $hns);
        }
        $stmt = $this->conn->prepare(
            "SELECT t.hn, t.d, t.dx, GROUP_CONCAT(CONCAT(t.id, ':', t.vn) SEPARATOR ',') AS members
             FROM (SELECT id, vn, hn, DATE(service_dt) AS d, UPPER(REPLACE(pdx, '.', '')) AS dx
                   FROM insure_claim_case
                   WHERE service_dt BETWEEN ? AND ? AND hn <> '' AND pdx <> ''{$hnSql}) t
             GROUP BY t.hn, t.d, t.dx
             HAVING COUNT(*) > 1"
        );
        $stmt->execute($params);
        $out = [];
        foreach ($stmt->fetchAll() as $g) {
            $members = [];
            foreach (explode(',', (string) $g['members']) as $m) {
                [$id, $vn] = array_pad(explode(':', $m, 2), 2, '');
                $members[(int) $id] = $vn;
            }
            foreach ($members as $id => $vn) {
                $others = $members;
                unset($others[$id]);
                $out[$id] = array_values($others);
            }
        }
        return $out;
    }

    /**
     * ตรวจก่อนส่ง (models/audit_rules.php) ของเคสในช่วงวันที่ — ชุดห้ามส่ง (block) + ชุดควรตรวจ (warn)
     *
     * @param string $scope 'pending' = เฉพาะเคสที่ยังไม่มีผล REP (ยังไม่ได้ส่ง/รอผล) · 'all' = ทุกเคส (+ ย้อนทดสอบกับรหัส C ใน REP)
     * @param string $rule  กรองรายการเฉพาะกฎนี้ (เช่น PA03) หรือ '' = ทุกกฎ
     * @param string $level กรองรายการ: 'block' = เคสที่ห้ามส่ง · 'warn' = เคสที่ส่งได้แต่ควรตรวจ (มีแต่ warn) · '' = ทุกเคสที่ไม่ผ่าน (ไม่ใช้เมื่อเลือกกฎ)
     */
    public function getPreAudit($from, $to, string $scope, string $rule, int $limit, int $offset, string $level = ''): array
    {
        $today = date('Y-m-d');
        $to = self::validDate($to) ?? $today;
        $from = self::validDate($from) ?? date('Y-m-d', strtotime($to . ' -6 days'));
        if ($from > $to) {
            return ['success' => false, 'message' => 'วันที่เริ่มต้องไม่เกินวันที่สิ้นสุด'];
        }
        if ((new DateTime($from))->diff(new DateTime($to))->days + 1 > self::PRE_AUDIT_MAX_DAYS) {
            return ['success' => false, 'message' => 'ตรวจได้ครั้งละไม่เกิน ' . self::PRE_AUDIT_MAX_DAYS . ' วัน'];
        }
        $scope = $scope === 'all' ? 'all' : 'pending';
        $rule = strtoupper(trim($rule));
        if ($rule !== '' && !isset(auditRules::RULES[$rule])) {
            return ['success' => false, 'message' => 'กฎที่เลือกไม่ถูกต้อง'];
        }
        $level = in_array($level, ['block', 'warn'], true) ? $level : '';
        $limit = max(10, min(200, $limit));
        $offset = max(0, $offset);

        try {
            $dups = $this->dupVisits($from, $to);
            // สิทธิหลัก "ปัจจุบัน": เคสที่ดึงมาก่อนจับคู่สิทธิจะมี scheme_main ว่างค้าง → ใช้ค่าจากตารางจับคู่แทน
            $stmt = $this->conn->prepare(
                "SELECT c.id, c.vn, c.hn, c.service_dt, c.pttype, c.pdx, c.dx_other, c.sex, c.age_y, c.hospmain, c.ucae_code, c.adp_flags, c.auth_code,
                        c.income_total, c.pay_fund, c.pay_self_claimable, c.pay_self_other, c.pid_enc, c.status,
                        COALESCE(NULLIF(c.scheme_main, ''), m.scheme_main, '') AS scheme_main, sc.name AS scheme_name,
                        r.error_code, r.error_class
                 FROM insure_claim_case c
                 LEFT JOIN insure_cfg_pttype_map m ON m.pttype = c.pttype
                 LEFT JOIN insure_mas_scheme sc ON sc.scheme_main = COALESCE(NULLIF(c.scheme_main, ''), m.scheme_main) AND sc.scheme_sub = ''
                 LEFT JOIN insure_claim_result r ON r.id = c.result_id
                 WHERE c.service_dt BETWEEN ? AND ?" . ($scope === 'pending' ? " AND c.status = 'pending'" : '') . '
                 ORDER BY c.service_dt DESC, c.id DESC'
            );
            $stmt->execute([$from . ' 00:00:00', $to . ' 23:59:59']);

            $byRule = [];
            foreach (auditRules::RULES as $code => $def) {
                $byRule[$code] = [
                    'code' => $code, 'level' => $def['level'], 'name' => $def['name'], 'c_codes' => $def['c_codes'], 'fix' => $def['fix'],
                    'cases' => 0, 'amount' => 0.0, 'rep_hits' => 0,
                ];
            }
            $checked = 0;
            $blocked = 0;
            $blockedAmount = 0.0;
            $warned = 0;
            $warnedAmount = 0.0;
            $cidUnknown = 0;
            $cidMissing = 0;
            $repC = 0;
            $repCCaught = 0;
            $repCCaughtBlock = 0;
            $uncaught = [];
            $items = [];
            while ($row = $stmt->fetch()) {
                $checked++;
                $cid = auditRules::cidOf((string) $row['pid_enc']);
                if ($cid === null) {
                    $cidUnknown++;
                } elseif ($cid === '') {
                    $cidMissing++;
                }
                $fails = auditRules::evaluate($row, $cid, ['dup_vns' => $dups[(int) $row['id']] ?? []]);
                [$blockCodes] = auditRules::splitCodes($fails);
                $pf = (float) $row['pay_fund'];
                if ($row['error_class'] === 'c' && $row['error_code'] !== null && $row['error_code'] !== '') {
                    $ec = (string) $row['error_code'];
                    $repC++;
                    $hit = false;
                    foreach ($fails as $f) {
                        if (in_array($ec, $f['c_codes'], true)) {
                            $byRule[$f['code']]['rep_hits']++;
                            $hit = true;
                        }
                    }
                    if ($hit) {
                        $repCCaught++;
                        $blockFails = array_values(array_filter($fails, static fn ($f) => $f['level'] === 'block'));
                        if (auditRules::catches($blockFails, $ec)) {
                            $repCCaughtBlock++;
                        }
                    } else {
                        $uncaught[$ec] = ($uncaught[$ec] ?? 0) + 1;
                    }
                }
                if (!$fails) {
                    continue;
                }
                $isBlocked = !empty($blockCodes);
                if ($isBlocked) {
                    $blocked++;
                    $blockedAmount += $pf;
                } else {
                    $warned++;
                    $warnedAmount += $pf;
                }
                foreach ($fails as $f) {
                    $byRule[$f['code']]['cases']++;
                    $byRule[$f['code']]['amount'] += $pf;
                }
                if ($rule !== '') {
                    if (!in_array($rule, array_column($fails, 'code'), true)) {
                        continue;
                    }
                } elseif (($level === 'block' && !$isBlocked) || ($level === 'warn' && $isBlocked)) {
                    continue;
                }
                $items[] = [
                    'id' => (int) $row['id'], 'vn' => $row['vn'], 'hn' => $row['hn'], 'service_dt' => $row['service_dt'],
                    'pttype' => $row['pttype'], 'scheme_main' => $row['scheme_main'], 'scheme_name' => $row['scheme_name'],
                    'pdx' => $row['pdx'], 'income_total' => (float) $row['income_total'], 'pay_fund' => $pf, 'status' => $row['status'],
                    'error_code' => $row['error_code'], 'blocked' => $isBlocked,
                    'failures' => array_map(static function ($f) {
                        return ['code' => $f['code'], 'name' => $f['name'], 'level' => $f['level'], 'reason' => $f['reason']];
                    }, $fails),
                ];
            }
            foreach ($byRule as &$b) {
                $b['amount'] = round($b['amount'], 2);
            }
            unset($b);
            arsort($uncaught);

            return ['success' => true, 'data' => [
                'from' => $from, 'to' => $to, 'scope' => $scope, 'rule' => $rule, 'level' => $level,
                'items' => array_slice($items, $offset, $limit), 'total' => count($items),
                'summary' => [
                    'checked' => $checked, 'blocked' => $blocked, 'blocked_amount' => round($blockedAmount, 2),
                    'warned' => $warned, 'warned_amount' => round($warnedAmount, 2),
                    'cid_unknown' => $cidUnknown, 'cid_missing' => $cidMissing,
                ],
                'rules' => array_values($byRule),
                // ย้อนทดสอบ: เคสที่ติดรหัส C ใน REP แล้ว กฎจับได้ล่วงหน้ากี่เคส (มีความหมายเมื่อ scope = all) · caught = ทุกกฎ · caught_block = เฉพาะชุดห้ามส่ง
                'backtest' => [
                    'rep_c' => $repC, 'caught' => $repCCaught, 'caught_block' => $repCCaughtBlock,
                    'uncaught_codes' => array_slice(array_map(static function ($code, $n) {
                        return ['code' => (string) $code, 'cases' => $n];
                    }, array_keys($uncaught), array_values($uncaught)), 0, 10),
                ],
            ]];
        } catch (PDOException $e) {
            error_log('VC-Insure getPreAudit failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'ตรวจก่อนส่งไม่สำเร็จ (ตรวจว่ารัน migration ครบ)'];
        }
    }

    /**
     * ประวัติ "ข้อมูลเปลี่ยนหลังส่งเบิก" ของเคส (ใหม่ → เก่า) — ว่างถ้าไม่มี หรือยังไม่ได้รัน migration 011
     *
     * @return array<int, array<string,mixed>>
     */
    private function changesOf(int $caseId): array
    {
        if (!$this->hasChangeLog()) {
            return [];
        }
        try {
            $q = $this->conn->prepare(
                'SELECT id, changed_at, fields, status_before, income_old, income_new, pay_fund_old, pay_fund_new, ack_by, ack_at, ack_note
                 FROM insure_claim_case_change WHERE case_id = :id ORDER BY id DESC LIMIT 20'
            );
            $q->execute(['id' => $caseId]);
            $out = [];
            foreach ($q->fetchAll() as $r) {
                $out[] = [
                    'id' => (int) $r['id'], 'changed_at' => $r['changed_at'],
                    'fields' => $r['fields'] === '' ? [] : explode(',', (string) $r['fields']), 'status_before' => $r['status_before'],
                    'income_old' => (float) $r['income_old'], 'income_new' => (float) $r['income_new'],
                    'pay_fund_old' => (float) $r['pay_fund_old'], 'pay_fund_new' => (float) $r['pay_fund_new'],
                    'ack_by' => $r['ack_by'], 'ack_at' => $r['ack_at'], 'ack_note' => $r['ack_note'],
                ];
            }
            return $out;
        } catch (PDOException $e) {
            error_log('VC-Insure changesOf failed: ' . $e->getMessage());
            return [];
        }
    }

    /** รายละเอียดเคส: ค่าใช้จ่ายรายหมวด + ผล REP (ถ้าจับคู่แล้ว) */
    public function getCase(int $id): array
    {
        try {
            $q = $this->conn->prepare(
                "SELECT c.id, c.vn, c.hn, c.an, c.sex, c.age_y, c.service_dt, c.pttype, c.scheme_main, c.scheme_sub, sc.name AS scheme_name, hospmain, hospsub, dept, spclty, pdx, dx_other,
                        income_total, uc_money, paid_money, pay_fund, pay_self_claimable, pay_self_other, auth_code, claim_code, ucae_code, project_code, adp_flags, status, match_method, matched_at, last_sync_at, result_id,
                        c.pid_enc, COALESCE(m.scheme_main, '') AS map_scheme
                 FROM insure_claim_case c LEFT JOIN insure_mas_scheme sc ON sc.scheme_main = c.scheme_main AND sc.scheme_sub = ''
                 LEFT JOIN insure_cfg_pttype_map m ON m.pttype = c.pttype
                 WHERE c.id = :id"
            );
            $q->execute(['id' => $id]);
            $case = $q->fetch();
            if (!$case) {
                return ['success' => false, 'message' => 'ไม่พบเคสนี้'];
            }
            foreach (['income_total', 'uc_money', 'paid_money', 'pay_fund', 'pay_self_claimable', 'pay_self_other'] as $k) {
                $case[$k] = (float) $case[$k];
            }
            $ch = $this->conn->prepare(
                "SELECT c.income, COALESCE(i.name, '') AS name, c.amount, c.items FROM insure_claim_case_charge c
                 LEFT JOIN insure_mas_income i ON i.income = c.income WHERE c.case_id = :id ORDER BY c.amount DESC"
            );
            try {
                $ch->execute(['id' => $id]);
                $charges = $ch->fetchAll();
            } catch (PDOException $e) {
                // ตารางชื่อหมวด (insure_mas_income) ยังไม่มี → ไม่แสดงชื่อหมวด
                $ch = $this->conn->prepare('SELECT income, \'\' AS name, amount, items FROM insure_claim_case_charge WHERE case_id = :id ORDER BY amount DESC');
                $ch->execute(['id' => $id]);
                $charges = $ch->fetchAll();
            }
            foreach ($charges as &$c) {
                $c['amount'] = (float) $c['amount'];
                $c['items'] = (int) $c['items'];
            }
            unset($c);

            $case['funds'] = fundRules::evaluate($case);
            // ตรวจก่อนส่ง (ห้ามส่ง + ควรตรวจ) — ใช้สิทธิหลักที่จับคู่ปัจจุบันถ้าตอนดึงยังไม่ได้จับคู่ · เลขบัตรถอดในหน่วยความจำเท่านั้น
            $auditRow = $case;
            if ($auditRow['scheme_main'] === '') {
                $auditRow['scheme_main'] = (string) $case['map_scheme'];
            }
            $cid = auditRules::cidOf((string) $case['pid_enc']);
            $day = substr((string) $case['service_dt'], 0, 10);
            $dups = $this->dupVisits($day, $day, [(string) $case['hn']]);
            $case['audit'] = auditRules::evaluate($auditRow, $cid, ['dup_vns' => $dups[(int) $case['id']] ?? []]);
            $case['audit_cid_checked'] = $cid !== null;
            unset($case['adp_flags'], $case['pid_enc'], $case['map_scheme'], $auditRow, $cid);
            $case['changes'] = $this->changesOf($id);

            // ผล REP ทั้งหมดของเคส: ผลปัจจุบันก่อน (ใหม่สุดก่อน) แล้วตามด้วยผลเดิมที่ถูกส่งใหม่แทนแล้ว (ประวัติ)
            $versioned = repVersion::ready($this->conn);
            $r = $this->conn->prepare(
                "SELECT r.id, r.rep_no, r.tran_id, r.error_code, r.error_class, r.status, r.fund_main, r.fund_sub, r.claim_amount, r.paid_amount, r.remark,
                        r.osr_deadline, e.description AS error_desc, e.fix AS error_fix, COALESCE(f.send_date, DATE(f.uploaded_at)) AS rep_date,
                        " . ($versioned ? 'r.superseded_by' : 'NULL AS superseded_by') . "
                 FROM insure_claim_result r
                 JOIN insure_rep_file f ON f.id = r.rep_file_id
                 LEFT JOIN insure_mas_error_code e ON e.code = r.error_code AND r.error_class = 'c'
                 WHERE r.case_id = :cid OR r.id = :rid
                 ORDER BY (" . ($versioned ? 'r.superseded_by IS NOT NULL' : '1 = 0') . "), " . repVersion::newestFirst()
            );
            $r->execute(['cid' => $id, 'rid' => $case['result_id'] !== null ? (int) $case['result_id'] : 0]);
            $results = $r->fetchAll();
            $byId = [];
            foreach ($results as $x) {
                $byId[(int) $x['id']] = $x;
            }
            foreach ($results as &$rr) {
                $rr['id'] = (int) $rr['id'];
                $rr['claim_amount'] = (float) $rr['claim_amount'];
                $rr['paid_amount'] = (float) $rr['paid_amount'];
                $sb = $rr['superseded_by'] === null ? null : (int) $rr['superseded_by'];
                $rr['superseded_by'] = $sb;
                $rr['current'] = $sb === null;
                // ผลที่มาแทน (ถ้าอยู่ในเคสเดียวกัน) — ให้หน้าบ้านเขียนว่า "ส่งใหม่ได้ REP … ผ่าน"
                $rr['superseded_rep_no'] = $sb !== null && isset($byId[$sb]) ? (string) $byId[$sb]['rep_no'] : null;
                $rr['superseded_status'] = $sb !== null && isset($byId[$sb]) ? (string) $byId[$sb]['status'] : null;
            }
            unset($rr);
            $current = array_values(array_filter($results, static fn ($x) => $x['current']));
            $result = $current[0] ?? ($results[0] ?? null);
            $reconcile = fundRules::reconcile($case['funds'], $current, $case['pay_fund']);
            $reconcile['rep_history'] = count($results) - count($current);

            return ['success' => true, 'data' => [
                'case' => $case,
                'charges' => $charges,
                'result' => $result,
                'results' => $results,
                'reconcile' => $reconcile,
            ]];
        } catch (PDOException $e) {
            error_log('VC-Insure getCase failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านเคส'];
        }
    }

    public function getSyncLog(int $limit): array
    {
        $limit = max(1, min(50, $limit));
        try {
            $rows = $this->conn->query(
                "SELECT id, date_from, date_to, actor, started_at, finished_at, visits_seen, cases_new, cases_changed, cases_missing, matched, status, message
                 FROM insure_sync_log ORDER BY id DESC LIMIT {$limit}"
            )->fetchAll();
            return ['success' => true, 'data' => $rows];
        } catch (PDOException $e) {
            error_log('VC-Insure getSyncLog failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านประวัติการดึงข้อมูล'];
        }
    }
}
