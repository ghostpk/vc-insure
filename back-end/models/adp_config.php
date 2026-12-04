<?php

/**
 * ตั้งค่า "รายการพิเศษ (ADP)" ของ รพ. — รหัสรายการ (icode) ใน HOSxP ที่ผูกกับกองทุนเฉพาะ (ตาราง insure_cfg_adp_item)
 * ตัวดึงเคสจาก HOSxP อ่านจากตารางนี้เพื่อติดธง (adp_flags) · แก้ได้ที่หน้าเว็บ ไม่ต้องแก้ .env
 */
class adpConfigData
{
    /** flag → ความหมาย (กองทุนที่เกี่ยวข้อง) — ชุดนี้ถูกอ้างในกฎ models/fund_rules.php จึงเพิ่มชื่อ flag ใหม่ได้ต่อเมื่อมีกฎรองรับ */
    public const FLAGS = [
        'DRUG_DELIVERY' => 'ส่งยาถึงบ้าน (HC14 DRUG_DELIVERY)',
        'TELEMED'       => 'บริการสาธารณสุขทางไกล (HC15 TELEMED)',
        'SPECC'         => 'LAB นอกหน่วยบริการ (SPECC)',
        'HC_HIGH_COST'  => 'ค่าใช้จ่ายสูง / ยาบัญชี จ(2) (HC)',
        'INST'          => 'อวัยวะเทียม / อุปกรณ์การแพทย์ (INST)',
        'HERB'          => 'ยาสมุนไพรในบัญชียาหลัก (HERB)',
    ];

    /** ค่าตั้งต้นเมื่ออ่านตารางไม่ได้ (ยังไม่ได้รัน migration 009) — ตรงกับ seed */
    public const DEFAULTS = ['3034119' => 'DRUG_DELIVERY', '3032990' => 'TELEMED', '3034580' => 'SPECC'];

    private PDO $conn;
    private HisRepository $his;
    private postInsureData $audit;

    public function __construct(PDO $conn, HisRepository $his, postInsureData $audit)
    {
        $this->conn  = $conn;
        $this->his   = $his;
        $this->audit = $audit;
    }

    /**
     * icode (ที่เปิดใช้) → flag — ตัวดึงเคสใช้ · อ่านตารางไม่ได้ = ใช้ค่าตั้งต้น
     *
     * @return array<string,string>
     */
    public static function activeMap(PDO $conn): array
    {
        try {
            $map = [];
            foreach ($conn->query('SELECT icode, flag FROM insure_cfg_adp_item WHERE active = 1')->fetchAll() as $r) {
                if (isset(self::FLAGS[$r['flag']])) {
                    $map[trim((string) $r['icode'])] = (string) $r['flag'];
                }
            }
            return $map;
        } catch (PDOException $e) {
            error_log('VC-Insure adp map failed (ใช้ค่าตั้งต้น): ' . $e->getMessage());
            return self::DEFAULTS;
        }
    }

    /** @return array{success:bool, data?:array<string,mixed>, message?:string} */
    public function getItems(): array
    {
        try {
            $rows = $this->conn->query('SELECT id, flag, icode, note, active, updated_by, updated_at FROM insure_cfg_adp_item ORDER BY flag, icode')->fetchAll();
        } catch (PDOException $e) {
            error_log('VC-Insure getItems(adp) failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'อ่านการตั้งค่าไม่สำเร็จ (ตรวจว่ารัน migration 009 แล้ว)'];
        }
        $names = [];
        $hisOk = true;
        try {
            $names = $this->his->getItemNames(array_column($rows, 'icode'));
        } catch (PDOException $e) {
            error_log('VC-Insure adp item names failed: ' . $e->getMessage());
            $hisOk = false;
        }
        foreach ($rows as &$r) {
            $r['id'] = (int) $r['id'];
            $r['active'] = (int) $r['active'] === 1;
            $r['his_name'] = $names[trim((string) $r['icode'])] ?? null;
        }
        unset($r);
        $flags = [];
        foreach (self::FLAGS as $k => $v) {
            $flags[] = ['flag' => $k, 'label' => $v];
        }
        return ['success' => true, 'data' => ['items' => $rows, 'flags' => $flags, 'his_ok' => $hisOk]];
    }

    /** ตรวจชื่อรายการใน HOSxP ก่อนบันทึก (ไม่พบ = บันทึกได้แต่เตือน) */
    public function lookup($icode): array
    {
        $icode = trim((string) $icode);
        if (!preg_match('/^[A-Za-z0-9]{1,7}$/', $icode)) {
            return ['success' => false, 'message' => 'รหัสรายการต้องเป็นตัวอักษร/ตัวเลข 1–7 ตัว'];
        }
        try {
            $n = $this->his->getItemNames([$icode]);
        } catch (PDOException $e) {
            error_log('VC-Insure adp lookup failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เชื่อมต่อ HOSxP ไม่ได้ในขณะนี้'];
        }
        return ['success' => true, 'data' => ['icode' => $icode, 'name' => $n[$icode] ?? null]];
    }

    /**
     * เพิ่ม/แก้ไข 1 รายการ — input: { id?, flag, icode, note?, active? }
     *
     * @param array<string,mixed> $input
     */
    public function save(array $input, string $actor, string $ip): array
    {
        $id    = isset($input['id']) ? (int) $input['id'] : 0;
        $flag  = isset($input['flag']) ? (string) $input['flag'] : '';
        $icode = isset($input['icode']) ? trim((string) $input['icode']) : '';
        $note  = isset($input['note']) ? trim((string) $input['note']) : '';
        $active = !isset($input['active']) || !empty($input['active']) ? 1 : 0;

        if (!isset(self::FLAGS[$flag])) {
            return ['success' => false, 'message' => 'เลือกกลุ่มรายการไม่ถูกต้อง'];
        }
        if (!preg_match('/^[A-Za-z0-9]{1,7}$/', $icode)) {
            return ['success' => false, 'message' => 'รหัสรายการ (icode) ต้องเป็นตัวอักษร/ตัวเลข 1–7 ตัว'];
        }
        if (mb_strlen($note) > 200) {
            return ['success' => false, 'message' => 'หมายเหตุยาวเกิน 200 ตัวอักษร'];
        }

        try {
            $dup = $this->conn->prepare('SELECT id, flag FROM insure_cfg_adp_item WHERE icode = :c AND id <> :id');
            $dup->execute(['c' => $icode, 'id' => $id]);
            $d = $dup->fetch();
            if ($d) {
                return ['success' => false, 'message' => 'รหัสรายการ ' . $icode . ' ถูกใช้แล้วในกลุ่ม "' . (self::FLAGS[$d['flag']] ?? $d['flag']) . '" (1 รหัสผูกได้กลุ่มเดียว)'];
            }
            if ($id > 0) {
                $cur = $this->conn->prepare('SELECT flag, icode, active FROM insure_cfg_adp_item WHERE id = :id');
                $cur->execute(['id' => $id]);
                $before = $cur->fetch();
                if (!$before) {
                    return ['success' => false, 'message' => 'ไม่พบรายการนี้'];
                }
                $this->conn->prepare('UPDATE insure_cfg_adp_item SET flag = :f, icode = :c, note = :n, active = :a, updated_by = :u WHERE id = :id')
                    ->execute(['f' => $flag, 'c' => $icode, 'n' => $note, 'a' => $active, 'u' => mb_substr($actor, 0, 50), 'id' => $id]);
                $this->audit->audit($actor, 'adp_item_save', 'adp:' . $id, ['from' => $before, 'to' => ['flag' => $flag, 'icode' => $icode, 'active' => $active]], $ip);
            } else {
                $this->conn->prepare('INSERT INTO insure_cfg_adp_item (flag, icode, note, active, updated_by) VALUES (:f, :c, :n, :a, :u)')
                    ->execute(['f' => $flag, 'c' => $icode, 'n' => $note, 'a' => $active, 'u' => mb_substr($actor, 0, 50)]);
                $id = (int) $this->conn->lastInsertId();
                $this->audit->audit($actor, 'adp_item_save', 'adp:' . $id, ['new' => ['flag' => $flag, 'icode' => $icode, 'active' => $active]], $ip);
            }
        } catch (PDOException $e) {
            error_log('VC-Insure adp save failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'บันทึกไม่สำเร็จ กรุณาลองใหม่'];
        }
        return ['success' => true, 'data' => ['id' => $id]];
    }

    /** @param array<string,mixed> $input { id } */
    public function delete(array $input, string $actor, string $ip): array
    {
        $id = isset($input['id']) ? (int) $input['id'] : 0;
        try {
            $cur = $this->conn->prepare('SELECT flag, icode FROM insure_cfg_adp_item WHERE id = :id');
            $cur->execute(['id' => $id]);
            $before = $cur->fetch();
            if (!$before) {
                return ['success' => false, 'message' => 'ไม่พบรายการนี้'];
            }
            $this->conn->prepare('DELETE FROM insure_cfg_adp_item WHERE id = :id')->execute(['id' => $id]);
            $this->audit->audit($actor, 'adp_item_delete', 'adp:' . $id, $before, $ip);
        } catch (PDOException $e) {
            error_log('VC-Insure adp delete failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'ลบไม่สำเร็จ กรุณาลองใหม่'];
        }
        return ['success' => true, 'data' => null];
    }
}
