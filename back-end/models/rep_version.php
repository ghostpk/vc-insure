<?php

/**
 * ผล REP หลายครั้งของเรื่องเดียวกัน (แก้แล้วส่งใหม่ / อุทธรณ์) — TRAN_ID เดียวกันแต่ได้เลข REP ใหม่
 *
 *  - ภายใน TRAN_ID เดียวกัน ผลที่ "ใหม่สุด" คือผลปัจจุบัน (superseded_by = NULL)
 *    ผลก่อนหน้าทุกใบชี้ไปที่ผลปัจจุบัน (superseded_by = id ของผลปัจจุบัน) และเก็บไว้เป็นประวัติ
 *  - ใหม่กว่า = วันส่งของไฟล์ REP (ไม่มี = วันที่อัปโหลด) → เลข REP (ยาวกว่า/มากกว่า) → id
 *    ไม่ใช้ลำดับที่อัปโหลดอย่างเดียว เพราะอัปโหลดไฟล์เก่าย้อนหลังได้
 *  - ยอดเงิน/สถานะเคส/หน้าปัญหา REP นับเฉพาะผลปัจจุบัน — ผล TRAN_ID ต่างกันของเคสเดียวกัน (เบิกคนละรายการ) ยังนับทุกใบ
 *
 * ต้องรัน migration 013 ก่อน — ยังไม่รันก็ทำงานแบบเดิม (นับทุกผล) ไม่ทำให้ระบบล้ม
 */
class repVersion
{
    /** @var array<int,bool> ผลการตรวจคอลัมน์ต่อการเชื่อมต่อ */
    private static array $ready = [];

    /** มีคอลัมน์ superseded_by (migration 013) แล้วหรือยัง */
    public static function ready(PDO $conn): bool
    {
        $k = spl_object_id($conn);
        if (!isset(self::$ready[$k])) {
            try {
                $conn->query('SELECT superseded_by FROM insure_claim_result LIMIT 0');
                self::$ready[$k] = true;
            } catch (PDOException $e) {
                self::$ready[$k] = false;
            }
        }
        return self::$ready[$k];
    }

    /** เงื่อนไข "เฉพาะผลปัจจุบัน" ต่อท้าย WHERE (ขึ้นต้นด้วย AND) — ยังไม่รัน migration = ว่าง */
    public static function currentOnly(PDO $conn, string $alias = ''): string
    {
        if (!self::ready($conn)) {
            return '';
        }
        return ' AND ' . ($alias !== '' ? $alias . '.' : '') . 'superseded_by IS NULL';
    }

    /** ลำดับ "ใหม่สุดก่อน" สำหรับ ORDER BY (ต้อง join insure_rep_file เป็น $f) — ไม่ CAST เลข REP (strict mode ของ UPDATE จะ error) */
    public static function newestFirst(string $r = 'r', string $f = 'f'): string
    {
        return "COALESCE({$f}.send_date, DATE({$f}.uploaded_at)) DESC, LENGTH({$r}.rep_no) DESC, {$r}.rep_no DESC, {$r}.id DESC";
    }

    /**
     * คำนวณ superseded_by ใหม่ทั้งหมด (เฉพาะ TRAN_ID ที่มีมากกว่า 1 ผล) — คืนจำนวนแถวที่เปลี่ยน
     * เรียกภายใน transaction ของผู้เรียกได้
     */
    public static function recompute(PDO $conn): int
    {
        if (!self::ready($conn)) {
            return 0;
        }
        $rows = $conn->query(
            "SELECT r.id, r.tran_id, r.rep_no, r.superseded_by, COALESCE(f.send_date, DATE(f.uploaded_at)) AS sd
             FROM insure_claim_result r JOIN insure_rep_file f ON f.id = r.rep_file_id
             WHERE r.superseded_by IS NOT NULL
                OR r.tran_id IN (SELECT d.tran_id FROM (SELECT tran_id FROM insure_claim_result WHERE tran_id <> '' GROUP BY tran_id HAVING COUNT(*) > 1) d)"
        )->fetchAll(PDO::FETCH_ASSOC);

        $groups = [];
        foreach ($rows as $r) {
            $groups[(string) $r['tran_id']][] = $r;
        }
        $want = [];   // id => superseded_by ที่ควรเป็น
        $have = [];   // id => ค่าปัจจุบัน
        foreach ($groups as $tran => $list) {
            usort($list, [self::class, 'compareNewest']);
            $head = (int) $list[0]['id'];
            foreach ($list as $i => $r) {
                $id = (int) $r['id'];
                $have[$id] = $r['superseded_by'] === null ? null : (int) $r['superseded_by'];
                $want[$id] = ($tran === '' || $i === 0) ? null : $head;
            }
        }
        $upd = $conn->prepare('UPDATE insure_claim_result SET superseded_by = :s WHERE id = :id');
        $n = 0;
        foreach ($want as $id => $s) {
            if ($have[$id] !== $s) {
                $upd->execute(['s' => $s, 'id' => $id]);
                $n++;
            }
        }
        return $n;
    }

    /** เรียง "ใหม่สุดก่อน" แบบเดียวกับ newestFirst() */
    public static function compareNewest(array $a, array $b): int
    {
        $c = strcmp((string) ($b['sd'] ?? ''), (string) ($a['sd'] ?? ''));
        if ($c !== 0) {
            return $c;
        }
        $ra = (string) $a['rep_no'];
        $rb = (string) $b['rep_no'];
        if (strlen($ra) !== strlen($rb)) {
            return strlen($rb) <=> strlen($ra);
        }
        $c = strcmp($rb, $ra);
        return $c !== 0 ? $c : ((int) $b['id'] <=> (int) $a['id']);
    }
}
