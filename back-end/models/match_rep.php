<?php

/**
 * จับคู่ผล REP (insure_claim_result) กับเคสที่ดึงจาก HOSxP (insure_claim_case) — ตาม DESIGN §5.3
 *
 *  1) SEQ NO ของ REP = vn ของ HOSxP และ HN ตรงกัน → จับคู่ (seq_hn)
 *  2) SEQ NO ตรงแต่ HN ไม่ตรง = ไม่จับคู่ (นับเป็น hn_mismatch ให้คนตรวจ — อาจเป็น VN ซ้ำข้ามปีหรือข้อมูลผิด)
 *  3) ที่เหลือ: เลขบัตร (แฮช) + วันที่ + เวลารับบริการ (ถึงนาที) ตรงกัน และได้เคสเดียวเท่านั้น → จับคู่ (pid_time)
 *     — แยกผู้ป่วยที่มารับบริการหลายครั้งในวันเดียวได้ (ทดสอบกับ REP จริง: วัน+เวลา ได้เคสเดียว 100% ส่วนวันอย่างเดียวกำกวม 2%)
 *  4) ที่ยังเหลือ: เลขบัตร + วันที่ ได้เคสเดียวเท่านั้น (เวลาไม่ตรง/ไม่มีเวลา) → จับคู่ (pid_date)
 *  2.5) TRAN_ID เดียวกับผลที่จับคู่แล้ว (REP รอบแก้ส่งใหม่/อุทธรณ์) → เคสเดียวกัน (tran) — DESIGN §5.3 ข้อ 1
 * REP ที่ส่งซ้ำ/อุทธรณ์ (TRAN_ID เดิม เลข REP ใหม่) → ผลเดิมถูกแทนที่ (superseded_by, ดู rep_version.php)
 * เคสชี้ที่ผลปัจจุบันที่ใหม่สุด (วันส่ง REP → เลข REP → id) และสถานะคัดลอกจากผลนั้น
 * รันซ้ำได้ (ไม่ทับคู่ที่จับแล้ว) · ล้มเหลวต้องไม่ทำให้งานหลักล้ม (ผู้เรียกจับ Throwable)
 */
require_once __DIR__ . '/rep_version.php';

class matchRepData
{
    private PDO $conn;

    public function __construct(PDO $conn)
    {
        $this->conn = $conn;
    }

    /** รันคำสั่ง UPDATE แล้วคืนจำนวนแถวที่เปลี่ยน */
    private function affect(string $sql): int
    {
        $s = $this->conn->prepare($sql);
        $s->execute();
        return $s->rowCount();
    }

    /**
     * @param ?int $repFileId จำกัดเฉพาะผลของไฟล์นี้ (ว่าง = ทั้งหมดที่ยังไม่จับคู่)
     * @return array{matched_results:int, matched_cases:int, by_method:array<string,int>, hn_mismatch:int, unmatched_results:int, pending_cases:int, superseded:int}
     */
    public function run(?int $repFileId = null): array
    {
        $scope = $repFileId !== null ? ' AND r.rep_file_id = ' . (int) $repFileId : '';
        $byMethod = ['seq_hn' => 0, 'tran' => 0, 'pid_time' => 0, 'pid_date' => 0];
        $versioned = repVersion::ready($this->conn);
        $superseded = 0;

        $this->conn->beginTransaction();
        try {
            // 1) SEQ NO = vn + HN ตรงกัน
            $byMethod['seq_hn'] = $this->affect(
                "UPDATE insure_claim_result r JOIN insure_claim_case c ON c.vn = r.seq_no AND c.hn = r.hn
                 SET r.case_id = c.id WHERE r.case_id IS NULL AND r.seq_no <> '' {$scope}"
            );
            $this->affect(
                "UPDATE insure_claim_case c JOIN insure_claim_result r ON r.case_id = c.id AND r.seq_no = c.vn AND r.hn = c.hn
                 SET c.match_method = 'seq_hn' WHERE c.match_method = ''"
            );

            // 2.5) TRAN_ID เดียวกับผลที่จับคู่แล้ว (รอบส่งใหม่) — เฉพาะ TRAN_ID ที่ชี้เคสเดียว
            $byMethod['tran'] = $this->affect(
                "UPDATE insure_claim_result r
                 JOIN (SELECT tran_id, MIN(case_id) AS cid FROM insure_claim_result
                       WHERE case_id IS NOT NULL AND tran_id <> '' GROUP BY tran_id HAVING COUNT(DISTINCT case_id) = 1) t ON t.tran_id = r.tran_id
                 SET r.case_id = t.cid WHERE r.case_id IS NULL {$scope}"
            );

            // 3) เลขบัตร + วันที่ + เวลา (ถึงนาที) — เฉพาะที่ยังไม่จับคู่ และได้เคสเดียว
            $byMethod['pid_time'] = $this->affect(
                "UPDATE insure_claim_result r
                 JOIN (SELECT r2.id AS rid, MIN(c.id) AS cid, COUNT(*) AS n
                       FROM insure_claim_result r2
                       JOIN insure_claim_case c ON c.pid_hash = r2.pid_hash
                            AND DATE_FORMAT(c.service_dt, '%Y-%m-%d %H:%i') = DATE_FORMAT(r2.service_dt, '%Y-%m-%d %H:%i')
                       WHERE r2.case_id IS NULL AND r2.pid_hash <> '' AND c.pid_hash <> '' AND r2.service_dt IS NOT NULL
                       GROUP BY r2.id HAVING COUNT(*) = 1) m ON m.rid = r.id
                 SET r.case_id = m.cid WHERE r.case_id IS NULL {$scope}"
            );
            $this->affect(
                "UPDATE insure_claim_case c JOIN insure_claim_result r ON r.case_id = c.id SET c.match_method = 'pid_time' WHERE c.match_method = ''"
            );

            // 4) เลขบัตร + วันที่ (เฉพาะที่ยังไม่จับคู่ และได้เคสเดียว)
            $byMethod['pid_date'] = $this->affect(
                "UPDATE insure_claim_result r
                 JOIN (SELECT r2.id AS rid, MIN(c.id) AS cid, COUNT(*) AS n
                       FROM insure_claim_result r2 JOIN insure_claim_case c ON c.pid_hash = r2.pid_hash AND DATE(c.service_dt) = DATE(r2.service_dt)
                       WHERE r2.case_id IS NULL AND r2.pid_hash <> '' AND c.pid_hash <> ''
                       GROUP BY r2.id HAVING COUNT(*) = 1) m ON m.rid = r.id
                 SET r.case_id = m.cid WHERE r.case_id IS NULL {$scope}"
            );
            $this->affect(
                "UPDATE insure_claim_case c JOIN insure_claim_result r ON r.case_id = c.id SET c.match_method = 'pid_date' WHERE c.match_method = ''"
            );

            // ผลเดิมของ TRAN_ID ที่ส่งใหม่แล้ว → superseded_by (ไม่นับในยอด/สถานะ)
            if ($versioned) {
                $superseded = repVersion::recompute($this->conn);
            }

            // เคสชี้ที่ผลปัจจุบันที่ใหม่สุด + คัดลอกสถานะ
            $latest = $versioned
                ? "SELECT r.case_id, SUBSTRING_INDEX(GROUP_CONCAT(r.id ORDER BY " . repVersion::newestFirst() . "), ',', 1) AS last_id
                   FROM insure_claim_result r JOIN insure_rep_file f ON f.id = r.rep_file_id
                   WHERE r.case_id IS NOT NULL AND r.superseded_by IS NULL GROUP BY r.case_id"
                : 'SELECT case_id, MAX(id) AS last_id FROM insure_claim_result WHERE case_id IS NOT NULL GROUP BY case_id';
            $matchedCases = $this->affect(
                "UPDATE insure_claim_case c
                 JOIN ({$latest}) l ON l.case_id = c.id
                 JOIN insure_claim_result r ON r.id = l.last_id
                 SET c.result_id = r.id, c.status = r.status, c.matched_at = COALESCE(c.matched_at, NOW())
                 WHERE c.result_id IS NULL OR c.result_id <> r.id OR c.status <> r.status"
            );
            $this->conn->commit();
        } catch (Throwable $e) {
            if ($this->conn->inTransaction()) {
                $this->conn->rollBack();
            }
            throw $e;
        }

        $mismatch = (int) $this->conn->query(
            "SELECT COUNT(*) FROM insure_claim_result r JOIN insure_claim_case c ON c.vn = r.seq_no AND c.hn <> r.hn WHERE r.case_id IS NULL AND r.seq_no <> ''"
        )->fetchColumn();
        $unmatched = (int) $this->conn->query('SELECT COUNT(*) FROM insure_claim_result WHERE case_id IS NULL')->fetchColumn();
        $pending = (int) $this->conn->query("SELECT COUNT(*) FROM insure_claim_case WHERE status = 'pending'")->fetchColumn();

        return [
            'matched_results'   => $byMethod['seq_hn'] + $byMethod['tran'] + $byMethod['pid_time'] + $byMethod['pid_date'],
            'matched_cases'     => $matchedCases,
            'by_method'         => $byMethod,
            'hn_mismatch'       => $mismatch,
            'unmatched_results' => $unmatched,
            'pending_cases'     => $pending,
            'superseded'        => $superseded,
        ];
    }
}
