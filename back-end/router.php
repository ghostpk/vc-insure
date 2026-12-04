<?php
// ตัวช่วยสำหรับ `php -S` (dev เท่านั้น): php -S รู้จักแค่ไฟล์จริง จึงต้องชี้ /vc-insure/index.php มาที่ index.php
//   php -S localhost:8020 -t back-end back-end/router.php
if (preg_match('#^/vc-insure/index\.php#', $_SERVER['REQUEST_URI'])) {
    require __DIR__ . '/index.php';
    return true;
}
return false;
