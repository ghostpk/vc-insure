<?php
require_once __DIR__ . '/HisRepository.php';

/**
 * HIS = HOSxP — อ่านอย่างเดียว ใช้ user ที่มีสิทธิ SELECT เท่านั้น
 * รองรับทั้ง PostgreSQL (driver 'pgsql' — HOSxP PostgreSQL edition ที่ รพ. ใช้ พอร์ต 5432) และ MySQL/MariaDB ('mysql')
 * ข้อแตกต่างที่ต้องระวัง: PostgreSQL แยกตัวพิมพ์เล็ก/ใหญ่ตอนเทียบข้อความ, คอลัมน์ char(n) เติมช่องว่างท้าย, ไวยากรณ์วันที่ต่างกัน
 *
 * ⚠ ชื่อตาราง/คอลัมน์ด้านล่างมาจากความรู้ทั่วไปของโครงสร้าง HOSxP ยังไม่ได้ยืนยันกับฐานจริงของ รพ.
 *   ก่อนใช้งานจริงให้ DESCRIBE opduser, pttype, ovst แล้วเทียบ (ดู doc/HIS-HOSXP-CHECKLIST.md)
 *   opduser.loginname / name / passweb / account_disable   pttype.pttype / name / hipdata_code / isuse   ovst.pttype / vstdate
 *
 * เปิดการเชื่อมต่อ "ตอนใช้จริงครั้งแรก" (lazy): request ที่ไม่แตะ HIS จะไม่เสียเวลารอ connect timeout
 * ถ้า HOSxP ดับ
 */
class HisRepositoryHosxp implements HisRepository
{
    /** @var callable */
    private $opener;
    private ?PDO $pdo = null;
    private string $driver;

    /**
     * @param callable $opener ฟังก์ชันเปิดการเชื่อมต่อ คืน PDO (โยน PDOException ถ้าต่อไม่ได้)
     * @param string   $driver 'pgsql' | 'mysql'
     */
    public function __construct(callable $opener, string $driver = 'mysql')
    {
        $this->opener = $opener;
        $this->driver = $driver === 'pgsql' ? 'pgsql' : 'mysql';
    }

    private function pdo(): PDO
    {
        if ($this->pdo === null) {
            $this->pdo = ($this->opener)();
        }
        return $this->pdo;
    }

    /** แถวผู้ใช้จาก opduser (SELECT * เพื่อไม่พังถ้าคอลัมน์บางตัวไม่มีในเวอร์ชันนี้) */
    private function fetchUserRow(string $username): ?array
    {
        $stmt = $this->pdo()->prepare('SELECT * FROM opduser WHERE LOWER(loginname) = LOWER(:u) LIMIT 1');
        $stmt->execute(['u' => $username]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function findUser(string $username): ?array
    {
        $stmt = $this->pdo()->prepare(
            'SELECT officer_id, officer_login_name, officer_name FROM officer WHERE LOWER(officer_login_name) = LOWER(:u) LIMIT 1'
        );
        $stmt->execute(['u' => $username]);
        $off = $stmt->fetch();
        if ($off) {
            return [
                'officer_id' => $off['officer_id'] !== null ? (int) $off['officer_id'] : null,
                'username'   => trim((string) $off['officer_login_name']),
                'name'       => trim((string) ($off['officer_name'] ?? '')),
            ];
        }
        $row = $this->fetchUserRow($username);
        if ($row === null) {
            return null;
        }
        return ['officer_id' => null, 'username' => trim((string) $row['loginname']), 'name' => trim((string) ($row['name'] ?? ''))];
    }

    public function searchUsers(string $term, int $limit = 30): array
    {
        $term = trim($term);
        if ($term === '') {
            return [];
        }
        $limit = max(1, min(100, $limit));
        $like  = '%' . str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], mb_strtolower($term)) . '%';
        $params = ['a' => $like, 'b' => $like];
        $byId = '';
        if (ctype_digit($term)) {
            $byId = ' OR o.officer_id = :c';
            $params['c'] = (int) $term;
        }
        // ค้นจากตาราง officer ของ HOSxP (เฉพาะที่มี officer_login_name) + เช็กสถานะปิดบัญชีจากทั้ง officer_active และ opduser.account_disable
        // ใน HOSxP 1 loginname อาจมีหลายแถวใน officer (เช่น แถวเก่าที่ปิดแล้ว + แถวใหม่) หรือ opduser ต่างตัวพิมพ์ → คัดให้เหลือ 1 แถวต่อ loginname (เลือกแถวที่เปิดใช้งานและ officer_id ล่าสุดก่อน)
        $fetchLimit = min(200, $limit * 4);
        $stmt = $this->pdo()->prepare(
            "SELECT o.officer_id, o.officer_login_name, o.officer_name, o.officer_active, u.account_disable
             FROM officer o
             LEFT JOIN opduser u ON LOWER(u.loginname) = LOWER(o.officer_login_name)
             WHERE COALESCE(TRIM(o.officer_login_name), '') <> ''
               AND (LOWER(o.officer_login_name) LIKE :a OR LOWER(o.officer_name) LIKE :b{$byId})
             ORDER BY
               CASE WHEN UPPER(TRIM(COALESCE(o.officer_active, 'Y'))) = 'N' OR UPPER(TRIM(COALESCE(u.account_disable, ''))) = 'Y' THEN 1 ELSE 0 END,
               o.officer_id DESC
             LIMIT {$fetchLimit}"
        );
        $stmt->execute($params);
        $seen = [];
        $out = [];
        foreach ($stmt->fetchAll() as $r) {
            $username = trim((string) ($r['officer_login_name'] ?? ''));
            if ($username === '') {
                continue;
            }
            $key = mb_strtolower($username);
            if (isset($seen[$key])) {
                continue;
            }
            $seen[$key] = true;
            $offInactive = isset($r['officer_active']) && strtoupper(trim((string) $r['officer_active'])) === 'N';
            $opdDisabled = isset($r['account_disable']) && strtoupper(trim((string) $r['account_disable'])) === 'Y';
            $out[] = [
                'officer_id' => $r['officer_id'] !== null ? (int) $r['officer_id'] : null,
                'username'   => $username,
                'name'       => trim((string) ($r['officer_name'] ?? '')),
                'disabled'   => $offInactive || $opdDisabled,
            ];
            if (count($out) >= $limit) {
                break;
            }
        }
        usort($out, static function (array $a, array $b): int {
            $cmp = strcasecmp($a['name'], $b['name']);
            return $cmp !== 0 ? $cmp : strcasecmp($a['username'], $b['username']);
        });
        return $out;
    }

    public function verifyUser(string $username, string $password): ?array
    {
        $row = $this->fetchUserRow($username);
        if ($row === null) {
            return null;
        }

        // บัญชีที่ถูกปิดใน HOSxP เข้าไม่ได้ (คอลัมน์ account_disable = 'Y')
        if (isset($row['account_disable']) && strtoupper(trim((string) $row['account_disable'])) === 'Y') {
            return null;
        }

        // คอลัมน์/วิธี hash ตั้งได้ใน .env เผื่อ HOSxP ของ รพ. ต่างจากค่าเริ่มต้น (passweb + md5)
        $col = (string) Config::get('HOSXP_AUTH_PASS_COLUMN', 'passweb');
        if (!preg_match('/^[a-z_]{1,40}$/', $col) || !array_key_exists($col, $row)) {
            error_log("VC-Insure: HOSxP opduser has no password column '{$col}' (ตรวจ HOSXP_AUTH_PASS_COLUMN)");
            return null;
        }
        $stored = (string) $row[$col];
        if ($stored === '') {
            return null;
        }

        $mode      = strtolower((string) Config::get('HOSXP_AUTH_HASH', 'md5'));
        $candidate = $mode === 'plain' ? $password : md5($password);
        if (!hash_equals(strtolower($stored), strtolower($candidate))) {
            return null;
        }
        return ['username' => (string) $row['loginname'], 'name' => trim((string) ($row['name'] ?? ''))];
    }

    /** ตรวจรูปแบบวันที่ + ตัดไม่ให้เกินวันนี้ (กัน visit ที่ vstdate ผิดปกติ) */
    private static function dateRange(string $from, string $to): array
    {
        $re = '/^\d{4}-\d{2}-\d{2}$/';
        if (!preg_match($re, $from) || !preg_match($re, $to)) {
            throw new InvalidArgumentException('รูปแบบวันที่ต้องเป็น YYYY-MM-DD');
        }
        $today = date('Y-m-d');
        return [$from, $to > $today ? $today : $to];
    }

    public function getOpdVisits(string $from, string $to, array $pttypes): array
    {
        [$from, $to] = self::dateRange($from, $to);
        $pttypes = array_values(array_unique(array_filter(array_map('trim', array_map('strval', $pttypes)), 'strlen')));
        if (!$pttypes || $from > $to) {
            return [];
        }
        $in = implode(',', array_fill(0, count($pttypes), '?'));
        // OPD = ไม่มี AN · ผูกสิทธิที่ใช้จริงของ visit นั้น (visit_pttype ตรงกับ ovst.pttype) เพื่อเอา Authen Code
        $sql = "SELECT o.vn, o.hn, o.vstdate, o.vsttime, o.pttype, o.hospmain, o.hospsub, o.main_dep AS dept, o.spclty,
                       s.pdx, s.dx0, s.dx1, s.dx2, s.dx3, s.dx4, s.dx5, s.sex, s.age_y, s.cid, s.income, s.uc_money, s.paid_money,
                       v.auth_code, v.claim_code, v.nhso_ucae_type_code AS ucae_code, v.project_code
                FROM ovst o
                LEFT JOIN vn_stat s ON s.vn = o.vn
                LEFT JOIN visit_pttype v ON v.vn = o.vn AND v.pttype = o.pttype
                WHERE o.vstdate BETWEEN ? AND ? AND o.pttype IN ({$in}) AND (o.an IS NULL OR TRIM(o.an) = '')
                ORDER BY o.vstdate, o.vsttime, o.vn";
        $stmt = $this->pdo()->prepare($sql);
        $stmt->execute(array_merge([$from, $to], $pttypes));
        $out = [];
        foreach ($stmt->fetchAll() as $r) {
            $pdx = trim((string) $r['pdx']);
            $dxs = [];
            foreach (['dx0', 'dx1', 'dx2', 'dx3', 'dx4', 'dx5'] as $dk) {
                $vdx = trim((string) ($r[$dk] ?? ''));
                if ($vdx !== '' && strcasecmp($vdx, $pdx) !== 0 && !in_array($vdx, $dxs, true)) {
                    $dxs[] = $vdx;
                }
            }
            $out[] = [
                'vn' => trim((string) $r['vn']), 'hn' => trim((string) $r['hn']),
                'vstdate' => (string) $r['vstdate'], 'vsttime' => substr((string) $r['vsttime'], 0, 8),
                'pttype' => trim((string) $r['pttype']), 'hospmain' => trim((string) $r['hospmain']), 'hospsub' => trim((string) $r['hospsub']),
                'dept' => trim((string) $r['dept']), 'spclty' => trim((string) $r['spclty']), 'pdx' => $pdx,
                'dx_other' => implode(',', $dxs),
                'sex' => trim((string) $r['sex']), 'age_y' => $r['age_y'] === null ? null : (int) $r['age_y'], 'cid' => preg_replace('/\D/', '', (string) $r['cid']),
                'income' => (float) $r['income'], 'uc_money' => (float) $r['uc_money'], 'paid_money' => (float) $r['paid_money'],
                'auth_code' => trim((string) $r['auth_code']), 'claim_code' => trim((string) $r['claim_code']),
                'ucae_code' => trim((string) $r['ucae_code']), 'project_code' => trim((string) $r['project_code']),
            ];
        }
        return $out;
    }

    public function getOpdCharges(string $from, string $to): array
    {
        [$from, $to] = self::dateRange($from, $to);
        if ($from > $to) {
            return [];
        }
        $stmt = $this->pdo()->prepare(
            "SELECT vn, income, SUM(sum_price) AS amount, COUNT(*) AS items
             FROM opitemrece
             WHERE vstdate BETWEEN ? AND ? AND (an IS NULL OR TRIM(an) = '')
             GROUP BY vn, income"
        );
        $stmt->execute([$from, $to]);
        $out = [];
        foreach ($stmt->fetchAll() as $r) {
            $out[trim((string) $r['vn'])][trim((string) $r['income'])] = ['amount' => round((float) $r['amount'], 2), 'items' => (int) $r['items']];
        }
        return $out;
    }

    public function getOpdPaySplit(string $from, string $to): array
    {
        [$from, $to] = self::dateRange($from, $to);
        if ($from > $to) {
            return [];
        }
        $stmt = $this->pdo()->prepare(
            "SELECT vn,
                    SUM(CASE WHEN TRIM(paidst) = '02' THEN sum_price ELSE 0 END) AS fund,
                    SUM(CASE WHEN TRIM(paidst) = '01' THEN sum_price ELSE 0 END) AS self_claimable,
                    SUM(CASE WHEN TRIM(paidst) = '03' THEN sum_price ELSE 0 END) AS self_other
             FROM opitemrece
             WHERE vstdate BETWEEN ? AND ? AND (an IS NULL OR TRIM(an) = '')
             GROUP BY vn"
        );
        $stmt->execute([$from, $to]);
        $out = [];
        foreach ($stmt->fetchAll() as $r) {
            $out[trim((string) $r['vn'])] = [
                'fund' => round((float) $r['fund'], 2),
                'self_claimable' => round((float) $r['self_claimable'], 2),
                'self_other' => round((float) $r['self_other'], 2),
            ];
        }
        return $out;
    }

    public function getOpdSpecialItems(string $from, string $to, array $icodes): array
    {
        [$from, $to] = self::dateRange($from, $to);
        $icodes = array_values(array_unique(array_filter(array_map('trim', array_map('strval', $icodes)), 'strlen')));
        if (!$icodes || $from > $to) {
            return [];
        }
        $in = implode(',', array_fill(0, count($icodes), '?'));
        // opitemrece ใหญ่ — คิวรี่ตามรหัสรายการช้า (~1.3 วินาที/วัน บน HOSxP จริง) จึงดึงทีละวัน ไม่ให้ชนเพดาน statement_timeout ต่อคำสั่ง
        $stmt = $this->pdo()->prepare(
            "SELECT DISTINCT vn, TRIM(icode) AS icode FROM opitemrece
             WHERE vstdate = ? AND (an IS NULL OR TRIM(an) = '') AND TRIM(icode) IN ({$in})"
        );
        $out = [];
        for ($d = new DateTime($from), $end = new DateTime($to); $d <= $end; $d->modify('+1 day')) {
            $stmt->execute(array_merge([$d->format('Y-m-d')], $icodes));
            foreach ($stmt->fetchAll() as $r) {
                $out[trim((string) $r['vn'])][] = (string) $r['icode'];
            }
        }
        return $out;
    }

    public function getItemNames(array $icodes): array
    {
        $icodes = array_values(array_unique(array_filter(array_map('trim', array_map('strval', $icodes)), 'strlen')));
        $out = [];
        if (!$icodes) {
            return $out;
        }
        $in = implode(',', array_fill(0, count($icodes), '?'));
        // ยา (drugitems) และรายการที่ไม่ใช่ยา (nondrugitems) — icode เป็น varchar(7)
        foreach (['drugitems', 'nondrugitems'] as $table) {
            $stmt = $this->pdo()->prepare("SELECT TRIM(icode) AS icode, name FROM {$table} WHERE TRIM(icode) IN ({$in})");
            $stmt->execute($icodes);
            foreach ($stmt->fetchAll() as $r) {
                $out[trim((string) $r['icode'])] = trim((string) $r['name']);
            }
        }
        return $out;
    }

    public function getVisitsByVn(array $vns): array
    {
        $vns = array_values(array_unique(array_filter(array_map('trim', array_map('strval', $vns)), 'strlen')));
        $out = [];
        foreach (array_chunk($vns, 300) as $chunk) {
            $in = implode(',', array_fill(0, count($chunk), '?'));
            $stmt = $this->pdo()->prepare("SELECT vn, hn, pttype, vstdate, an FROM ovst WHERE vn IN ({$in})");
            $stmt->execute($chunk);
            foreach ($stmt->fetchAll() as $r) {
                $out[trim((string) $r['vn'])] = [
                    'pttype' => trim((string) $r['pttype']), 'hn' => trim((string) $r['hn']),
                    'vstdate' => (string) $r['vstdate'], 'an' => trim((string) $r['an']),
                ];
            }
        }
        return $out;
    }

    /** ชื่อจากตารางรหัส (code → name) ตามรายการรหัส — ตารางไม่มี/อ่านไม่ได้ = ว่าง (ผู้เรียกใส่ warning) */
    private function lookupNames(string $table, string $codeCol, array $codes): array
    {
        $codes = array_values(array_unique(array_filter(array_map('trim', array_map('strval', $codes)), 'strlen')));
        $out = [];
        if (!$codes) {
            return $out;
        }
        $in = implode(',', array_fill(0, count($codes), '?'));
        $stmt = $this->pdo()->prepare("SELECT TRIM({$codeCol}) AS code, name FROM {$table} WHERE TRIM({$codeCol}) IN ({$in})");
        $stmt->execute($codes);
        foreach ($stmt->fetchAll() as $r) {
            $out[trim((string) $r['code'])] = trim((string) $r['name']);
        }
        return $out;
    }

    public function getVisitDetail(string $vn): array
    {
        $vn = trim($vn);
        $pdo = $this->pdo(); // เชื่อมต่อไม่ได้ → PDOException ให้ผู้เรียกจัดการ
        $out = ['dx' => [], 'items' => [], 'items_total' => 0.0, 'items_count' => 0, 'items_truncated' => false, 'rights' => [], 'warnings' => []];
        if ($vn === '') {
            return $out;
        }

        // 1) การวินิจฉัย (โรคหลักก่อน) + ชื่อโรค
        try {
            $st = $pdo->prepare('SELECT pdx, dx0, dx1, dx2, dx3, dx4, dx5 FROM vn_stat WHERE vn = ?');
            $st->execute([$vn]);
            $row = $st->fetch() ?: [];
            $codes = [];
            foreach (['pdx', 'dx0', 'dx1', 'dx2', 'dx3', 'dx4', 'dx5'] as $k) {
                $c = trim((string) ($row[$k] ?? ''));
                if ($c !== '' && !in_array($c, $codes, true)) {
                    $codes[] = $c;
                }
            }
            $names = [];
            try {
                $names = $this->lookupNames('icd101', 'code', $codes);
            } catch (PDOException $e) {
                $out['warnings'][] = 'อ่านชื่อโรค (icd101) ไม่ได้';
            }
            foreach ($codes as $i => $c) {
                $out['dx'][] = ['code' => $c, 'name' => $names[$c] ?? '', 'primary' => $i === 0];
            }
        } catch (PDOException $e) {
            error_log('VC-Insure getVisitDetail dx failed: ' . $e->getMessage());
            $out['warnings'][] = 'อ่านการวินิจฉัยไม่ได้';
        }

        // 2) รายการยา/หัตถการ/ค่าบริการรายตัว (จำกัด 500 แถวกันหน้ายาว — ยอดรวมนับครบทุกแถว)
        try {
            $st = $pdo->prepare('SELECT icode, qty, unitprice, sum_price, paidst, income FROM opitemrece WHERE vn = ? ORDER BY income, icode');
            $st->execute([$vn]);
            $rows = $st->fetchAll();
            $out['items_count'] = count($rows);
            foreach ($rows as $r) {
                $out['items_total'] += (float) $r['sum_price'];
            }
            $out['items_total'] = round($out['items_total'], 2);
            $out['items_truncated'] = count($rows) > 500;
            $rows = array_slice($rows, 0, 500);
            $iname = [];
            $incomeName = [];
            try {
                $iname = $this->getItemNames(array_column($rows, 'icode'));
            } catch (PDOException $e) {
                $out['warnings'][] = 'อ่านชื่อรายการยา/หัตถการไม่ได้';
            }
            try {
                $incomeName = $this->getIncomeNames();
            } catch (PDOException $e) {
                $incomeName = [];
            }
            foreach ($rows as $r) {
                $ic = trim((string) $r['icode']);
                $inc = trim((string) $r['income']);
                $out['items'][] = [
                    'icode' => $ic, 'name' => $iname[$ic] ?? '', 'qty' => (float) $r['qty'], 'unit_price' => round((float) $r['unitprice'], 2),
                    'amount' => round((float) $r['sum_price'], 2), 'paidst' => trim((string) $r['paidst']), 'income' => $inc, 'income_name' => $incomeName[$inc] ?? '',
                ];
            }
        } catch (PDOException $e) {
            error_log('VC-Insure getVisitDetail items failed: ' . $e->getMessage());
            $out['warnings'][] = 'อ่านรายการยา/หัตถการไม่ได้';
        }

        // 3) สิทธิที่ลงทะเบียนใน visit นี้ (visit_pttype) + สิทธิที่ใช้จริงของ visit (ovst.pttype)
        try {
            $used = '';
            $u = $pdo->prepare('SELECT pttype FROM ovst WHERE vn = ?');
            $u->execute([$vn]);
            $used = trim((string) ($u->fetchColumn() ?: ''));
            $st = $pdo->prepare(
                'SELECT v.pttype, p.name AS pttype_name, v.hospmain, v.hospsub, v.auth_code, v.claim_code, v.nhso_ucae_type_code AS ucae_code, v.project_code
                 FROM visit_pttype v LEFT JOIN pttype p ON p.pttype = v.pttype WHERE v.vn = ? ORDER BY v.pttype'
            );
            $st->execute([$vn]);
            $rows = $st->fetchAll();
            $hosp = [];
            try {
                $hosp = $this->lookupNames('hospcode', 'hospcode', array_merge(array_column($rows, 'hospmain'), array_column($rows, 'hospsub')));
            } catch (PDOException $e) {
                $out['warnings'][] = 'อ่านชื่อหน่วยบริการ (hospcode) ไม่ได้';
            }
            foreach ($rows as $r) {
                $pt = trim((string) $r['pttype']);
                $hm = trim((string) $r['hospmain']);
                $hs = trim((string) $r['hospsub']);
                $out['rights'][] = [
                    'pttype' => $pt, 'pttype_name' => trim((string) ($r['pttype_name'] ?? '')), 'used' => $pt !== '' && $pt === $used,
                    'hospmain' => $hm, 'hospmain_name' => $hosp[$hm] ?? '', 'hospsub' => $hs, 'hospsub_name' => $hosp[$hs] ?? '',
                    'auth_code' => trim((string) $r['auth_code']), 'claim_code' => trim((string) $r['claim_code']),
                    'ucae_code' => trim((string) ($r['ucae_code'] ?? '')), 'project_code' => trim((string) $r['project_code']),
                ];
            }
        } catch (PDOException $e) {
            error_log('VC-Insure getVisitDetail rights failed: ' . $e->getMessage());
            $out['warnings'][] = 'อ่านสิทธิของ visit ไม่ได้';
        }
        return $out;
    }

    public function getPatients(array $hns): array
    {
        $hns = array_values(array_unique(array_filter(array_map('trim', array_map('strval', $hns)), 'strlen')));
        $out = [];
        foreach (array_chunk($hns, 200) as $chunk) {
            $in = implode(',', array_fill(0, count($chunk), '?'));
            $stmt = $this->pdo()->prepare("SELECT hn, pname, fname, lname, cid FROM patient WHERE hn IN ({$in})");
            $stmt->execute($chunk);
            foreach ($stmt->fetchAll() as $r) {
                $name = trim(trim((string) $r['pname']) . trim((string) $r['fname']) . ' ' . trim((string) $r['lname']));
                $out[trim((string) $r['hn'])] = ['name' => $name, 'cid' => preg_replace('/\D/', '', (string) $r['cid'])];
            }
        }
        return $out;
    }

    public function getIncomeNames(): array
    {
        $out = [];
        foreach ($this->pdo()->query('SELECT income, name FROM income')->fetchAll() as $r) {
            $out[trim((string) $r['income'])] = trim((string) $r['name']);
        }
        return $out;
    }

    public function getPttypeList(int $visitDays = 90): array
    {
        $days = max(1, min(3650, $visitDays));
        $since = $this->driver === 'pgsql'
            ? "CURRENT_DATE - INTERVAL '{$days} days'"
            : "DATE_SUB(CURDATE(), INTERVAL {$days} DAY)";
        $sql = "SELECT p.pttype, p.name, p.hipdata_code, p.isuse, COALESCE(v.c, 0) AS visit_count
                FROM pttype p
                LEFT JOIN (SELECT pttype, COUNT(*) AS c FROM ovst
                           WHERE vstdate >= {$since} GROUP BY pttype) v
                       ON v.pttype = p.pttype
                ORDER BY p.pttype";
        $out = [];
        foreach ($this->pdo()->query($sql)->fetchAll() as $r) {
            $isuse = strtoupper(trim((string) ($r['isuse'] ?? '')));
            $out[] = [
                'pttype'       => trim((string) $r['pttype']),
                'name'         => trim((string) ($r['name'] ?? '')),
                'hipdata_code' => trim((string) ($r['hipdata_code'] ?? '')),
                'isuse'        => $isuse === 'Y' ? 1 : ($isuse === 'N' ? 0 : null),
                'visit_count'  => (int) $r['visit_count'],
            ];
        }
        return $out;
    }
}
