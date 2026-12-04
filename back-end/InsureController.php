<?php

require_once __DIR__ . '/Config.php';
require_once __DIR__ . '/connect.php';
require_once __DIR__ . '/Crypto.php';
require_once __DIR__ . '/models/get_insure.php';
require_once __DIR__ . '/models/post_insure.php';
require_once __DIR__ . '/models/get_scheme.php';
require_once __DIR__ . '/models/post_scheme.php';
require_once __DIR__ . '/models/post_access.php';
require_once __DIR__ . '/models/get_usage.php';

use Firebase\JWT\JWT;

/**
 * รับ action (?p=...) แล้วโยนต่อให้ model — controller ไม่มี SQL
 *
 * สิทธิ์ (ต่ำ → สูง): viewer < staff < lead < admin < superadmin
 * ชั้นสิทธิ์ที่นี่ตรวจฝั่งเซิร์ฟเวอร์เสมอ ที่หน้าบ้านซ่อนเมนูเป็นแค่ UX
 */
class InsureController
{
    /** action ที่ไม่ต้องมี JWT (ด่านของมันอยู่ใน index.php) */
    public const PUBLIC_POST = ['login'];
    public const PUBLIC_GET  = ['health'];

    private const ROLE_RANK = ['viewer' => 1, 'staff' => 2, 'lead' => 3, 'admin' => 4, 'superadmin' => 5];

    private getInsureData $get;
    private postInsureData $post;
    private getSchemeData $getScheme;
    private postSchemeData $postScheme;
    private postSessionData $session;
    private getUsageData $usage;

    /** @var array|null ผู้ใช้ที่ล็อกอิน (แถวจาก insure_app_user ไม่ใช่ค่าใน token) */
    private $authUser = null;
    /** @var array|null ข้อมูลใน JWT ที่ index.php ถอดแล้ว */
    private $tokenData = null;
    /** เวลาที่ออก token ใบนี้ (iat) — ใช้ตรวจ "ไม่ได้ใช้งานนานเกิน" */
    private int $tokenIssuedAt = 0;
    /** รหัสเซสชันของ token ใบนี้ (หลังผ่านด่านแล้ว) */
    private string $sid = '';

    public function __construct()
    {
        global $conn, $hisRepo;
        $this->get        = new getInsureData($conn);
        $this->post       = new postInsureData($conn, $hisRepo);
        $this->getScheme  = new getSchemeData($conn);
        $this->postScheme = new postSchemeData($conn, $hisRepo, $this->post);
        $this->session    = new postSessionData($conn);
        $this->usage      = new getUsageData($conn);
    }

    public function setAuthUser(?array $tokenData, int $issuedAt = 0): void
    {
        $this->tokenData     = $tokenData;
        $this->tokenIssuedAt = $issuedAt;
    }

    // ── อายุเซสชัน ───────────────────────────────────────────────
    // ตัดออกเมื่อเข้าข้อใดข้อหนึ่ง:
    //   1) ใช้งานรวมเกิน SESSION_MAX_HOURS (ค่าเริ่มต้น 8 ชม.) นับจากตอนเข้าสู่ระบบ — ต่ออายุไม่ได้
    //   2) ไม่มีการเรียกใช้งานเกิน SESSION_IDLE_MINUTES (ค่าเริ่มต้น 60 นาที)
    //   3) ออกจากระบบแล้ว (เซสชันใน insure_session ถูกปิด) — token ใบเดิมใช้ไม่ได้ทันที
    // ทำแบบ sliding token: ทุก request ที่ผ่านด่าน เซิร์ฟเวอร์ออก token ใหม่ใน header X-Refresh-Token
    // (exp = ตอนนี้ + ช่วงว่างที่ยอมได้ แต่ไม่เกินเพดาน 8 ชม.) หน้าบ้านแทนที่ token เดิมด้วยใบใหม่
    // ตรวจเองด้วย iat/login_at แบบเข้ม ไม่พึ่ง leeway ของไลบรารี JWT (ที่เผื่อนาฬิกา 5 นาที)

    private function sessionMaxSeconds(): int
    {
        return max(1, Config::getInt('SESSION_MAX_HOURS', 8)) * 3600;
    }

    private function sessionIdleSeconds(): int
    {
        return max(1, Config::getInt('SESSION_IDLE_MINUTES', 60)) * 60;
    }

    /** @return array{0:string,1:string}|null [เหตุผล idle|max|invalid, ข้อความ] เมื่อหมดอายุ — null = ยังใช้ได้ */
    private function sessionProblem(): ?array
    {
        $now     = time();
        $loginAt = is_array($this->tokenData) && isset($this->tokenData['login_at']) ? (int) $this->tokenData['login_at'] : 0;
        if ($loginAt <= 0 || $this->tokenIssuedAt <= 0) {
            return ['invalid', 'เซสชันไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่'];
        }
        if ($now - $loginAt > $this->sessionMaxSeconds()) {
            return ['max', 'ใช้งานครบ ' . (int) ($this->sessionMaxSeconds() / 3600) . ' ชั่วโมงแล้ว กรุณาเข้าสู่ระบบใหม่'];
        }
        if ($now - $this->tokenIssuedAt > $this->sessionIdleSeconds()) {
            return ['idle', 'ไม่มีการใช้งานเกิน ' . (int) ($this->sessionIdleSeconds() / 60) . ' นาที ระบบออกจากระบบให้เพื่อความปลอดภัย กรุณาเข้าสู่ระบบใหม่'];
        }
        return null;
    }

    // ── ตัวช่วยตอบ ───────────────────────────────────────────────

    private function respond(array $result, int $status = 200): void
    {
        http_response_code($status);
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    }

    private function fail(int $status, string $message, ?string $code = null): void
    {
        $body = ['success' => false, 'message' => $message];
        if ($code !== null) {
            $body['code'] = $code;
        }
        $this->respond($body, $status);
    }

    private function input(): array
    {
        $raw = file_get_contents('php://input');
        if ($raw === false || $raw === '') {
            return [];
        }
        $data = json_decode($raw, true);
        return is_array($data) ? $data : [];
    }

    /**
     * IP ของผู้ใช้ — ใช้บันทึกการใช้งานและนับการใส่รหัสผิดต่อ IP
     * หลัง reverse proxy REMOTE_ADDR คือ IP ของ proxy (ทุกคนจะดูเหมือนมาจากที่เดียวกัน) จึงอ่าน X-Forwarded-For
     * **เฉพาะเมื่อ** REMOTE_ADDR อยู่ใน TRUSTED_PROXIES (.env) และใช้ค่า "ท้ายสุด" ซึ่งเป็นค่าที่ proxy ของเราเขียนเอง
     * (ค่าก่อนหน้านั้น client ปลอมได้) · proxy ต้องตั้งแบบเขียนทับ เช่น nginx: proxy_set_header X-Forwarded-For $remote_addr
     */
    private function ip(): string
    {
        $remote = isset($_SERVER['REMOTE_ADDR']) ? (string) $_SERVER['REMOTE_ADDR'] : '';
        $trusted = array_filter(array_map('trim', explode(',', (string) Config::get('TRUSTED_PROXIES', ''))));
        if ($remote !== '' && in_array($remote, $trusted, true) && !empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
            $parts = array_map('trim', explode(',', (string) $_SERVER['HTTP_X_FORWARDED_FOR']));
            $last  = end($parts);
            if ($last !== false && filter_var($last, FILTER_VALIDATE_IP) !== false) {
                return $last;
            }
        }
        return $remote;
    }

    private function actor(): string
    {
        return $this->authUser ? (string) $this->authUser['username'] : '';
    }

    /** ตรวจว่าบทบาทปัจจุบันถึงระดับที่กำหนดไหม ไม่ถึง = ตอบ 403 แล้วคืน false */
    private function requireRole(string $minRole): bool
    {
        $have = self::ROLE_RANK[$this->authUser['role'] ?? ''] ?? 0;
        if ($have < self::ROLE_RANK[$minRole]) {
            $this->fail(403, 'ไม่มีสิทธิ์ใช้งานส่วนนี้');
            return false;
        }
        return true;
    }

    /** หน้าจัดการผู้ใช้: เฉพาะผู้ที่ถูกกำหนดไว้ (USER_MANAGER_USERNAMES, ค่าเริ่มต้น sanc) ไม่ใช่แอดมินทุกคน — ไม่ใช่ผู้จัดการ = ตอบ 403 แล้วคืน false */
    private function requireUserManager(): bool
    {
        if (!$this->authUser || !postInsureData::isUserManager((string) $this->authUser['username'], (string) $this->authUser['role'])) {
            $this->fail(403, 'ไม่มีสิทธิ์ใช้งานส่วนนี้ (เฉพาะผู้ที่ได้รับมอบหมายให้จัดการผู้ใช้)');
            return false;
        }
        return true;
    }

    /** เติมสิทธิ์ที่หน้าบ้านใช้ซ่อน/แสดงเมนู (UX เท่านั้น — back-end ตรวจซ้ำทุกเส้นทาง) */
    private function withCapabilities(array $user): array
    {
        $user['can_manage_users'] = postInsureData::isUserManager((string) $user['username'], (string) $user['role']);
        return $user;
    }

    /**
     * ยืนยันว่าผู้ใช้ใน token ยังใช้งานได้ — อ่านจากฐานทุกครั้ง (ปิดบัญชีแล้วมีผลทันที)
     * ใช้บทบาทจากฐาน ไม่ใช่จาก token
     */
    private function loadAuthUser(): bool
    {
        $username = is_array($this->tokenData) && isset($this->tokenData['username']) ? (string) $this->tokenData['username'] : '';
        $user = $username !== '' ? $this->get->getActiveUser($username) : null;
        if ($user === null) {
            $this->fail(401, 'บัญชีนี้ใช้งานไม่ได้แล้ว กรุณาเข้าสู่ระบบใหม่', 'user_inactive');
            return false;
        }
        $sid = is_array($this->tokenData) && isset($this->tokenData['sid']) ? (string) $this->tokenData['sid'] : '';
        if (($problem = $this->sessionProblem()) !== null) {
            if ($problem[0] !== 'invalid' && $sid !== '') {
                $this->session->endSession($sid, $problem[0]);
            }
            $this->fail(401, $problem[1], 'token_expired');
            return false;
        }
        try {
            $open = $this->session->isOpen($sid, $user['username']);
        } catch (PDOException $e) {
            error_log('VC-Insure session check failed: ' . $e->getMessage());
            $this->fail(500, 'เกิดข้อผิดพลาดภายในระบบ');
            return false;
        }
        if (!$open) {
            $this->fail(401, 'เซสชันนี้สิ้นสุดแล้ว กรุณาเข้าสู่ระบบใหม่', 'token_invalid');
            return false;
        }
        $this->sid      = $sid;
        $this->authUser = $user;
        // ต่ออายุช่วงว่าง: token ใบใหม่ (login_at เดิม — เพดานรวมไม่ขยับ)
        $fresh = $this->signToken($user, (int) $this->tokenData['login_at'], $sid);
        if ($fresh !== null) {
            header('X-Refresh-Token: ' . $fresh);
        }
        return true;
    }

    /**
     * เซ็น token — exp = ตอนนี้ + ช่วงว่างที่ยอมได้ แต่ไม่เกินเพดานรวมจากตอนเข้าสู่ระบบ ($loginAt + SESSION_MAX_HOURS)
     * คืน null ถ้าตั้งค่ากุญแจไม่ครบ
     */
    private function signToken(array $user, int $loginAt, string $sid): ?string
    {
        $secret = (string) Config::get('JWT_SECRET', '');
        if (strlen($secret) < 32) {
            // ตั้งค่าผิดพลาดฝั่งเซิร์ฟเวอร์ — ไม่ออก token ด้วยกุญแจอ่อน
            error_log('VC-Insure: JWT_SECRET is missing or shorter than 32 characters');
            return null;
        }
        $now = time();
        $exp = min($now + $this->sessionIdleSeconds(), $loginAt + $this->sessionMaxSeconds());
        return JWT::encode([
            'iat'  => $now,
            'nbf'  => $now,
            'exp'  => $exp,
            'data' => ['username' => $user['username'], 'role' => $user['role'], 'fullname' => $user['fullname'], 'login_at' => $loginAt, 'sid' => $sid],
        ], $secret, 'HS512');
    }

    /** เข้าสู่ระบบสำเร็จ: เปิดเซสชันใหม่ + ออก token ใบแรก */
    private function issueToken(array $user): array
    {
        $sid = $this->session->startSession($user['username'], $this->ip(), (string) ($_SERVER['HTTP_USER_AGENT'] ?? ''));
        $jwt = $sid === null ? null : $this->signToken($user, time(), $sid);
        if ($jwt === null) {
            if ($sid !== null) {
                $this->session->endSession($sid, 'revoked');
            }
            return ['success' => false, 'message' => 'ระบบยังตั้งค่าไม่สมบูรณ์ กรุณาติดต่อผู้ดูแล'];
        }
        return ['success' => true, 'data' => [
            'token'      => $jwt,
            'expires_in' => min($this->sessionIdleSeconds(), $this->sessionMaxSeconds()),
            'user'       => $this->withCapabilities($user),
        ]];
    }

    // ── โมเดล REP: โหลดตอนเรียกเส้นทาง REP เท่านั้น (ไฟล์ขาดบนเซิร์ฟเวอร์จะกระทบแค่ส่วน REP ไม่ล้มทั้งระบบ รวมถึงล็อกอิน) ──

    private ?postRepData $postRepObj = null;
    private ?getRepData $getRepObj = null;
    private ?getCaseData $getCaseObj = null;
    private ?syncHisData $syncObj = null;
    private ?adpConfigData $adpObj = null;
    private ?caseChangeData $caseChangeObj = null;

    private function getCase(): getCaseData
    {
        global $conn;
        if ($this->getCaseObj === null) {
            require_once __DIR__ . '/models/get_case.php';
            $this->getCaseObj = new getCaseData($conn);
        }
        return $this->getCaseObj;
    }

    /**
     * เติมชื่อ-สกุล/เลขบัตรให้รายการเคส โดยอ่านสดจาก HOSxP ตาม HN (ระบบนี้ไม่เก็บชื่อ-สกุลไว้ในฐานของตัวเอง)
     * ถ้า HOSxP ต่อไม่ได้ → รายการยังแสดงตามปกติ แต่ patients_ok = false (หน้าบ้านแจ้งผู้ใช้)
     *
     * @param array<string,mixed> $data ผลจาก getCases (มี items) หรือ getCase (มี case)
     * @return array<string,mixed>
     */
    private function withPatients(array $data): array
    {
        global $hisRepo;
        $isList = isset($data['items']);
        $rows = $isList ? $data['items'] : [$data['case']];
        $hns = array_map(static function ($r) {
            return (string) $r['hn'];
        }, $rows);
        $map = [];
        $ok = true;
        try {
            $map = $hisRepo->getPatients($hns);
        } catch (PDOException $e) {
            error_log('VC-Insure patients lookup failed: ' . $e->getMessage());
            $ok = false;
        }
        foreach ($rows as &$r) {
            $p = $map[trim((string) $r['hn'])] ?? null;
            $r['patient_name'] = $p ? $p['name'] : '';
            // เลขบัตรส่งออกเฉพาะแบบปิดบัง (3-XXXX-XXXXX-74-5) — เลขเต็มดูได้ทีละรายผ่าน ?p=case_cid (บันทึกใน audit log)
            $r['patient_cid_masked'] = $p ? Crypto::maskCid($p['cid']) : '';
        }
        unset($r);
        if ($isList) {
            $data['items'] = $rows;
        } else {
            $data['case'] = $rows[0];
        }
        $data['patients_ok'] = $ok;
        return $data;
    }

    /** เลขบัตรเต็มของเคสเดียว — ใช้เมื่อผู้ใช้กด "ดู" เท่านั้น */
    /** ประวัติ visit ของเคสจาก HOSxP (ไม่เก็บลงฐาน) — บันทึกการเปิดดูลงบันทึกการใช้งานเหมือนการดูเลขบัตรเต็ม (ไม่เก็บตัวข้อมูล) */
    private function caseVisit(int $id): array
    {
        global $conn, $hisRepo;
        try {
            $q = $conn->prepare('SELECT vn FROM insure_claim_case WHERE id = :id');
            $q->execute(['id' => $id]);
            $vn = $q->fetchColumn();
        } catch (PDOException $e) {
            error_log('VC-Insure case_visit failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านเคส'];
        }
        if ($vn === false || $vn === null) {
            return ['success' => false, 'message' => 'ไม่พบเคสนี้', '_status' => 404];
        }
        try {
            $d = $hisRepo->getVisitDetail((string) $vn);
        } catch (PDOException $e) {
            error_log('VC-Insure case_visit HIS failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'อ่านข้อมูล visit จาก HOSxP ไม่ได้ในขณะนี้ กรุณาลองใหม่', '_status' => 503];
        }
        $this->post->audit($this->actor(), 'view_visit', 'case:' . $id, ['vn' => (string) $vn], $this->ip());
        return ['success' => true, 'data' => $d];
    }

    private function caseCid(int $id): array
    {
        global $conn, $hisRepo;
        try {
            $q = $conn->prepare('SELECT vn, hn FROM insure_claim_case WHERE id = :id');
            $q->execute(['id' => $id]);
            $c = $q->fetch();
        } catch (PDOException $e) {
            error_log('VC-Insure case_cid failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านเคส'];
        }
        if (!$c) {
            return ['success' => false, 'message' => 'ไม่พบเคสนี้', '_status' => 404];
        }
        try {
            $map = $hisRepo->getPatients([(string) $c['hn']]);
        } catch (PDOException $e) {
            error_log('VC-Insure case_cid HIS failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'อ่านเลขบัตรจาก HOSxP ไม่ได้ในขณะนี้ กรุณาลองใหม่', '_status' => 503];
        }
        $p = $map[trim((string) $c['hn'])] ?? null;
        $cid = $p ? Crypto::normalizeCid($p['cid']) : '';
        if (strlen($cid) !== 13) {
            return ['success' => true, 'data' => ['cid' => '', 'cid_formatted' => '']];
        }
        $this->post->audit($this->actor(), 'view_cid', 'case:' . $id, ['vn' => (string) $c['vn']], $this->ip());
        return ['success' => true, 'data' => ['cid' => $cid, 'cid_formatted' => Crypto::formatCid($cid)]];
    }

    private function caseChange(): caseChangeData
    {
        global $conn;
        if ($this->caseChangeObj === null) {
            require_once __DIR__ . '/models/case_change.php';
            $this->caseChangeObj = new caseChangeData($conn, $this->post);
        }
        return $this->caseChangeObj;
    }
    private function adp(): adpConfigData
    {
        global $conn, $hisRepo;
        if ($this->adpObj === null) {
            require_once __DIR__ . '/models/adp_config.php';
            $this->adpObj = new adpConfigData($conn, $hisRepo, $this->post);
        }
        return $this->adpObj;
    }

    private function sync(): syncHisData
    {
        global $conn, $hisRepo;
        if ($this->syncObj === null) {
            require_once __DIR__ . '/models/sync_his.php';
            $this->syncObj = new syncHisData($conn, $hisRepo, $this->post);
        }
        return $this->syncObj;
    }

    private function postRep(): postRepData
    {
        global $conn;
        if ($this->postRepObj === null) {
            require_once __DIR__ . '/models/post_rep.php';
            $this->postRepObj = new postRepData($conn, $this->post);
        }
        return $this->postRepObj;
    }

    private function getRep(): getRepData
    {
        global $conn;
        if ($this->getRepObj === null) {
            require_once __DIR__ . '/models/get_rep.php';
            $this->getRepObj = new getRepData($conn);
        }
        return $this->getRepObj;
    }

    // ── เส้นทางหลัก ──────────────────────────────────────────────

    public function processRequest(string $method, string $action, $param2 = null, $param3 = null): void
    {
        $isPublic = ($method === 'POST' && in_array($action, self::PUBLIC_POST, true))
            || ($method === 'GET' && in_array($action, self::PUBLIC_GET, true));

        if (!$isPublic && !$this->loadAuthUser()) {
            return;
        }

        switch ($method) {
            case 'GET':
                $this->handleGet($action, $param2, $param3);
                break;
            case 'POST':
                $this->handlePost($action);
                break;
            default:
                $this->fail(405, 'Method not allowed');
        }

        // บันทึกการเข้าใช้งาน (ไม่ลงสถิติสำหรับ me ที่เรียกตอนเปิดแอป) — ล้มเหลวไม่กระทบคำตอบ
        if (!$isPublic && $this->sid !== '') {
            $this->session->recordAccess($this->sid, $this->actor(), $action, $method, http_response_code(), $this->ip(), $action !== 'me' && $action !== 'logout');
        }
    }

    private function handleGet(string $action, $t, $q): void
    {
        switch ($action) {
            // GET ?p=health — ไม่ต้องล็อกอิน คืนแค่ว่าฐานข้อมูลตอบได้ไหม
            case 'health':
                $r = $this->get->getHealth();
                $this->respond($r, $r['success'] ? 200 : 503);
                break;

            // GET ?p=me — ข้อมูลผู้ใช้ปัจจุบัน (หน้าบ้านเรียกตอนเปิดแอป เพื่อเช็คว่า token ยังใช้ได้)
            case 'me':
                $this->respond(['success' => true, 'data' => $this->withCapabilities($this->authUser)]);
                break;

            // GET ?p=codes&t=error|deny|all&q=ข้อความค้น&limit=50&offset=0 — ทุกบทบาทดูได้
            case 'codes':
                $kind = $t !== null && $t !== '' ? (string) $t : 'all';
                $this->respond($this->get->getCodes(
                    $kind,
                    $q !== null ? (string) $q : null,
                    isset($_GET['limit']) ? (int) $_GET['limit'] : 50,
                    isset($_GET['offset']) ? (int) $_GET['offset'] : 0
                ));
                break;

            // GET ?p=code_summary — จำนวนรหัสแต่ละชนิด
            case 'code_summary':
                $this->respond($this->get->getCodeSummary());
                break;

            // GET ?p=users — ผู้จัดการผู้ใช้เท่านั้น (USER_MANAGER_USERNAMES)
            case 'users':
                if (!$this->requireUserManager()) break;
                $this->respond($this->get->getUsers());
                break;

            // GET ?p=his_user&t=ชื่อผู้ใช้ — ผู้จัดการผู้ใช้: ตรวจชื่อผู้ใช้ตรงตัวใน HOSxP
            case 'his_user':
                if (!$this->requireUserManager()) break;
                $this->respond($this->post->lookupHisUser($t !== null ? (string) $t : ''));
                break;

            // GET ?p=his_users&t=คำค้น — ผู้จัดการผู้ใช้: ค้นรายชื่อใน HOSxP จากชื่อผู้ใช้/ชื่อ-สกุลบางส่วน (บอกด้วยว่าใครถูกเพิ่มแล้ว)
            case 'his_users':
                if (!$this->requireUserManager()) break;
                $this->respond($this->post->searchHisUsers($t !== null ? (string) $t : ''));
                break;

            // GET ?p=schemes — แอดมิน: รายการสิทธิหลัก/ย่อยของระบบ
            case 'schemes':
                if (!$this->requireRole('staff')) break;
                $this->respond($this->getScheme->getSchemes());
                break;

            // GET ?p=pttype_map&t=all|unmapped|guess|confirmed&q=คำค้น&hide=1 (ซ่อนสิทธิเลิกใช้)&scheme=UCS|-(ยังไม่ระบุ)&group=inactive (กลุ่มยกเลิกใช้)&limit=50&offset=0 — แอดมิน: สิทธิจาก HOSxP เรียงตามรหัส
            case 'pttype_map':
                if (!$this->requireRole('staff')) break;
                $this->respond($this->getScheme->getPttypeMap(
                    $t !== null && $t !== '' ? (string) $t : 'all',
                    $q !== null ? (string) $q : null,
                    isset($_GET['hide']) && $_GET['hide'] === '1',
                    isset($_GET['limit']) ? (int) $_GET['limit'] : 50,
                    isset($_GET['offset']) ? (int) $_GET['offset'] : 0,
                    isset($_GET['scheme']) ? (string) $_GET['scheme'] : null,
                    isset($_GET['group']) ? (string) $_GET['group'] : null
                ));
                break;

            // GET ?p=cases&from=Y-m-d&to=Y-m-d&t=สถานะ&q=ค้น&scheme=UCS&limit=50&offset=0 — เจ้าหน้าที่ขึ้นไป: เคสจาก HOSxP + ผล REP ที่จับคู่
            case 'cases':
                if (!$this->requireRole('staff')) break;
                $res = $this->getCase()->getCases(
                    $_GET['from'] ?? null,
                    $_GET['to'] ?? null,
                    $t !== null && $t !== '' ? (string) $t : 'all',
                    $q !== null ? (string) $q : null,
                    isset($_GET['scheme']) ? (string) $_GET['scheme'] : null,
                    isset($_GET['limit']) ? (int) $_GET['limit'] : 50,
                    isset($_GET['offset']) ? (int) $_GET['offset'] : 0
                );
                if ($res['success']) {
                    $res['data'] = $this->withPatients($res['data']);
                }
                $this->respond($res, $res['success'] ? 200 : 400);
                break;

            // GET ?p=case&t=id — เจ้าหน้าที่ขึ้นไป: รายละเอียดเคส (ค่าใช้จ่ายรายหมวด + ผล REP)
            case 'case':
                if (!$this->requireRole('staff')) break;
                $res = $this->getCase()->getCase($t !== null ? (int) $t : 0);
                if ($res['success']) {
                    $res['data'] = $this->withPatients($res['data']);
                }
                $this->respond($res, $res['success'] ? 200 : 404);
                break;

            // GET ?p=case_cid&t=id — เจ้าหน้าที่ขึ้นไป: ดูเลขบัตรเต็มของเคสนี้ทีละราย (อ่านสดจาก HOSxP · บันทึกว่าใครดูเคสไหน ไม่บันทึกตัวเลขบัตร)
            case 'case_cid':
                if (!$this->requireRole('staff')) break;
                $r = $this->caseCid($t !== null ? (int) $t : 0);
                $st = isset($r['_status']) ? (int) $r['_status'] : 200;
                unset($r['_status']);
                $this->respond($r, $st);
                break;

            // GET ?p=case_visit&t=id — เจ้าหน้าที่ขึ้นไป: ประวัติ visit ของเคส (วินิจฉัย · รายการยา/หัตถการ · สิทธิ/Authen) อ่านสดจาก HOSxP ตอนกด · บันทึกว่าใครดู (view_visit)
            case 'case_visit':
                if (!$this->requireRole('staff')) break;
                $r = $this->caseVisit($t !== null ? (int) $t : 0);
                $st = isset($r['_status']) ? (int) $r['_status'] : 200;
                unset($r['_status']);
                $this->respond($r, $st);
                break;

            // GET ?p=adp_items — แอดมิน: ตั้งค่ารายการพิเศษ (ADP) ของ รพ. พร้อมชื่อรายการจาก HOSxP
            case 'adp_items':
                if (!$this->requireRole('staff')) break;
                $r = $this->adp()->getItems();
                $this->respond($r, $r['success'] ? 200 : 500);
                break;

            // GET ?p=adp_lookup&t=icode — แอดมิน: ตรวจชื่อรายการใน HOSxP ก่อนบันทึก
            case 'adp_lookup':
                if (!$this->requireRole('staff')) break;
                $r = $this->adp()->lookup($t);
                $this->respond($r, $r['success'] ? 200 : 400);
                break;

            // GET ?p=match_status — เจ้าหน้าที่ขึ้นไป: ผล REP ที่ยังไม่จับคู่ + สาเหตุที่เป็นไปได้ (วันที่ยังไม่ได้ดึง / สิทธิที่ยังไม่ติดตามเบิก)
            // GET ?p=pre_audit&from=&to=&t=pending|all&rule=PA03&lv=block|warn&limit=&offset= — เจ้าหน้าที่ขึ้นไป: ตรวจก่อนส่ง ชุดห้ามส่ง + ควรตรวจ (ช่วงไม่เกิน 31 วัน)
            case 'pre_audit':
                if (!$this->requireRole('staff')) break;
                $res = $this->getCase()->getPreAudit(
                    $_GET['from'] ?? null,
                    $_GET['to'] ?? null,
                    $t !== null ? (string) $t : 'pending',
                    isset($_GET['rule']) ? (string) $_GET['rule'] : '',
                    isset($_GET['limit']) ? (int) $_GET['limit'] : 50,
                    isset($_GET['offset']) ? (int) $_GET['offset'] : 0,
                    isset($_GET['lv']) ? (string) $_GET['lv'] : ''
                );
                // s=1 = ขอเฉพาะตัวเลขสรุป (หน้าแรก): ไม่ส่งรายการเคส และไม่ต้องไปอ่านชื่อผู้ป่วยจาก HOSxP
                if ($res['success'] && isset($_GET['s']) && $_GET['s'] === '1') {
                    $res['data']['items'] = [];
                } elseif ($res['success'] && !empty($res['data']['items'])) {
                    $res['data'] = $this->withPatients($res['data']);
                }
                $this->respond($res, $res['success'] ? 200 : 400);
                break;

            // GET ?p=unsent&from=Y-m-d&to=Y-m-d — ผู้ใช้ทุกบทบาท: สรุปยอดเคสที่ยังไม่มีผล REP (เฉพาะยอดรวม ไม่มีข้อมูลระบุตัวผู้ป่วย)
            //   ไม่ระบุช่วง = ตั้งแต่ต้นปีงบที่ยังส่งได้ ถึงวันนี้
            case 'unsent':
                $r = $this->getCase()->getUnsent($_GET['from'] ?? null, $_GET['to'] ?? null);
                $this->respond($r, $r['success'] ? 200 : 400);
                break;

            // GET ?p=monthly&fy=2569&m=2026-03 — ผู้ใช้ทุกบทบาท: ผู้ใช้บริการ/ยอดควรเบิก/ยอดตาม REP รายเดือนของปีงบ (ต.ค.–ก.ย.) · m = แนบรายวันของเดือนนั้น (เฉพาะยอดรวม)
            case 'monthly':
                $r = $this->getCase()->getMonthly($_GET['fy'] ?? null, $_GET['m'] ?? null);
                $this->respond($r, $r['success'] ? 200 : 400);
                break;

            // GET ?p=case_changes — เจ้าหน้าที่ขึ้นไป: สรุปเคสที่ส่งแล้วแต่ถูกแก้ใน HOSxP ภายหลัง และยังไม่รับทราบ (เฉพาะตัวเลขรวม)
            case 'case_changes':
                if (!$this->requireRole('staff')) break;
                $r = $this->caseChange()->summary();
                $this->respond($r, $r['success'] ? 200 : 500);
                break;

            case 'match_status':
                if (!$this->requireRole('staff')) break;
                global $hisRepo;
                $r = $this->getCase()->getMatchStatus($hisRepo);
                $this->respond($r, $r['success'] ? 200 : 500);
                break;

            // GET ?p=sync_log — หัวหน้างานขึ้นไป: ประวัติการดึงจาก HOSxP
            case 'sync_log':
                if (!$this->requireRole('lead')) break;
                $this->respond($this->getCase()->getSyncLog(isset($_GET['limit']) ? (int) $_GET['limit'] : 10));
                break;

            // GET ?p=fund_summary&t=ปีงบ พ.ศ. (เช่น 2569; ไม่ใส่ = ปีงบปัจจุบัน) — ทุกบทบาท: ผลรายกองทุนจากไฟล์ REP (ไม่มีข้อมูลผู้ป่วย)
            case 'fund_summary':
                $this->respond($this->getRep()->getFundSummary($t !== null && $t !== '' ? (int) $t : null));
                break;

            // GET ?p=rep_files&limit=50 — เจ้าหน้าที่ขึ้นไป: ไฟล์ REP ที่อัปโหลด
            case 'rep_files':
                if (!$this->requireRole('staff')) break;
                $this->respond($this->getRep()->getFiles(isset($_GET['limit']) ? (int) $_GET['limit'] : 50));
                break;

            // GET ?p=rep_preview&t=id — เจ้าหน้าที่ขึ้นไป: ตัวอย่างของไฟล์ที่รอยืนยัน
            case 'rep_preview':
                if (!$this->requireRole('staff')) break;
                $this->respond($this->getRep()->getPreview($t !== null ? (int) $t : 0));
                break;

            // GET ?p=rep_cases&t=สถานะ(คั่นจุลภาค)&q=ค้น&file=id&v=current|resolved&limit=50&offset=0 — เจ้าหน้าที่ขึ้นไป: เคสที่ไม่ผ่าน/ถูกตัดบางรายการ (resolved = แก้แล้วส่งใหม่ได้ REP ใหม่)
            case 'rep_cases':
                if (!$this->requireRole('staff')) break;
                $this->respond($this->getRep()->getCases(
                    isset($_GET['file']) ? (int) $_GET['file'] : null,
                    $t !== null ? (string) $t : '',
                    $q !== null ? (string) $q : null,
                    isset($_GET['limit']) ? (int) $_GET['limit'] : 50,
                    isset($_GET['offset']) ? (int) $_GET['offset'] : 0,
                    isset($_GET['v']) && $_GET['v'] === 'resolved' ? 'resolved' : 'current'
                ));
                break;

            // GET ?p=rep_case&t=id — เจ้าหน้าที่ขึ้นไป: รายละเอียดเคส + รายการ DENY/จ่าย 0
            case 'rep_case':
                if (!$this->requireRole('staff')) break;
                $this->respond($this->getRep()->getCase($t !== null ? (int) $t : 0));
                break;

            // GET ?p=usage_stats&t=30 — ผู้ดูแลสูงสุดเท่านั้น: สถิติการใช้งานย้อนหลัง t วัน (7–90)
            case 'usage_stats':
                if (!$this->requireRole('superadmin')) break;
                $this->respond($this->usage->getStats($t !== null ? (int) $t : 30));
                break;

            // GET ?p=usage_sessions&t=ชื่อผู้ใช้(ไม่บังคับ)&limit=100 — ผู้ดูแลสูงสุดเท่านั้น: ประวัติการเข้าสู่ระบบ
            case 'usage_sessions':
                if (!$this->requireRole('superadmin')) break;
                $this->respond($this->usage->getSessions(
                    $t !== null && $t !== '' ? (string) $t : null,
                    isset($_GET['limit']) ? (int) $_GET['limit'] : 100
                ));
                break;

            // GET ?p=audit_log&limit=25&offset=0 — แอดมินเท่านั้น
            case 'audit_log':
                if (!$this->requireRole('admin')) break;
                $this->respond($this->get->getAuditLog(
                    isset($_GET['limit']) ? (int) $_GET['limit'] : 25,
                    isset($_GET['offset']) ? (int) $_GET['offset'] : 0
                ));
                break;

            default:
                $this->fail(404, 'ไม่พบ action นี้');
        }
    }

    private function handlePost(string $action): void
    {
        // อัปโหลดไฟล์ REP: body เป็นไบต์ของ .xls ตรงๆ (ไม่ใช่ JSON/multipart — ผ่าน proxy PHP ได้ ไม่ติด php://input ของ multipart)
        // ชื่อไฟล์เดิมอยู่ใน query t · เจ้าหน้าที่ขึ้นไป
        if ($action === 'rep_upload') {
            if (!$this->requireRole('staff')) {
                return;
            }
            $bytes = file_get_contents('php://input');
            $r = $this->postRep()->postUpload($bytes === false ? '' : $bytes, isset($_GET['t']) ? (string) $_GET['t'] : '', $this->actor(), $this->ip());
            $this->respond($r, $r['success'] ? 200 : 400);
            return;
        }

        $input = $this->input();

        switch ($action) {
            // POST ?p=login   body: { username, password }
            case 'login':
                $r = $this->post->postLogin($input, $this->ip());
                if (!$r['success']) {
                    $status = $r['http'] ?? 401;
                    unset($r['http']);
                    $this->respond($r, $status);
                    break;
                }
                $issued = $this->issueToken($r['data']);
                $this->respond($issued, $issued['success'] ? 200 : 500);
                break;

            // POST ?p=logout — ออกจากระบบ: ปิดเซสชัน token ใบนี้ใช้ไม่ได้อีก
            case 'logout':
                $this->session->endSession($this->sid, 'logout');
                $this->post->audit($this->actor(), 'logout', '', null, $this->ip());
                header_remove('X-Refresh-Token');
                $this->respond(['success' => true, 'message' => 'ออกจากระบบแล้ว']);
                break;

            // POST ?p=change_password   body: { old_password, new_password } — เปลี่ยนของตัวเอง
            case 'change_password':
                $this->respond($this->post->postChangePassword($input, $this->actor(), $this->ip()));
                break;

            // POST ?p=user_save   body: { id?, username, fullname, role, auth_source, active, password? } — ผู้จัดการผู้ใช้ (บทบาท admin/superadmin ต้อง superadmin)
            case 'user_save':
                if (!$this->requireUserManager()) break;
                $this->respond($this->post->postUserSave($input, $this->actor(), (string) $this->authUser['role'], $this->ip()));
                break;

            // POST ?p=user_unlock   body: { id } — ผู้จัดการผู้ใช้
            case 'user_unlock':
                if (!$this->requireUserManager()) break;
                $this->respond($this->post->postUserUnlock($input, $this->actor(), $this->ip()));
                break;

            // POST ?p=sync_today   body: { force? } — เจ้าหน้าที่ขึ้นไป: ดึงเคสของ "วันนี้" (เรียกอัตโนมัติตอนเปิดหน้ารายการเคส · ถ้าเพิ่งดึงไปจะข้าม)
            case 'sync_today':
                if (!$this->requireRole('staff')) break;
                @set_time_limit(300);
                $r = $this->sync()->runToday($this->actor(), $this->ip(), !empty($input['force']));
                $this->respond($r, $r['success'] ? 200 : 400);
                break;

            // POST ?p=sync_for_rep — เจ้าหน้าที่ขึ้นไป: ดึงเคสของวันที่มีผล REP ค้างจับคู่ (ครั้งละไม่เกิน 4 วัน เรียกซ้ำจน dates_left = 0)
            case 'sync_for_rep':
                if (!$this->requireRole('staff')) break;
                @set_time_limit(300);
                $r = $this->sync()->runForRep($this->actor(), $this->ip());
                $this->respond($r, $r['success'] ? 200 : 400);
                break;

            // POST ?p=sync_run   body: { from, to } — หัวหน้างานขึ้นไป: ดึงเคส OPD ของสิทธิที่ติดตามเบิกจาก HOSxP (ครั้งละไม่เกิน 14 วัน)
            case 'sync_run':
                if (!$this->requireRole('lead')) break;
                @set_time_limit(300);
                $r = $this->sync()->run($input['from'] ?? '', $input['to'] ?? '', $this->actor(), $this->ip());
                $this->respond($r, $r['success'] ? 200 : 400);
                break;

            // POST ?p=match_run — หัวหน้างานขึ้นไป: จับคู่ผล REP กับเคสใหม่อีกรอบ
            case 'match_run':
                if (!$this->requireRole('lead')) break;
                try {
                    require_once __DIR__ . '/models/match_rep.php';
                    global $conn;
                    $m = (new matchRepData($conn))->run();
                    $this->respond(['success' => true, 'message' => 'จับคู่แล้ว ' . $m['matched_results'] . ' ผล REP', 'data' => $m]);
                } catch (Throwable $e) {
                    error_log('VC-Insure match_run failed: ' . $e->getMessage());
                    $this->respond(['success' => false, 'message' => 'จับคู่ไม่สำเร็จ (ตรวจว่ารัน migration 006 แล้ว)'], 500);
                }
                break;

            // POST ?p=rep_commit   body: { id, ack_mismatch? } — เจ้าหน้าที่ขึ้นไป: ยืนยันบันทึกผล REP จากตัวอย่าง
            case 'rep_commit':
                if (!$this->requireRole('staff')) break;
                $r = $this->postRep()->postCommit($input, $this->actor(), $this->ip());
                $this->respond($r, $r['success'] ? 200 : 400);
                break;

            // POST ?p=rep_discard   body: { id } — เจ้าหน้าที่ขึ้นไป: ยกเลิกตัวอย่างที่ยังไม่บันทึก
            case 'rep_discard':
                if (!$this->requireRole('staff')) break;
                $this->respond($this->postRep()->postDiscard($input, $this->actor(), $this->ip()));
                break;

            // POST ?p=pttype_sync — แอดมิน: ดึงรายการสิทธิ (pttype) จาก HOSxP
            case 'pttype_sync':
                if (!$this->requireRole('staff')) break;
                $this->respond($this->postScheme->postPttypeSync($this->actor(), $this->ip()));
                break;

            // POST ?p=pttype_save   body: { pttype, scheme_main, scheme_sub, track, deadline_rule } — แอดมิน
            case 'pttype_save':
                if (!$this->requireRole('staff')) break;
                $this->respond($this->postScheme->postPttypeSave($input, $this->actor(), $this->ip()));
                break;

            // POST ?p=scheme_save   body: { scheme_main, scheme_sub, name, payer, deadline_rule_default } — แอดมิน
            case 'scheme_save':
                if (!$this->requireRole('staff')) break;
                $this->respond($this->postScheme->postSchemeSave($input, $this->actor(), $this->ip()));
                break;

            // POST ?p=adp_item_save   body: { id?, flag, icode, note?, active? } — แอดมิน
            case 'adp_item_save':
                if (!$this->requireRole('staff')) break;
                $r = $this->adp()->save($input, $this->actor(), $this->ip());
                $this->respond($r, $r['success'] ? 200 : 400);
                break;

            // POST ?p=adp_item_delete   body: { id } — แอดมิน
            case 'adp_item_delete':
                if (!$this->requireRole('staff')) break;
                $r = $this->adp()->delete($input, $this->actor(), $this->ip());
                $this->respond($r, $r['success'] ? 200 : 400);
                break;

            // POST ?p=case_change_ack   body: { id: เคส, note? } — เจ้าหน้าที่ขึ้นไป: รับทราบว่าตรวจเคสที่แก้หลังส่งแล้ว (ธงหาย) · บันทึกลงบันทึกการใช้งาน
            case 'case_change_ack':
                if (!$this->requireRole('staff')) break;
                $r = $this->caseChange()->ack($input, $this->actor(), $this->ip());
                $this->respond($r, $r['success'] ? 200 : 400);
                break;

            // POST ?p=code_save   body: { kind: error|deny, code, description, fix? } — หัวหน้างานขึ้นไป
            case 'code_save':
                if (!$this->requireRole('lead')) break;
                $this->respond($this->post->postCodeSave($input, $this->actor(), $this->ip()));
                break;

            default:
                $this->fail(404, 'ไม่พบ action นี้');
        }
    }
}
