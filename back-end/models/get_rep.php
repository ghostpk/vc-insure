<?php

/**
 * อ่านผล REP: รายการไฟล์, ตัวอย่างที่รอยืนยัน, เคสที่ไม่ผ่าน, ผลรายกองทุน — อ่านอย่างเดียว คืน array เสมอ
 * ไม่คืนเลขบัตร/ชื่อผู้ป่วยออกไปในทุกกรณี (เลขบัตรเก็บเข้ารหัสในฐาน ไม่มีหน้าจอให้ถอด)
 */
require_once __DIR__ . '/rep_version.php';

class getRepData
{
    public const STATUSES = ['passed', 'partial', 'denied', 'error'];
    public const GROUPS = ['HC', 'AE', 'INST', 'IP', 'DMIS', 'PP', 'DRUG'];

    private PDO $conn;

    public function __construct(PDO $conn)
    {
        $this->conn = $conn;
    }

    /** ไฟล์ที่อัปโหลดล่าสุด (รวมที่ยังรอยืนยัน) */
    public function getFiles(int $limit): array
    {
        $limit = max(1, min(200, $limit));
        try {
            $rows = $this->conn->query(
                "SELECT id, filename, hcode, case_type, send_date, rep_no, status, case_count, pass_count, fail_count,
                        total_claim, total_paid, reconciled, uploaded_by, uploaded_at, committed_at
                 FROM insure_rep_file ORDER BY (status = 'preview') DESC, COALESCE(send_date, DATE(uploaded_at)) DESC, id DESC LIMIT {$limit}"
            )->fetchAll();
            foreach ($rows as &$r) {
                $r['id'] = (int) $r['id'];
                $r['case_count'] = (int) $r['case_count'];
                $r['pass_count'] = (int) $r['pass_count'];
                $r['fail_count'] = (int) $r['fail_count'];
                $r['total_claim'] = (float) $r['total_claim'];
                $r['total_paid'] = (float) $r['total_paid'];
                $r['reconciled'] = (bool) $r['reconciled'];
            }
            return ['success' => true, 'data' => $rows];
        } catch (PDOException $e) {
            error_log('VC-Insure getFiles failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านรายการไฟล์ REP'];
        }
    }

    /** ตัวอย่างของไฟล์ที่ยังรอยืนยัน (เก็บเป็น JSON ไว้ตอนอัปโหลด) */
    public function getPreview(int $id): array
    {
        try {
            $q = $this->conn->prepare("SELECT summary FROM insure_rep_file WHERE id = :id AND status = 'preview'");
            $q->execute(['id' => $id]);
            $json = $q->fetchColumn();
            if ($json === false) {
                return ['success' => false, 'message' => 'ไม่พบตัวอย่างนี้ (อาจบันทึกหรือยกเลิกไปแล้ว)'];
            }
            $data = json_decode((string) $json, true);
            if (!is_array($data)) {
                return ['success' => false, 'message' => 'ตัวอย่างเสียหาย ให้อัปโหลดใหม่'];
            }
            $data['id'] = $id;
            return ['success' => true, 'data' => $data];
        } catch (PDOException $e) {
            error_log('VC-Insure getPreview failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านตัวอย่าง'];
        }
    }

    /**
     * เคสที่ไม่ผ่าน/ถูกตัดบางรายการ จากไฟล์ที่บันทึกแล้ว พร้อมความหมายและวิธีแก้ของรหัส
     *
     * @param string $status  คั่นด้วยจุลภาค จาก passed|partial|denied|error (ว่าง = error,denied,partial)
     * @param ?string $search ค้นจาก TRAN_ID / HN / AN / รหัส
     * @param string  $view   current = เฉพาะผลปัจจุบัน (ค่าเริ่มต้น) · resolved = ผลเดิมที่แก้แล้วส่งใหม่ (ได้ REP ใหม่แล้ว)
     */
    public function getCases(?int $fileId, string $status, ?string $search, int $limit, int $offset, string $view = 'current'): array
    {
        $limit = max(1, min(200, $limit));
        $offset = max(0, $offset);
        $want = array_values(array_intersect(self::STATUSES, array_filter(array_map('trim', explode(',', $status !== '' ? $status : 'error,denied,partial')))));
        if (!$want) {
            return ['success' => false, 'message' => 'สถานะไม่ถูกต้อง'];
        }
        try {
            $where = "f.status = 'committed' AND r.status IN (" . implode(',', array_fill(0, count($want), '?')) . ')';
            $params = $want;
            $versioned = repVersion::ready($this->conn);
            if ($versioned) {
                $where .= $view === 'resolved' ? ' AND r.superseded_by IS NOT NULL' : ' AND r.superseded_by IS NULL';
            } elseif ($view === 'resolved') {
                $where .= ' AND 1 = 0';
            }
            if ($fileId !== null && $fileId > 0) {
                $where .= ' AND r.rep_file_id = ?';
                $params[] = $fileId;
            }
            $search = $search === null ? '' : trim($search);
            if ($search !== '') {
                $like = '%' . str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $search) . '%';
                $where .= ' AND (r.tran_id LIKE ? OR r.hn LIKE ? OR r.an LIKE ? OR r.error_code LIKE ?)';
                array_push($params, $like, $like, $like, $like);
            }
            $count = $this->conn->prepare("SELECT COUNT(*) FROM insure_claim_result r JOIN insure_rep_file f ON f.id = r.rep_file_id WHERE {$where}");
            $count->execute($params);
            $total = (int) $count->fetchColumn();

            $stmt = $this->conn->prepare(
                "SELECT r.id, r.rep_file_id, r.rep_no, r.tran_id, r.seq_no, r.hn, r.an, r.case_type, r.service_dt, r.error_code, r.error_class,
                        r.status, r.fund_main, r.scheme_main, r.claim_amount, r.paid_amount, r.remark, r.osr_deadline,
                        e.description AS error_desc, e.fix AS error_fix,
                        (SELECT COUNT(*) FROM insure_claim_result_item i WHERE i.result_id = r.id AND i.kind IN ('DENY','ZERO')) AS item_count,
                        " . ($versioned
                            ? '(SELECT COUNT(*) FROM insure_claim_result p WHERE p.superseded_by = r.id) AS prev_count, n.rep_no AS new_rep_no, n.status AS new_status, n.error_code AS new_error_code'
                            : '0 AS prev_count, NULL AS new_rep_no, NULL AS new_status, NULL AS new_error_code') . "
                 FROM insure_claim_result r
                 JOIN insure_rep_file f ON f.id = r.rep_file_id
                 " . ($versioned ? 'LEFT JOIN insure_claim_result n ON n.id = r.superseded_by' : '') . "
                 LEFT JOIN insure_mas_error_code e ON e.code = r.error_code AND r.error_class = 'c'
                 WHERE {$where}
                 ORDER BY (r.osr_deadline IS NULL), r.osr_deadline, r.service_dt DESC, r.id DESC
                 LIMIT {$limit} OFFSET {$offset}"
            );
            $stmt->execute($params);
            $rows = $stmt->fetchAll();
            foreach ($rows as &$r) {
                $r['id'] = (int) $r['id'];
                $r['rep_file_id'] = (int) $r['rep_file_id'];
                $r['claim_amount'] = (float) $r['claim_amount'];
                $r['paid_amount'] = (float) $r['paid_amount'];
                $r['item_count'] = (int) $r['item_count'];
                $r['prev_count'] = (int) $r['prev_count'];
            }
            return ['success' => true, 'data' => ['items' => $rows, 'total' => $total]];
        } catch (PDOException $e) {
            error_log('VC-Insure getCases failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านรายการเคส'];
        }
    }

    /** รายละเอียดเคสเดียว: รายการ DENY / จ่าย 0 / ยา พร้อมความหมายรหัส DENY */
    public function getCase(int $id): array
    {
        try {
            $q = $this->conn->prepare(
                "SELECT r.id, r.rep_no, r.tran_id, r.seq_no, r.hn, r.an, r.case_type, r.service_dt, r.discharge_dt, r.error_code, r.error_class,
                        r.status, r.fund_main, r.fund_sub, r.scheme_main, r.scheme_sub, r.claim_amount, r.paid_amount, r.late_pct,
                        r.drg, r.rw, r.adjrw, r.remark, r.audit_result, r.invoice_no, r.osr_deadline,
                        e.description AS error_desc, e.fix AS error_fix
                 FROM insure_claim_result r LEFT JOIN insure_mas_error_code e ON e.code = r.error_code AND r.error_class = 'c'
                 WHERE r.id = :id"
            );
            $q->execute(['id' => $id]);
            $case = $q->fetch();
            if (!$case) {
                return ['success' => false, 'message' => 'ไม่พบเคสนี้'];
            }
            $it = $this->conn->prepare(
                "SELECT i.kind, i.fund, i.claim_code, i.tmt, i.category, i.qty_claim, i.qty_paid, i.amount_claim, i.amount_paid, i.deny_code, i.reason,
                        d.description AS deny_desc, d.fix AS deny_fix
                 FROM insure_claim_result_item i LEFT JOIN insure_mas_deny_code d ON d.code = i.deny_code AND i.kind = 'DENY'
                 WHERE i.result_id = :id ORDER BY FIELD(i.kind, 'DENY', 'ZERO', 'DRUG'), i.id"
            );
            $it->execute(['id' => $id]);
            foreach (['claim_amount', 'paid_amount', 'late_pct', 'rw', 'adjrw'] as $k) {
                $case[$k] = (float) $case[$k];
            }
            // ทุกครั้งที่ส่ง TRAN_ID นี้ (แก้แล้วส่งใหม่/อุทธรณ์) ใหม่สุดก่อน
            $history = [];
            if ((string) $case['tran_id'] !== '') {
                $h = $this->conn->prepare(
                    "SELECT r.id, r.rep_no, r.status, r.error_code, r.claim_amount, r.paid_amount, COALESCE(f.send_date, DATE(f.uploaded_at)) AS rep_date,
                            " . (repVersion::ready($this->conn) ? 'r.superseded_by IS NULL' : '1') . " AS is_current
                     FROM insure_claim_result r JOIN insure_rep_file f ON f.id = r.rep_file_id
                     WHERE r.tran_id = :t AND f.status = 'committed'
                     ORDER BY " . repVersion::newestFirst()
                );
                $h->execute(['t' => $case['tran_id']]);
                foreach ($h->fetchAll() as $x) {
                    $history[] = [
                        'id' => (int) $x['id'], 'rep_no' => (string) $x['rep_no'], 'status' => (string) $x['status'], 'error_code' => (string) $x['error_code'],
                        'claim_amount' => (float) $x['claim_amount'], 'paid_amount' => (float) $x['paid_amount'], 'rep_date' => $x['rep_date'],
                        'current' => (bool) $x['is_current'],
                    ];
                }
            }
            return ['success' => true, 'data' => ['case' => $case, 'items' => $it->fetchAll(), 'history' => count($history) > 1 ? $history : []]];
        } catch (PDOException $e) {
            error_log('VC-Insure getCase failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านเคส'];
        }
    }

    /** ปีงบประมาณ (พ.ศ.) ของวันที่หนึ่ง: ต.ค.–ธ.ค. นับเป็นปีถัดไป */
    public static function fiscalYear(?\DateTime $d = null): int
    {
        $d = $d ?: new \DateTime();
        $y = (int) $d->format('Y');
        return ((int) $d->format('n') >= 10 ? $y + 1 : $y) + 543;
    }

    /**
     * ผลรายกองทุนของปีงบประมาณ (พ.ศ.) — รวมจากไฟล์ที่บันทึกแล้วซึ่ง "วันส่ง" อยู่ในปีงบนั้น
     * ยอดรายกลุ่ม (HC/AE/INST/IP/DMIS/PP/DRUG) มาจากชีต Summary ของแต่ละ REP (นับเฉพาะเคสที่ผ่านตามที่ สปสช. สรุป)
     */
    public function getFundSummary(?int $fyBe): array
    {
        if (!$fyBe || $fyBe <= 2500) {
            // ไม่ระบุปี = ปีงบของไฟล์ที่บันทึกล่าสุด (ถ้ายังไม่มีไฟล์เลยค่อยใช้ปีงบปัจจุบัน) — กันเปิดมาเจอปีใหม่ที่ยังว่างทั้งที่มีข้อมูลปีก่อน
            try {
                $last = $this->conn->query("SELECT MAX(COALESCE(send_date, DATE(uploaded_at))) FROM insure_rep_file WHERE status = 'committed'")->fetchColumn();
            } catch (PDOException $e) {
                $last = null;
            }
            $fyBe = $last ? self::fiscalYear(new \DateTime((string) $last)) : self::fiscalYear();
        }
        $fy = $fyBe;
        $from = ($fy - 543 - 1) . '-10-01';
        $to = ($fy - 543) . '-09-30';
        try {
            $q = $this->conn->prepare(
                "SELECT id, filename, case_type, send_date, rep_no, case_count, pass_count, fail_count, total_claim, total_paid, reconciled, summary
                 FROM insure_rep_file WHERE status = 'committed' AND COALESCE(send_date, DATE(uploaded_at)) BETWEEN :a AND :b
                 ORDER BY COALESCE(send_date, DATE(uploaded_at)) DESC, id DESC"
            );
            $q->execute(['a' => $from, 'b' => $to]);
            $files = [];
            $groups = [];
            foreach (self::GROUPS as $g) {
                $groups[$g] = ['claim' => 0.0, 'paid' => 0.0];
            }
            $tot = ['cases' => 0, 'passed' => 0, 'failed' => 0, 'paid' => 0.0, 'claim' => 0.0];
            $ids = [];
            foreach ($q->fetchAll() as $f) {
                $ids[] = (int) $f['id'];
                $sum = json_decode((string) $f['summary'], true) ?: [];
                foreach (($sum['summary'] ?? []) as $s) {
                    foreach (($s['groups'] ?? []) as $name => $g) {
                        $groups[$name] = $groups[$name] ?? ['claim' => 0.0, 'paid' => 0.0];
                        $groups[$name]['claim'] += (float) $g['claim'];
                        $groups[$name]['paid'] += (float) $g['paid'];
                    }
                }
                $tot['cases'] += (int) $f['case_count'];
                $tot['passed'] += (int) $f['pass_count'];
                $tot['failed'] += (int) $f['fail_count'];
                $tot['paid'] += (float) $f['total_paid'];
                $tot['claim'] += (float) $f['total_claim'];
                $files[] = ['id' => (int) $f['id'], 'filename' => $f['filename'], 'case_type' => $f['case_type'], 'send_date' => $f['send_date'],
                    'rep_no' => $f['rep_no'], 'case_count' => (int) $f['case_count'], 'pass_count' => (int) $f['pass_count'], 'fail_count' => (int) $f['fail_count'],
                    'total_claim' => (float) $f['total_claim'], 'total_paid' => (float) $f['total_paid'], 'reconciled' => (bool) $f['reconciled']];
            }

            $byStatus = array_fill_keys(self::STATUSES, 0);
            $byScheme = [];
            $topErrors = [];
            if ($ids) {
                $in = implode(',', array_fill(0, count($ids), '?'));
                $s = $this->conn->prepare("SELECT status, COUNT(*) c FROM insure_claim_result WHERE rep_file_id IN ({$in}) GROUP BY status");
                $s->execute($ids);
                foreach ($s->fetchAll() as $r) {
                    $byStatus[$r['status']] = (int) $r['c'];
                }
                $s = $this->conn->prepare(
                    "SELECT scheme_main, COUNT(*) cases, SUM(status IN ('error','denied')) failed, SUM(paid_amount) paid, SUM(claim_amount) claim
                     FROM insure_claim_result WHERE rep_file_id IN ({$in}) GROUP BY scheme_main ORDER BY cases DESC"
                );
                $s->execute($ids);
                foreach ($s->fetchAll() as $r) {
                    $byScheme[] = ['scheme' => $r['scheme_main'] !== '' ? $r['scheme_main'] : '(ไม่ระบุ)', 'cases' => (int) $r['cases'],
                        'failed' => (int) $r['failed'], 'paid' => (float) $r['paid'], 'claim' => (float) $r['claim']];
                }
                $s = $this->conn->prepare(
                    "SELECT r.error_code, r.error_class, COUNT(*) c, e.description, e.fix
                     FROM insure_claim_result r LEFT JOIN insure_mas_error_code e ON e.code = r.error_code AND r.error_class = 'c'
                     WHERE r.rep_file_id IN ({$in}) AND r.error_class <> 'none' GROUP BY r.error_code, r.error_class, e.description, e.fix ORDER BY c DESC LIMIT 10"
                );
                $s->execute($ids);
                foreach ($s->fetchAll() as $r) {
                    $topErrors[] = ['code' => $r['error_code'], 'class' => $r['error_class'], 'count' => (int) $r['c'],
                        'description' => (string) $r['description'], 'fix' => (string) $r['fix']];
                }
            }

            return ['success' => true, 'data' => [
                'fy' => $fy, 'from' => $from, 'to' => $to, 'files' => $files, 'groups' => $groups, 'totals' => $tot,
                'by_status' => $byStatus, 'by_scheme' => $byScheme, 'top_errors' => $topErrors,
            ]];
        } catch (PDOException $e) {
            error_log('VC-Insure getFundSummary failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านผลรายกองทุน'];
        }
    }
}
