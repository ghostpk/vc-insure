-- ล็อกอินด้วยรหัสผ่านของ HOSxP + บทบาท superadmin + ตารางนับการใส่รหัสผิด
-- กฎ: ผู้ใช้ต้อง "ถูกเพิ่มชื่อ" ใน insure_app_user ก่อนถึงเข้าระบบได้ แม้รหัสผ่าน HOSxP จะถูกต้อง
--   auth_source = his   ตรวจรหัสผ่านกับ HOSxP (ไม่เก็บรหัสผ่านในระบบนี้ password_hash เป็น NULL)
--   auth_source = local ตรวจกับ password_hash ในระบบนี้ (สำรองกรณี HOSxP ล่ม — superadmin สร้างได้เท่านั้น)
-- failed_count/locked_until เลิกใช้ → ย้ายไปนับใน insure_login_fail (นับได้ทั้งชื่อที่ยังไม่อยู่ในระบบ)

ALTER TABLE insure_app_user
    MODIFY role ENUM('viewer','staff','lead','admin','superadmin') NOT NULL DEFAULT 'viewer',
    MODIFY password_hash VARCHAR(255) NULL,
    ADD COLUMN auth_source ENUM('his','local') NOT NULL DEFAULT 'his' AFTER role,
    DROP COLUMN failed_count,
    DROP COLUMN locked_until;

UPDATE insure_app_user SET auth_source = 'local' WHERE password_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS insure_login_fail (
    id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    username  VARCHAR(50)     NOT NULL,
    ip        VARCHAR(45)     NOT NULL DEFAULT '',
    at        DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_loginfail_user (username, at),
    KEY idx_loginfail_ip (ip, at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ผู้ดูแลสูงสุดคนแรก: sanc (เข้าด้วยรหัสผ่าน HOSxP ไม่มีรหัสผ่านในระบบนี้)
INSERT INTO insure_app_user (username, fullname, role, auth_source, password_hash, active)
VALUES ('sanc', 'sanc (ผู้ดูแลสูงสุด)', 'superadmin', 'his', NULL, 1)
ON DUPLICATE KEY UPDATE role = 'superadmin', active = 1;
