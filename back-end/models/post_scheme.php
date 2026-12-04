<?php

require_once __DIR__ . '/../his/HisRepository.php';

/**
 * ตั้งค่าสิทธิการรักษา: ดึง pttype จาก HOSxP, จับคู่เป็นสิทธิหลัก/ย่อย, แก้รายการสิทธิ
 * "ใครเป็นคนทำ" ($actor) มาจาก JWT ที่ controller ยืนยันแล้วเท่านั้น
 */
class postSchemeData
{
    /**
     * hipdata_code ของ HOSxP → สิทธิหลักในระบบนี้ (ใช้เดาครั้งแรกเท่านั้น แอดมินต้องยืนยัน)
     * ตรวจกับ HOSxP จริงของ รพ. แล้ว (19 พ.ย. 2569): UCS/SSS/SSI/OFC/LGO/BKK/FWF ตรงกับสิทธิที่ระบบรู้จัก
     * ส่วน BMT, NRH, OTH, PVT, STP และรหัสว่าง ไม่เดา — ให้แอดมินตัดสินเอง
     */
    private const HIPDATA_GUESS = [
        'UCS' => 'UCS', 'WEL' => 'WEL', 'SSS' => 'SSS', 'SSI' => 'SSS',
        'OFC' => 'OFC', 'LGO' => 'LGO', 'BKK' => 'BKK', 'FWF' => 'FWF',
    ];

    private PDO $conn;
    private HisRepository $his;
    private postInsureData $audit;

    public function __construct(PDO $conn, HisRepository $his, postInsureData $audit)
    {
        $this->conn  = $conn;
        $this->his   = $his;
        $this->audit = $audit;
    }

    /** เดาสิทธิหลักจาก hipdata_code ของ HOSxP (ว่าง = เดาไม่ได้) — ไม่เดาจากชื่อสิทธิ เพราะชื่อที่มีคำว่า "ต่างด้าว" รวมสิทธิเงินสดด้วย */
    public static function guessMain(string $hipdata, string $name = ''): string
    {
        return self::HIPDATA_GUESS[strtoupper(trim($hipdata))] ?? '';
    }

    /**
     * ดึงรายการสิทธิจาก HOSxP เข้า insure_cfg_pttype_map
     * - pttype ใหม่: เดาสิทธิหลัก (map_status = guess ถ้าเดาได้ ไม่งั้น unmapped) · track เริ่มต้น = เฉพาะ UCS
     * - pttype เดิม: อัปเดตเฉพาะข้อมูลฝั่ง HOSxP (ชื่อ, hipdata, จำนวน visit) ห้ามแตะการจับคู่ที่แอดมินตั้งไว้
     */
    public function postPttypeSync(string $actor, string $ip): array
    {
        try {
            $list = $this->his->getPttypeList(90);
        } catch (PDOException $e) {
            error_log('VC-Insure pttype sync: HIS unavailable: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เชื่อมต่อ HOSxP ไม่ได้ในขณะนี้ (ตรวจการตั้งค่า HOSXP_DB_* และสิทธิ SELECT ของผู้ใช้)'];
        }

        try {
            $exists = array_flip($this->conn->query('SELECT pttype FROM insure_cfg_pttype_map')->fetchAll(PDO::FETCH_COLUMN));
            $ins = $this->conn->prepare(
                'INSERT INTO insure_cfg_pttype_map
                   (pttype, his_name, his_hipdata_code, his_isuse, visit_count_90d, scheme_main, track, map_status, first_seen_at, last_seen_at)
                 VALUES (:p, :n, :h, :i, :v, :m, :t, :s, NOW(), NOW())'
            );
            $upd = $this->conn->prepare(
                'UPDATE insure_cfg_pttype_map
                 SET his_name = :n, his_hipdata_code = :h, his_isuse = :i, visit_count_90d = :v, last_seen_at = NOW()
                 WHERE pttype = :p'
            );

            $new = 0;
            $this->conn->beginTransaction();
            foreach ($list as $r) {
                $pttype = mb_substr($r['pttype'], 0, 20);
                $name   = mb_substr($r['name'], 0, 255);
                $hip    = mb_substr($r['hipdata_code'], 0, 20);
                if (isset($exists[$pttype])) {
                    $upd->execute(['p' => $pttype, 'n' => $name, 'h' => $hip, 'i' => $r['isuse'], 'v' => $r['visit_count']]);
                    continue;
                }
                $main = self::guessMain($hip, $name);
                $ins->execute([
                    'p' => $pttype, 'n' => $name, 'h' => $hip, 'i' => $r['isuse'], 'v' => $r['visit_count'],
                    'm' => $main, 't' => $main === 'UCS' ? 1 : 0, 's' => $main === '' ? 'unmapped' : 'guess',
                ]);
                $new++;
            }
            $this->conn->commit();

            $this->audit->audit($actor, 'pttype_sync', '', ['total' => count($list), 'new' => $new], $ip);
            return ['success' => true, 'data' => ['total' => count($list), 'new' => $new],
                    'message' => "ดึงจาก HOSxP แล้ว {$new} สิทธิใหม่ (ทั้งหมด " . count($list) . ' สิทธิ)'];
        } catch (PDOException $e) {
            if ($this->conn->inTransaction()) {
                $this->conn->rollBack();
            }
            error_log('VC-Insure pttype sync failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'บันทึกรายการสิทธิไม่สำเร็จ กรุณาลองใหม่'];
        }
    }

    /** สิทธิหลัก (และย่อยถ้ามี) นี้มีในรายการสิทธิของระบบไหม */
    private function schemeExists(string $main, string $sub): bool
    {
        $q = $this->conn->prepare('SELECT 1 FROM insure_mas_scheme WHERE scheme_main = :m AND scheme_sub = :s');
        $q->execute(['m' => $main, 's' => $sub]);
        return (bool) $q->fetchColumn();
    }

    /**
     * แอดมินจับคู่ pttype → สิทธิหลัก/ย่อย และเลือกว่าจะติดตามการเบิกสิทธินี้หรือไม่
     * บันทึกแล้วถือว่า "ยืนยัน" (confirmed) · ไม่เลือกสิทธิหลัก = กลับเป็น unmapped
     */
    public function postPttypeSave($input, string $actor, string $ip): array
    {
        $pttype = isset($input['pttype']) ? trim((string) $input['pttype']) : '';
        $main   = isset($input['scheme_main']) ? strtoupper(trim((string) $input['scheme_main'])) : '';
        $sub    = isset($input['scheme_sub']) ? trim((string) $input['scheme_sub']) : '';
        $track  = !empty($input['track']);
        $rule   = isset($input['deadline_rule']) ? trim((string) $input['deadline_rule']) : '';
        // สถานะการใช้งาน: auto = ตาม HOSxP · inactive = เลิกใช้ · active = ยังใช้อยู่ (ไม่ส่งมา = ไม่เปลี่ยน)
        $usage  = isset($input['usage']) ? (string) $input['usage'] : null;
        if ($usage !== null && !in_array($usage, ['auto', 'inactive', 'active'], true)) {
            return ['success' => false, 'message' => 'สถานะการใช้งานไม่ถูกต้อง'];
        }
        if ($usage === 'inactive') {
            $track = false; // สิทธิที่เลิกใช้ไม่ต้องติดตามการเบิก
        }

        if ($pttype === '') {
            return ['success' => false, 'message' => 'ไม่พบรหัสสิทธิ'];
        }
        if (mb_strlen($rule) > 255) {
            return ['success' => false, 'message' => 'กำหนดการส่งยาวเกินไป (ไม่เกิน 255 ตัวอักษร)'];
        }
        if ($main === '' && ($sub !== '' || $track)) {
            return ['success' => false, 'message' => 'ต้องเลือกสิทธิหลักก่อนจึงจะตั้งสิทธิย่อยหรือติดตามได้'];
        }

        try {
            if ($main !== '') {
                if (!$this->schemeExists($main, '')) {
                    return ['success' => false, 'message' => 'ไม่พบสิทธิหลักนี้ในรายการสิทธิ'];
                }
                if ($sub !== '' && !$this->schemeExists($main, $sub)) {
                    return ['success' => false, 'message' => 'ไม่พบสิทธิย่อยนี้ในรายการสิทธิ (เพิ่มในรายการสิทธิก่อน)'];
                }
            }

            $cur = $this->conn->prepare('SELECT scheme_main, scheme_sub, track, inactive_override, map_status FROM insure_cfg_pttype_map WHERE pttype = :p');
            $cur->execute(['p' => $pttype]);
            $before = $cur->fetch();
            if (!$before) {
                return ['success' => false, 'message' => 'ไม่พบสิทธินี้ (ให้กด "ดึงสิทธิจาก HOSxP" ก่อน)'];
            }

            $upd = $this->conn->prepare(
                'UPDATE insure_cfg_pttype_map
                 SET scheme_main = :m, scheme_sub = :s, track = :t, deadline_rule = :r, map_status = :st,
                     mapped_by = :u, mapped_at = NOW()
                 WHERE pttype = :p'
            );
            $upd->execute([
                'm' => $main, 's' => $sub, 't' => $track ? 1 : 0, 'r' => $rule,
                'st' => $main === '' ? 'unmapped' : 'confirmed', 'u' => $actor, 'p' => $pttype,
            ]);
            if ($usage !== null) {
                $ov = $usage === 'inactive' ? 1 : ($usage === 'active' ? 0 : null);
                $this->conn->prepare('UPDATE insure_cfg_pttype_map SET inactive_override = :o WHERE pttype = :p')->execute(['o' => $ov, 'p' => $pttype]);
            }

            $this->audit->audit($actor, 'pttype_map', $pttype, [
                'from' => $before['scheme_main'] . ($before['scheme_sub'] !== '' ? '/' . $before['scheme_sub'] : ''),
                'to'   => $main . ($sub !== '' ? '/' . $sub : ''),
                'track_from' => (bool) $before['track'], 'track_to' => $track,
                'usage_from' => $before['inactive_override'] === null ? 'auto' : ((int) $before['inactive_override'] === 1 ? 'inactive' : 'active'),
                'usage_to' => $usage,
            ], $ip);
            return ['success' => true, 'message' => 'บันทึกการจับคู่เรียบร้อย'];
        } catch (PDOException $e) {
            error_log('VC-Insure pttype save failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'บันทึกไม่สำเร็จ กรุณาลองใหม่'];
        }
    }

    /** เพิ่ม/แก้สิทธิหลักหรือสิทธิย่อยในรายการสิทธิของระบบ (sub ว่าง = สิทธิหลัก) */
    public function postSchemeSave($input, string $actor, string $ip): array
    {
        $main = isset($input['scheme_main']) ? strtoupper(trim((string) $input['scheme_main'])) : '';
        $sub  = isset($input['scheme_sub']) ? trim((string) $input['scheme_sub']) : '';
        $name = isset($input['name']) ? trim((string) $input['name']) : '';
        $payer = isset($input['payer']) ? trim((string) $input['payer']) : '';
        $rule  = isset($input['deadline_rule_default']) ? trim((string) $input['deadline_rule_default']) : '';

        if (!preg_match('/^[A-Z0-9]{2,10}$/', $main)) {
            return ['success' => false, 'message' => 'รหัสสิทธิหลักต้องเป็นตัวอักษรอังกฤษพิมพ์ใหญ่/ตัวเลข ยาว 2–10 ตัว (เช่น UCS)'];
        }
        if (!preg_match('/^[A-Za-z0-9_-]{0,30}$/', $sub)) {
            return ['success' => false, 'message' => 'รหัสสิทธิย่อยต้องเป็นตัวอักษรอังกฤษ ตัวเลข _ - ยาวไม่เกิน 30 ตัว'];
        }
        if ($name === '' || mb_strlen($name) > 200 || mb_strlen($payer) > 100 || mb_strlen($rule) > 255) {
            return ['success' => false, 'message' => 'กรุณากรอกชื่อสิทธิ (ไม่เกิน 200 ตัวอักษร) และตรวจความยาวช่องอื่น'];
        }

        try {
            if ($sub !== '' && !$this->schemeExists($main, '')) {
                return ['success' => false, 'message' => 'ต้องมีสิทธิหลักนี้ก่อนจึงจะเพิ่มสิทธิย่อยได้'];
            }
            $exists = $this->schemeExists($main, $sub);
            $up = $this->conn->prepare(
                'INSERT INTO insure_mas_scheme (scheme_main, scheme_sub, name, payer, deadline_rule_default, updated_by)
                 VALUES (:m, :s, :n, :p, :r, :u)
                 ON DUPLICATE KEY UPDATE name = VALUES(name), payer = VALUES(payer),
                                         deadline_rule_default = VALUES(deadline_rule_default), updated_by = VALUES(updated_by)'
            );
            $up->execute(['m' => $main, 's' => $sub, 'n' => $name, 'p' => $payer, 'r' => $rule, 'u' => $actor]);
            $this->audit->audit($actor, $exists ? 'scheme_update' : 'scheme_create', $main . ($sub !== '' ? '/' . $sub : ''), null, $ip);
            return ['success' => true, 'message' => 'บันทึกเรียบร้อย'];
        } catch (PDOException $e) {
            error_log('VC-Insure scheme save failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'บันทึกไม่สำเร็จ กรุณาลองใหม่'];
        }
    }
}
