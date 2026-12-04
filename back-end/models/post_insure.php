<?php

require_once __DIR__ . '/get_insure.php';

/**
 * การเขียน/ประมวลผล — คืน array เสมอ ไม่ echo ไม่ตั้ง header
 * "ใครเป็นคนทำ" ($actor) มาจาก JWT ที่ controller ยืนยันแล้วเท่านั้น ห้ามรับจาก body
 */
class postInsureData
{
    public const ROLES = ['viewer', 'staff', 'lead', 'admin', 'superadmin'];
    /** บทบาทที่แอดมินธรรมดาตั้ง/แก้ไม่ได้ — ต้องเป็น superadmin */
    public const PRIVILEGED_ROLES = ['admin', 'superadmin'];
    public const AUTH_SOURCES = ['his', 'local'];
    private const MIN_PASSWORD = 10;
    private const MAX_PASSWORD_BYTES = 72; // bcrypt ตัดเกิน 72 ไบต์ทิ้งเงียบๆ จึงไม่รับ

    private PDO $conn;
    private HisRepository $his;

    public function __construct(PDO $conn, HisRepository $his)
    {
        $this->conn = $conn;
        $this->his  = $his;
    }

    /** บันทึกลง insure_audit_log — ล้มเหลวต้องไม่ทำให้งานหลักล้ม */
    public function audit(string $actor, string $action, string $target = '', $detail = null, string $ip = ''): void
    {
        try {
            $stmt = $this->conn->prepare(
                'INSERT INTO insure_audit_log (actor, action, target, detail, ip) VALUES (:a, :ac, :t, :d, :ip)'
            );
            $stmt->execute([
                'a'  => mb_substr($actor, 0, 50),
                'ac' => mb_substr($action, 0, 40),
                't'  => mb_substr($target, 0, 100),
                'd'  => $detail === null ? null : json_encode($detail, JSON_UNESCAPED_UNICODE),
                'ip' => mb_substr($ip, 0, 45),
            ]);
        } catch (PDOException $e) {
            error_log('VC-Insure audit failed: ' . $e->getMessage());
        }
    }

    /** ใส่รหัสผิดเกินกำหนด (ต่อชื่อผู้ใช้ หรือต่อ IP) ภายในช่วงล็อกหรือยัง */
    private function isThrottled(string $key, string $ip): bool
    {
        $maxFails = max(1, Config::getInt('LOGIN_MAX_FAILS', 5));
        $ipMax    = max($maxFails, Config::getInt('LOGIN_IP_MAX_FAILS', 30));
        $lockMin  = max(1, Config::getInt('LOGIN_LOCK_MINUTES', 15));

        $byUser = $this->conn->prepare(
            'SELECT COUNT(*) FROM insure_login_fail WHERE username = :u AND at > DATE_SUB(NOW(), INTERVAL :m MINUTE)'
        );
        $byUser->execute(['u' => $key, 'm' => $lockMin]);
        if ((int) $byUser->fetchColumn() >= $maxFails) {
            return true;
        }
        if ($ip === '') {
            return false;
        }
        $byIp = $this->conn->prepare(
            'SELECT COUNT(*) FROM insure_login_fail WHERE ip = :ip AND at > DATE_SUB(NOW(), INTERVAL :m MINUTE)'
        );
        $byIp->execute(['ip' => $ip, 'm' => $lockMin]);
        return (int) $byIp->fetchColumn() >= $ipMax;
    }

    private function recordLoginFail(string $key, string $ip): void
    {
        $this->conn->prepare('INSERT INTO insure_login_fail (username, ip) VALUES (:u, :ip)')
            ->execute(['u' => $key, 'ip' => mb_substr($ip, 0, 45)]);
        // เก็บกวาดแถวเก่า (นับเฉพาะช่วงล็อก ไม่ต้องเก็บเกิน 1 วัน)
        $this->conn->prepare('DELETE FROM insure_login_fail WHERE at < DATE_SUB(NOW(), INTERVAL 1 DAY)')->execute();
    }

    /**
     * เข้าสู่ระบบ — 2 ด่าน:
     *   1) ยืนยันตัวตน: บัญชี auth_source=his → รหัสผ่านต้องตรงกับ HOSxP · บัญชี local → ตรงกับ password_hash
     *   2) ต้องมีชื่อใน insure_app_user และเปิดใช้งานอยู่ (แอดมินเพิ่มชื่อก่อน) — ข้อความเฉพาะแสดง "หลัง" ยืนยันตัวตนผ่านแล้วเท่านั้น
     *      เพื่อไม่ให้คนที่ไม่รู้รหัสผ่านใช้เดาว่าชื่อไหนอยู่ในระบบ
     * คืน ['success'=>false,'message'=>..,'http'=>..] เมื่อไม่ผ่าน (http ที่ controller ใช้เป็นสถานะ)
     */
    public function postLogin($input, string $ip): array
    {
        $generic = ['success' => false, 'http' => 401, 'message' => 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง หรือบัญชีถูกล็อกชั่วคราว'];

        $username = isset($input['username']) ? trim((string) $input['username']) : '';
        $password = isset($input['password']) ? (string) $input['password'] : '';
        if ($username === '' || $password === '') {
            return ['success' => false, 'http' => 400, 'message' => 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน'];
        }
        if (strlen($password) > 1024 || mb_strlen($username) > 50) { // กันส่งก้อนใหญ่มาให้ hash/เก็บ
            return $generic;
        }
        $key = mb_strtolower($username);

        try {
            if ($this->isThrottled($key, $ip)) {
                $this->audit($username, 'login_denied', '', ['reason' => 'locked'], $ip);
                return $generic;
            }

            $stmt = $this->conn->prepare(
                'SELECT id, username, fullname, role, auth_source, password_hash, active
                 FROM insure_app_user WHERE username = :u LIMIT 1'
            );
            $stmt->execute(['u' => $username]);
            $user = $stmt->fetch() ?: null;

            // ด่าน 1: ยืนยันตัวตน
            $verified = false;
            $hisName  = '';
            if ($user !== null && $user['auth_source'] === 'local') {
                $verified = $user['password_hash'] !== null && password_verify($password, $user['password_hash']);
            } else {
                try {
                    $h = $this->his->verifyUser($username, $password);
                } catch (PDOException $e) {
                    error_log('VC-Insure login: HIS unavailable: ' . $e->getMessage());
                    $this->audit($username, 'login_his_unavailable', '', null, $ip);
                    return ['success' => false, 'http' => 503, 'message' => 'เชื่อมต่อ HIS เพื่อตรวจรหัสผ่านไม่ได้ในขณะนี้ กรุณาลองใหม่ หรือแจ้งผู้ดูแลระบบ'];
                }
                $verified = $h !== null;
                $hisName  = $h['name'] ?? '';
            }

            if (!$verified) {
                $this->recordLoginFail($key, $ip);
                $this->audit($username, 'login_failed', '', null, $ip);
                return $generic;
            }

            // ด่าน 2: ต้องอยู่ในรายชื่อและเปิดใช้งาน
            if ($user === null) {
                $this->audit($username, 'login_not_listed', '', null, $ip);
                return ['success' => false, 'http' => 403, 'message' => 'ยืนยันตัวตนผ่าน HIS สำเร็จ แต่ยังไม่ได้รับสิทธิใช้งานระบบนี้ กรุณาแจ้งผู้ดูแลระบบให้เพิ่มชื่อผู้ใช้ของท่าน'];
            }
            if (!$user['active']) {
                $this->audit($user['username'], 'login_denied', '', ['reason' => 'inactive'], $ip);
                return ['success' => false, 'http' => 403, 'message' => 'บัญชีนี้ถูกปิดใช้งาน กรุณาติดต่อผู้ดูแลระบบ'];
            }

            $this->conn->prepare('DELETE FROM insure_login_fail WHERE username = :u')->execute(['u' => $key]);
            // ชื่อ-สกุลที่แอดมินยังไม่ได้ตั้ง (ว่าง) เติมจาก HOSxP ให้
            $fullname = $user['fullname'] !== '' ? $user['fullname'] : $hisName;
            $this->conn->prepare('UPDATE insure_app_user SET last_login_at = NOW(), fullname = :f WHERE id = :id')
                ->execute(['f' => $fullname, 'id' => $user['id']]);
            $this->audit($user['username'], 'login', '', ['source' => $user['auth_source']], $ip);

            return ['success' => true, 'data' => [
                'username'    => $user['username'],
                'fullname'    => $fullname,
                'role'        => $user['role'],
                'auth_source' => $user['auth_source'],
            ]];
        } catch (PDOException $e) {
            error_log('VC-Insure login failed: ' . $e->getMessage());
            return ['success' => false, 'http' => 500, 'message' => 'เข้าสู่ระบบไม่สำเร็จ กรุณาลองใหม่'];
        }
    }

    /** ตรวจความแข็งแรงของรหัสผ่านใหม่ — คืนข้อความผิดพลาด หรือ null ถ้าผ่าน */
    public static function passwordProblem(string $password): ?string
    {
        if (mb_strlen($password) < self::MIN_PASSWORD) {
            return 'รหัสผ่านต้องยาวอย่างน้อย ' . self::MIN_PASSWORD . ' ตัวอักษร';
        }
        if (strlen($password) > self::MAX_PASSWORD_BYTES) {
            return 'รหัสผ่านยาวเกินไป (ไม่เกิน ' . self::MAX_PASSWORD_BYTES . ' ไบต์)';
        }
        return null;
    }

    /** ผู้ใช้เปลี่ยนรหัสผ่านของตัวเอง — เฉพาะบัญชี local (บัญชี HOSxP เปลี่ยนที่ HOSxP) */
    public function postChangePassword($input, string $actor, string $ip): array
    {
        $old = isset($input['old_password']) ? (string) $input['old_password'] : '';
        $new = isset($input['new_password']) ? (string) $input['new_password'] : '';
        if ($old === '' || $new === '') {
            return ['success' => false, 'message' => 'กรุณากรอกรหัสผ่านเดิมและรหัสผ่านใหม่'];
        }
        if (($problem = self::passwordProblem($new)) !== null) {
            return ['success' => false, 'message' => $problem];
        }

        try {
            $stmt = $this->conn->prepare(
                'SELECT id, auth_source, password_hash FROM insure_app_user WHERE username = :u AND active = 1 LIMIT 1'
            );
            $stmt->execute(['u' => $actor]);
            $user = $stmt->fetch();
            if ($user && $user['auth_source'] !== 'local') {
                return ['success' => false, 'message' => 'บัญชีนี้ใช้รหัสผ่านของ HOSxP — เปลี่ยนรหัสผ่านที่ระบบ HOSxP'];
            }
            if (!$user || $user['password_hash'] === null || !password_verify($old, $user['password_hash'])) {
                $this->audit($actor, 'password_change_failed', '', null, $ip);
                return ['success' => false, 'message' => 'รหัสผ่านเดิมไม่ถูกต้อง'];
            }

            $upd = $this->conn->prepare('UPDATE insure_app_user SET password_hash = :h WHERE id = :id');
            $upd->execute(['h' => password_hash($new, PASSWORD_DEFAULT), 'id' => $user['id']]);
            $this->audit($actor, 'password_change', $actor, null, $ip);
            return ['success' => true, 'message' => 'เปลี่ยนรหัสผ่านเรียบร้อย'];
        } catch (PDOException $e) {
            error_log('VC-Insure change password failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เปลี่ยนรหัสผ่านไม่สำเร็จ กรุณาลองใหม่'];
        }
    }

    /**
     * เพิ่ม/แก้ผู้ใช้ (id ว่าง = เพิ่มใหม่) — แอดมินขึ้นไป
     *
     * - การ "เพิ่มชื่อ" คือสิ่งที่ทำให้คนคนนั้นเข้าระบบได้ (ดู postLogin ด่าน 2)
     * - บัญชีปกติ auth_source=his ไม่มีรหัสผ่านในระบบนี้ · auth_source=local (สำรอง) ต้องมีรหัสผ่าน และตั้งได้เฉพาะ superadmin
     * - ตั้ง/แก้บทบาท admin และ superadmin หรือแก้บัญชีที่เป็นบทบาทเหล่านี้ได้เฉพาะ superadmin
     * - กันล็อกตัวเองออก: แก้บทบาท/ปิดบัญชีของตัวเองไม่ได้
     */
    public function postUserSave($input, string $actor, string $actorRole, string $ip): array
    {
        $id        = isset($input['id']) && $input['id'] !== '' ? (int) $input['id'] : null;
        $username  = isset($input['username']) ? trim((string) $input['username']) : '';
        $hasOid    = is_array($input) && array_key_exists('officer_id', $input);
        $oidRaw    = $hasOid ? $input['officer_id'] : null;
        $officerId = ($oidRaw !== null && $oidRaw !== '' && is_numeric($oidRaw) && (int) $oidRaw > 0) ? (int) $oidRaw : null;
        $fullname  = isset($input['fullname']) ? trim((string) $input['fullname']) : '';
        $role     = isset($input['role']) ? (string) $input['role'] : '';
        $source   = isset($input['auth_source']) ? (string) $input['auth_source'] : 'his';
        $active   = !isset($input['active']) || (bool) $input['active'];
        $password = isset($input['password']) ? (string) $input['password'] : '';
        $isSuper  = $actorRole === 'superadmin';

        if (!preg_match('/^[A-Za-z0-9._-]{3,50}$/', $username)) {
            return ['success' => false, 'message' => 'ชื่อผู้ใช้ต้องเป็นตัวอักษรอังกฤษ ตัวเลข . _ - ยาว 3–50 ตัว'];
        }
        if ($fullname === '' || mb_strlen($fullname) > 150) {
            return ['success' => false, 'message' => 'กรุณากรอกชื่อ-สกุล (ไม่เกิน 150 ตัวอักษร)'];
        }
        if (!in_array($role, self::ROLES, true)) {
            return ['success' => false, 'message' => 'บทบาทไม่ถูกต้อง'];
        }
        if (!in_array($source, self::AUTH_SOURCES, true)) {
            return ['success' => false, 'message' => 'วิธียืนยันตัวตนไม่ถูกต้อง'];
        }
        if (!$isSuper && in_array($role, self::PRIVILEGED_ROLES, true)) {
            return ['success' => false, 'message' => 'เฉพาะผู้ดูแลสูงสุดที่ตั้งบทบาทผู้ดูแลระบบได้'];
        }
        if ($source === 'local') {
            if (!$isSuper) {
                return ['success' => false, 'message' => 'เฉพาะผู้ดูแลสูงสุดที่สร้างบัญชีรหัสผ่านในระบบ (สำรอง) ได้'];
            }
        } elseif ($password !== '') {
            return ['success' => false, 'message' => 'บัญชีที่ใช้รหัสผ่าน HOSxP ไม่ต้องตั้งรหัสผ่านในระบบนี้'];
        }
        if ($password !== '' && ($problem = self::passwordProblem($password)) !== null) {
            return ['success' => false, 'message' => $problem];
        }

        try {
            if ($id === null) {
                if ($source === 'local' && $password === '') {
                    return ['success' => false, 'message' => 'กรุณาตั้งรหัสผ่านเริ่มต้นของบัญชีสำรอง'];
                }
                $dup = $this->conn->prepare('SELECT 1 FROM insure_app_user WHERE username = :u');
                $dup->execute(['u' => $username]);
                if ($dup->fetchColumn()) {
                    return ['success' => false, 'message' => 'มีชื่อผู้ใช้นี้อยู่แล้ว'];
                }
                $ins = $this->conn->prepare(
                    'INSERT INTO insure_app_user (username, officer_id, fullname, role, auth_source, password_hash, active)
                     VALUES (:u, :oid, :f, :r, :s, :h, :a)'
                );
                $ins->execute([
                    'u' => $username, 'oid' => $officerId, 'f' => $fullname, 'r' => $role, 's' => $source,
                    'h' => $source === 'local' ? password_hash($password, PASSWORD_DEFAULT) : null,
                    'a' => $active ? 1 : 0,
                ]);
                $this->audit($actor, 'user_create', $username, ['officer_id' => $officerId, 'role' => $role, 'source' => $source], $ip);
                return ['success' => true, 'message' => 'เพิ่มผู้ใช้เรียบร้อย'];
            }

            $cur = $this->conn->prepare('SELECT username, role, auth_source, active FROM insure_app_user WHERE id = :id');
            $cur->execute(['id' => $id]);
            $before = $cur->fetch();
            if (!$before) {
                return ['success' => false, 'message' => 'ไม่พบผู้ใช้นี้'];
            }
            if (!$isSuper && in_array($before['role'], self::PRIVILEGED_ROLES, true)) {
                return ['success' => false, 'message' => 'เฉพาะผู้ดูแลสูงสุดที่แก้บัญชีผู้ดูแลระบบได้'];
            }
            if ($before['username'] === $actor && ($before['role'] !== $role || !$active)) {
                return ['success' => false, 'message' => 'แก้บทบาทหรือปิดบัญชีของตัวเองไม่ได้ ให้ผู้ดูแลคนอื่นทำแทน'];
            }
            if ($before['username'] !== $username) {
                return ['success' => false, 'message' => 'เปลี่ยนชื่อผู้ใช้ไม่ได้ (ถ้าจำเป็นให้เพิ่มบัญชีใหม่)'];
            }
            if ($before['auth_source'] !== $source) {
                if (!$isSuper) {
                    return ['success' => false, 'message' => 'เฉพาะผู้ดูแลสูงสุดที่เปลี่ยนวิธียืนยันตัวตนได้'];
                }
                if ($source === 'local' && $password === '') {
                    return ['success' => false, 'message' => 'เปลี่ยนเป็นบัญชีสำรองต้องตั้งรหัสผ่านด้วย'];
                }
            }

            $sql    = 'UPDATE insure_app_user SET fullname = :f, role = :r, active = :a, auth_source = :s';
            $params = ['f' => $fullname, 'r' => $role, 'a' => $active ? 1 : 0, 's' => $source, 'id' => $id];
            if ($hasOid) {
                $sql .= ', officer_id = :oid';
                $params['oid'] = $officerId;
            }
            if ($source === 'his') {
                $sql .= ', password_hash = NULL';
            } elseif ($password !== '') {
                $sql .= ', password_hash = :h';
                $params['h'] = password_hash($password, PASSWORD_DEFAULT);
            }
            $this->conn->prepare($sql . ' WHERE id = :id')->execute($params);
            if ($password !== '' || !$active) {
                $this->clearLoginFails($username);
            }

            $this->audit($actor, 'user_update', $username, [
                'role_from' => $before['role'], 'role_to' => $role,
                'source_from' => $before['auth_source'], 'source_to' => $source,
                'active_from' => (bool) $before['active'], 'active_to' => $active,
                'password_reset' => $password !== '',
            ], $ip);
            return ['success' => true, 'message' => 'บันทึกเรียบร้อย'];
        } catch (PDOException $e) {
            error_log('VC-Insure user save failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'บันทึกไม่สำเร็จ กรุณาลองใหม่'];
        }
    }

    private function clearLoginFails(string $username): void
    {
        $this->conn->prepare('DELETE FROM insure_login_fail WHERE username = :u')->execute(['u' => mb_strtolower($username)]);
    }

    /** ปลดล็อกบัญชีที่ใส่รหัสผิดเกิน */
    public function postUserUnlock($input, string $actor, string $ip): array
    {
        $id = isset($input['id']) ? (int) $input['id'] : 0;
        if ($id <= 0) {
            return ['success' => false, 'message' => 'ไม่พบผู้ใช้นี้'];
        }
        try {
            $cur = $this->conn->prepare('SELECT username FROM insure_app_user WHERE id = :id');
            $cur->execute(['id' => $id]);
            $username = $cur->fetchColumn();
            if ($username === false) {
                return ['success' => false, 'message' => 'ไม่พบผู้ใช้นี้'];
            }
            $this->clearLoginFails((string) $username);
            $this->audit($actor, 'user_unlock', (string) $username, null, $ip);
            return ['success' => true, 'message' => 'ปลดล็อกเรียบร้อย'];
        } catch (PDOException $e) {
            error_log('VC-Insure unlock failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'ปลดล็อกไม่สำเร็จ กรุณาลองใหม่'];
        }
    }

    /**
     * ผู้จัดการผู้ใช้ = ชื่อผู้ใช้อยู่ใน USER_MANAGER_USERNAMES (คั่นด้วยจุลภาค ค่าเริ่มต้น "sanc") และบทบาทเป็นแอดมินขึ้นไป
     * หน้าจัดการผู้ใช้ทั้งหน้า (ดู/ค้น/เพิ่ม/แก้/ปลดล็อก) เปิดให้เฉพาะคนกลุ่มนี้ ไม่ใช่แอดมินทุกคน
     */
    public static function isUserManager(string $username, string $role): bool
    {
        if (!in_array($role, self::PRIVILEGED_ROLES, true)) {
            return false;
        }
        $list = array_filter(array_map('trim', explode(',', mb_strtolower((string) Config::get('USER_MANAGER_USERNAMES', 'sanc')))));
        return in_array(mb_strtolower($username), $list, true);
    }

    /**
     * ค้นรายชื่อใน HOSxP ด้วยบางส่วนของชื่อผู้ใช้/ชื่อ-สกุล แล้วบอกว่าใครถูกเพิ่มในระบบนี้แล้ว (added) พร้อมบทบาทปัจจุบัน
     */
    public function searchHisUsers(string $term): array
    {
        $term = trim($term);
        if (mb_strlen($term) < 2) {
            return ['success' => false, 'message' => 'พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา'];
        }
        if (mb_strlen($term) > 50) {
            return ['success' => false, 'message' => 'คำค้นยาวเกินไป'];
        }
        try {
            $found = $this->his->searchUsers($term, 30);
        } catch (PDOException $e) {
            error_log('VC-Insure HIS search failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เชื่อมต่อ HOSxP ไม่ได้ในขณะนี้'];
        }
        try {
            $have = [];
            foreach ($this->conn->query('SELECT username, role, active FROM insure_app_user')->fetchAll() as $r) {
                $have[mb_strtolower((string) $r['username'])] = ['role' => $r['role'], 'active' => (bool) $r['active']];
            }
        } catch (PDOException $e) {
            error_log('VC-Insure HIS search (local users) failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'อ่านรายชื่อผู้ใช้ในระบบไม่สำเร็จ'];
        }
        foreach ($found as &$f) {
            $mine = $have[mb_strtolower($f['username'])] ?? null;
            $f['added']       = $mine !== null;
            $f['added_role']  = $mine['role'] ?? null;
            $f['added_active'] = $mine['active'] ?? null;
        }
        unset($f);
        return ['success' => true, 'data' => $found];
    }

    /** ค้นชื่อผู้ใช้ใน HOSxP (ให้แอดมินตรวจชื่อก่อนเพิ่ม) — ไม่ตรวจ/ไม่คืนรหัสผ่าน */
    public function lookupHisUser(string $username): array
    {
        if (!preg_match('/^[A-Za-z0-9._-]{1,50}$/', $username)) {
            return ['success' => false, 'message' => 'ชื่อผู้ใช้ไม่ถูกต้อง'];
        }
        try {
            $u = $this->his->findUser($username);
        } catch (PDOException $e) {
            error_log('VC-Insure HIS lookup failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เชื่อมต่อ HOSxP ไม่ได้ในขณะนี้'];
        }
        if ($u === null) {
            return ['success' => false, 'message' => 'ไม่พบชื่อผู้ใช้นี้ใน HOSxP'];
        }
        return ['success' => true, 'data' => $u];
    }

    /**
     * เพิ่ม/แก้คำอธิบายรหัส C หรือ DENY (เช่น เติมความหมายของ D566 ที่ สปสช. ไม่ได้เผยแพร่)
     * เก็บค่าเดิมไว้ใน insure_audit_log เผื่อย้อนกลับ
     */
    public function postCodeSave($input, string $actor, string $ip): array
    {
        $kind = isset($input['kind']) ? (string) $input['kind'] : '';
        if (!isset(getInsureData::CODE_TABLES[$kind])) {
            return ['success' => false, 'message' => 'ชนิดรหัสไม่ถูกต้อง'];
        }
        $table = getInsureData::CODE_TABLES[$kind]; // allowlist

        $code = strtoupper(trim(isset($input['code']) ? (string) $input['code'] : ''));
        $desc = trim(isset($input['description']) ? (string) $input['description'] : '');
        $fix  = trim(isset($input['fix']) ? (string) $input['fix'] : '');

        if (!preg_match('/^[A-Z0-9_-]{1,20}$/', $code)) {
            return ['success' => false, 'message' => 'รหัสต้องเป็นตัวอักษรอังกฤษ ตัวเลข _ - ยาวไม่เกิน 20 ตัว'];
        }
        if ($desc === '') {
            return ['success' => false, 'message' => 'กรุณากรอกความหมายของรหัส'];
        }
        if (mb_strlen($desc) > 2000 || mb_strlen($fix) > 2000) {
            return ['success' => false, 'message' => 'ข้อความยาวเกินไป (ไม่เกิน 2,000 ตัวอักษร)'];
        }

        try {
            $cur = $this->conn->prepare("SELECT description, fix FROM {$table} WHERE code = :c");
            $cur->execute(['c' => $code]);
            $before = $cur->fetch() ?: null;

            $up = $this->conn->prepare(
                "INSERT INTO {$table} (code, description, fix, source, updated_by)
                 VALUES (:c, :d, :f, 'แก้โดยผู้ใช้ในระบบ', :u)
                 ON DUPLICATE KEY UPDATE description = VALUES(description), fix = VALUES(fix),
                                         source = VALUES(source), updated_by = VALUES(updated_by)"
            );
            $up->execute(['c' => $code, 'd' => $desc, 'f' => $fix === '' ? null : $fix, 'u' => $actor]);

            $this->audit($actor, $before ? 'code_update' : 'code_create', "{$kind}:{$code}", ['before' => $before], $ip);
            return ['success' => true, 'message' => 'บันทึกเรียบร้อย'];
        } catch (PDOException $e) {
            error_log('VC-Insure code save failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'บันทึกไม่สำเร็จ กรุณาลองใหม่'];
        }
    }
}
