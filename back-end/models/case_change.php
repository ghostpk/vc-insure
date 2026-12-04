<?php

/**
 * ธงเตือน "ข้อมูลเปลี่ยนหลังส่งเบิก" (ตาราง insure_claim_case_change, migration 011)
 *
 * ตัวดึงจาก HOSxP (models/sync_his.php) เขียนแถวเมื่อเคสที่มีผล REP แล้วถูกแก้ใน HOSxP ภายหลัง — ที่นี่เป็นฝั่งอ่านสรุปและ "รับทราบ"
 * เคสที่มีแถวยังไม่รับทราบ (ack_at IS NULL) = ต้องตรวจว่าที่ส่งไปแล้วกับข้อมูลใหม่ตรงกันไหม (ต้องแก้ส่งใหม่/อุทธรณ์หรือไม่)
 *
 * ข้อจำกัด: ระบบรู้เวลาที่ "ตรวจพบ" (รอบดึง) ไม่ใช่เวลาที่แก้จริงใน HOSxP — ถ้าไม่ได้ตั้งดึงอัตโนมัติ การแก้ที่เกิดก่อนส่งแต่เพิ่งถูกดึงหลังมี REP
 * ก็จะถูกเตือนด้วย (รับทราบแล้วธงหาย)
 */
class caseChangeData
{
    /** รหัสกลุ่มข้อมูลที่เปลี่ยน → ข้อความไทย (หน้าจอใช้ชุดเดียวกัน) */
    public const FIELDS = [
        'income'  => 'ค่าใช้จ่ายรวม',
        'pay'     => 'ยอดเบิกกับสิทธิ/จ่ายเอง',
        'pdx'     => 'รหัสโรค',
        'scheme'  => 'สิทธิ (pttype)',
        'authen'  => 'รหัสปิดสิทธิ/โครงการ',
        'hosp'    => 'หน่วยบริการ',
        'cid'     => 'เลขบัตร',
        'patient' => 'HN/เพศ/อายุ',
        'items'   => 'รายการค่าใช้จ่าย/รายการพิเศษ',
    ];

    private PDO $conn;
    private postInsureData $audit;

    public function __construct(PDO $conn, postInsureData $audit)
    {
        $this->conn = $conn;
        $this->audit = $audit;
    }

    /**
     * สรุปเคสที่ถูกแก้หลังส่งและยังไม่รับทราบ (ยอดรวมเท่านั้น ไม่มีข้อมูลระบุตัวผู้ป่วย)
     *
     * @return array{success:bool, message?:string, data?:array<string,mixed>}
     */
    public function summary(): array
    {
        try {
            $r = $this->conn->query(
                "SELECT COUNT(DISTINCT case_id) AS cases, COUNT(*) AS changes, MAX(changed_at) AS last_changed,
                        COALESCE(SUM(pay_fund_new - pay_fund_old), 0) AS pay_fund_delta
                 FROM insure_claim_case_change WHERE ack_at IS NULL"
            )->fetch() ?: [];
            return ['success' => true, 'data' => [
                'cases' => (int) ($r['cases'] ?? 0), 'changes' => (int) ($r['changes'] ?? 0),
                'last_changed' => $r['last_changed'] ?? null, 'pay_fund_delta' => round((float) ($r['pay_fund_delta'] ?? 0), 2),
            ]];
        } catch (PDOException $e) {
            error_log('VC-Insure case_changes failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'อ่านสรุปเคสที่แก้หลังส่งไม่สำเร็จ (ตรวจว่ารัน migration 011 แล้ว)'];
        }
    }

    /**
     * รับทราบการเปลี่ยนแปลงทั้งหมดที่ยังค้างของเคสนี้ (ธงหาย) — บันทึกผู้กดและหมายเหตุ
     *
     * @param array<string,mixed> $input { id: เคส, note?: หมายเหตุ ≤ 200 ตัวอักษร }
     */
    public function ack(array $input, string $actor, string $ip): array
    {
        $id = (int) ($input['id'] ?? 0);
        $note = trim((string) ($input['note'] ?? ''));
        if ($id <= 0) {
            return ['success' => false, 'message' => 'ไม่ได้ระบุเคส'];
        }
        if (mb_strlen($note) > 200) {
            return ['success' => false, 'message' => 'หมายเหตุยาวเกิน 200 ตัวอักษร'];
        }
        try {
            $st = $this->conn->prepare(
                'UPDATE insure_claim_case_change SET ack_by = :u, ack_at = NOW(), ack_note = :n WHERE case_id = :id AND ack_at IS NULL'
            );
            $st->execute(['u' => mb_substr($actor, 0, 50), 'n' => $note, 'id' => $id]);
            $n = $st->rowCount();
        } catch (PDOException $e) {
            error_log('VC-Insure case_change_ack failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'บันทึกการรับทราบไม่สำเร็จ (ตรวจว่ารัน migration 011 แล้ว)'];
        }
        if ($n === 0) {
            return ['success' => false, 'message' => 'เคสนี้ไม่มีรายการที่รอรับทราบ'];
        }
        $this->audit->audit($actor, 'case_change_ack', 'case:' . $id, ['changes' => $n, 'note' => $note], $ip);
        return ['success' => true, 'message' => 'รับทราบแล้ว', 'data' => ['acked' => $n]];
    }
}
