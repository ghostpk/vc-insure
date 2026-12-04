<?php
// กัน PHP fatal error (ไฟล์ขาด, ส่วนขยายไม่ครบ, ไวยากรณ์ไม่รองรับเวอร์ชัน) ตอบ 500 body ว่าง ซึ่งหน้าบ้านอ่านไม่ได้และวินิจฉัยยาก
// → ตอบ JSON เสมอ (กฎเหล็กข้อ 4) · APP_DEBUG=true แนบชื่อไฟล์/บรรทัด/ข้อความเพื่อวินิจฉัย (production ต้องปิด)
// ลงทะเบียนก่อน require อื่นทั้งหมด เพื่อให้จับกรณี require ไฟล์ไม่เจอได้ด้วย
register_shutdown_function(static function () {
    $e = error_get_last();
    if ($e === null || !in_array($e['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR, E_USER_ERROR], true)) {
        return;
    }
    if (!headers_sent()) {
        http_response_code(500);
        header('Content-Type: application/json');
    }
    $body = ['success' => false, 'message' => 'เกิดข้อผิดพลาดภายในระบบ กรุณาแจ้งผู้ดูแล (ดู error log ของเซิร์ฟเวอร์)'];
    if (class_exists('Config', false) && Config::getBool('APP_DEBUG', false)) {
        $body['debug'] = ['error' => $e['message'], 'file' => basename($e['file']), 'line' => $e['line'], 'php' => PHP_VERSION];
    }
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
});

// ใช้ __DIR__ เพื่อไม่ให้ path พังเมื่อ working directory ไม่ใช่โฟลเดอร์นี้
require_once __DIR__ . '/Config.php';
require_once __DIR__ . '/src/JWT.php';
require_once __DIR__ . '/src/Key.php';
require_once __DIR__ . '/src/SignatureInvalidException.php';
require_once __DIR__ . '/src/BeforeValidException.php';
require_once __DIR__ . '/src/ExpiredException.php';

use Firebase\JWT\JWT;
use Firebase\JWT\Key;
use Firebase\JWT\ExpiredException;
use Firebase\JWT\BeforeValidException;
use Firebase\JWT\SignatureInvalidException;

// production ตั้ง APP_DEBUG=false ไม่งั้น PHP warning จะปนลงใน JSON แล้วหน้าบ้าน parse ไม่ได้
$appDebug = Config::getBool('APP_DEBUG', false);
ini_set('display_errors', $appDebug ? '1' : '0');
ini_set('display_startup_errors', $appDebug ? '1' : '0');
ini_set('log_errors', '1');
error_reporting(E_ALL);

header('Content-Type: application/json');

// ── CORS (ต้องตั้งก่อน require controller เสมอ — ดูหมายเหตุด้านล่าง) ──────────
$allowedOrigins = array_values(array_filter(array_map(
    'trim',
    explode(',', (string) Config::get('CORS_ALLOWED_ORIGINS', 'http://localhost:5180'))
)));

function isAllowedOrigin($origin, $allowedOrigins)
{
    foreach ($allowedOrigins as $allowed) {
        if (strpos($allowed, '*') !== false) {
            $pattern = str_replace('\*', '.*', preg_quote($allowed, '/'));
            if (preg_match('/^' . $pattern . '$/', $origin)) {
                return true;
            }
        } elseif ($origin === $allowed) {
            return true;
        }
    }
    return false;
}

$requestOrigin = isset($_SERVER['HTTP_ORIGIN']) ? $_SERVER['HTTP_ORIGIN'] : '';

// Origin ว่าง = เรียกจาก proxy ฝั่งเซิร์ฟเวอร์ (ไม่มี Origin) จึงต้องยอมให้ผ่าน
if ($requestOrigin === '' || isAllowedOrigin($requestOrigin, $allowedOrigins)) {
    if ($requestOrigin !== '') {
        header("Access-Control-Allow-Origin: $requestOrigin");
        header('Vary: Origin');
        header('Access-Control-Allow-Credentials: true');
    }
    header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Authorization');
    header('Access-Control-Expose-Headers: X-Refresh-Token'); // token ใหม่ของเซสชัน (ดู InsureController)

    if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
        exit(0);
    }
} else {
    http_response_code(403);
    echo json_encode(['success' => false, 'message' => 'Origin not allowed'], JSON_UNESCAPED_UNICODE);
    exit;
}

// ต้อง require หลังตั้ง CORS เสมอ — controller ดึง connect.php ซึ่งอาจ exit ตอนต่อ DB ไม่ติด
// ถ้ายังไม่ได้ตั้ง CORS ผู้ใช้จะเห็นเป็น "CORS error" แทนข้อความจริง
require_once __DIR__ . '/InsureController.php';

// ── ข้อมูลเส้นทาง ───────────────────────────────────────────────
// parse_url ตัด query string ออก ไม่งั้นส่วนท้าย path จะติด "?p=..."
$requestPath     = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$requestUri      = explode('/', trim($requestPath, '/'));
$requestMethod   = $_SERVER['REQUEST_METHOD'];
$requestedAction = isset($_GET['p']) ? (string) $_GET['p'] : '';

if (($requestUri[0] ?? '') !== 'vc-insure') {
    http_response_code(404);
    echo json_encode(['success' => false, 'message' => 'ไม่พบเส้นทางนี้'], JSON_UNESCAPED_UNICODE);
    exit();
}
if ($requestedAction === '') {
    http_response_code(400);
    echo json_encode(['success' => false, 'message' => 'ไม่ได้ระบุ action (?p=)'], JSON_UNESCAPED_UNICODE);
    exit();
}

/** ค้นหา header แบบไม่สนตัวพิมพ์เล็ก/ใหญ่ (Fetch API ส่ง "authorization" ตัวเล็ก curl ส่ง "Authorization") */
function findHeader(string $name)
{
    $serverKey = 'HTTP_' . strtoupper(str_replace('-', '_', $name));
    foreach ([$serverKey, 'REDIRECT_' . $serverKey] as $key) {
        if (!empty($_SERVER[$key])) {
            return $_SERVER[$key];
        }
    }
    if (function_exists('apache_request_headers')) {
        foreach (apache_request_headers() as $n => $value) {
            if (strcasecmp($n, $name) === 0 && $value !== '') {
                return $value;
            }
        }
    }
    foreach ($_SERVER as $n => $value) {
        if (strcasecmp($n, $serverKey) === 0 && !empty($value)) {
            return $value;
        }
    }
    return null;
}

// ── เส้นทางสาธารณะ (ไม่มี JWT กัน จึงต้องมีด่านของตัวเอง) ───────────────
$isPublic = ($requestMethod === 'POST' && in_array($requestedAction, InsureController::PUBLIC_POST, true))
    || ($requestMethod === 'GET' && in_array($requestedAction, InsureController::PUBLIC_GET, true));

if ($isPublic) {
    // ถ้าตั้ง INTERNAL_PROXY_SECRET (production) ต้องมี header ลับจาก proxy สาธารณะ
    // เว้นว่าง = ข้ามการเช็ค (dev local ที่ไม่ได้ผ่าน proxy) เทียบด้วย hash_equals กัน timing attack
    $proxySecret = (string) Config::get('INTERNAL_PROXY_SECRET', '');
    if ($proxySecret !== '' && !hash_equals($proxySecret, (string) findHeader('X-Internal-Proxy-Key'))) {
        http_response_code(403);
        echo json_encode(['success' => false, 'message' => 'Forbidden'], JSON_UNESCAPED_UNICODE);
        exit();
    }

    try {
        (new InsureController())->processRequest($requestMethod, $requestedAction, null, null);
    } catch (Throwable $e) {
        error_log('VC-Insure public route failed: ' . $e->getMessage());
        http_response_code(500);
        echo json_encode(['success' => false, 'message' => 'เกิดข้อผิดพลาดภายในระบบ'], JSON_UNESCAPED_UNICODE);
    }
    exit();
}

// ── ด่าน JWT ────────────────────────────────────────────────────
$authHeader = findHeader('Authorization');
if (!$authHeader || !preg_match('/^\s*Bearer\s+(\S+)/i', $authHeader, $matches)) {
    http_response_code(401);
    echo json_encode(['success' => false, 'code' => 'token_missing', 'message' => 'กรุณาเข้าสู่ระบบ'], JSON_UNESCAPED_UNICODE);
    exit();
}
$jwt = $matches[1];

$secretKey = (string) Config::get('JWT_SECRET', '');
if (strlen($secretKey) < 32) {
    error_log('VC-Insure: JWT_SECRET is missing or shorter than 32 characters');
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'ระบบยังตั้งค่าไม่สมบูรณ์ กรุณาติดต่อผู้ดูแล'], JSON_UNESCAPED_UNICODE);
    exit();
}

// try #1 ครอบ "เฉพาะ" JWT::decode เท่านั้น — ถ้าเอา routing เข้ามาไว้ด้วย exception ใดๆ จากโค้ดแอป
// จะถูกตอบเป็น 401 แล้วหน้าบ้านเด้งผู้ใช้ออกทั้งที่ token ยังดีอยู่
try {
    JWT::$leeway = Config::getInt('JWT_LEEWAY_SECONDS', 300); // เผื่อนาฬิกาเหลื่อม
    $decoded = JWT::decode($jwt, new Key($secretKey, 'HS512'));
} catch (ExpiredException $e) {
    http_response_code(401);
    echo json_encode(['success' => false, 'code' => 'token_expired', 'message' => 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่'], JSON_UNESCAPED_UNICODE);
    exit();
} catch (BeforeValidException $e) {
    http_response_code(401);
    echo json_encode(['success' => false, 'code' => 'token_not_yet_valid', 'message' => 'เซสชันยังไม่เริ่มใช้งาน ตรวจเวลาของเครื่อง'], JSON_UNESCAPED_UNICODE);
    exit();
} catch (Throwable $e) {
    // SignatureInvalidException และ token พังรูปแบบอื่นๆ
    http_response_code(401);
    echo json_encode(['success' => false, 'code' => 'token_invalid', 'message' => 'เซสชันไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่'], JSON_UNESCAPED_UNICODE);
    exit();
}

// try #2: routing — ล้มเหลวคือ 500 เท่านั้น ห้าม 401 และต้อง catch Throwable (ครอบ TypeError/Error ด้วย)
try {
    $controller = new InsureController();
    $controller->setAuthUser(isset($decoded->data) ? (array) $decoded->data : null, isset($decoded->iat) ? (int) $decoded->iat : 0);
    $controller->processRequest(
        $requestMethod,
        $requestedAction,
        isset($_GET['t']) ? $_GET['t'] : null,
        isset($_GET['q']) ? $_GET['q'] : null
    );
} catch (Throwable $e) {
    error_log('VC-Insure request failed: ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    http_response_code(500);
    $body = ['success' => false, 'message' => 'เกิดข้อผิดพลาดภายในระบบ'];
    if ($appDebug) {
        $body['debug'] = ['error' => $e->getMessage(), 'file' => basename($e->getFile()), 'line' => $e->getLine()];
    }
    echo json_encode($body, JSON_UNESCAPED_UNICODE);
}
