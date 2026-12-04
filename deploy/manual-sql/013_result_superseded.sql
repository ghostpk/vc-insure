-- VC-Insure · migration 013 แบบรันมือ (phpMyAdmin / HeidiSQL / mysql client) — ใช้แทน `php bin/migrate.php` ได้
-- เลือกฐานข้อมูลของ VC-Insure (ค่า DB_NAME ใน .env ของ back-end) ก่อนรัน แล้วรันทั้งไฟล์ครั้งเดียว
--
-- ทำ 4 อย่าง:
--   1) เพิ่มคอลัมน์ insure_claim_result.superseded_by (ผล REP เดิมที่แก้แล้วส่งใหม่ ชี้ไปผลล่าสุดของ TRAN_ID เดียวกัน)
--   2) บันทึกว่ารัน 013 แล้ว (ถ้าวันหลังรัน php bin/migrate.php จะได้ไม่รันซ้ำ)
--   3) คำนวณ superseded_by ของ REP ที่อัปโหลดไว้แล้ว (ใหม่กว่า = วันส่ง REP → เลข REP → id)
--   4) ให้เคสชี้ผลปัจจุบันที่ใหม่สุด + อัปเดตสถานะเคส
-- ข้อ 3–4 ทำแบบเดียวกับปุ่ม "จับคู่ใหม่" จึงไม่ต้องกดปุ่มนั้นอีก · รันข้อ 3–4 ซ้ำได้ ผลเท่าเดิม
--
-- ถ้าข้อ 1 ขึ้น "Duplicate column name 'superseded_by'" = เคยรันแล้ว → ข้ามข้อ 1 แล้วรันส่วนที่เหลือได้เลย

-- 1) คอลัมน์ใหม่
ALTER TABLE insure_claim_result
    ADD COLUMN superseded_by BIGINT UNSIGNED NULL AFTER case_id,
    ADD KEY idx_result_superseded (superseded_by);

-- 2) บันทึกว่ารัน migration 013 แล้ว
CREATE TABLE IF NOT EXISTS insure_schema_migrations (
    filename   VARCHAR(190) NOT NULL PRIMARY KEY,
    applied_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO insure_schema_migrations (filename) VALUES ('013_result_superseded.sql');

-- 3) ผลเดิมของ TRAN_ID ที่มี REP ใหม่กว่า → ชี้ไปผลล่าสุด · ผลล่าสุด = NULL
UPDATE insure_claim_result r
JOIN (
    SELECT r2.tran_id,
           SUBSTRING_INDEX(GROUP_CONCAT(r2.id ORDER BY COALESCE(f.send_date, DATE(f.uploaded_at)) DESC, LENGTH(r2.rep_no) DESC, r2.rep_no DESC, r2.id DESC), ',', 1) AS head_id
    FROM insure_claim_result r2
    JOIN insure_rep_file f ON f.id = r2.rep_file_id
    WHERE r2.tran_id <> ''
    GROUP BY r2.tran_id
    HAVING COUNT(*) > 1
) h ON h.tran_id = r.tran_id
SET r.superseded_by = IF(r.id = h.head_id, NULL, h.head_id);

-- 4) เคสชี้ผลปัจจุบันที่ใหม่สุด และใช้สถานะจากผลนั้น
UPDATE insure_claim_case c
JOIN (
    SELECT r.case_id,
           SUBSTRING_INDEX(GROUP_CONCAT(r.id ORDER BY COALESCE(f.send_date, DATE(f.uploaded_at)) DESC, LENGTH(r.rep_no) DESC, r.rep_no DESC, r.id DESC), ',', 1) AS last_id
    FROM insure_claim_result r
    JOIN insure_rep_file f ON f.id = r.rep_file_id
    WHERE r.case_id IS NOT NULL AND r.superseded_by IS NULL
    GROUP BY r.case_id
) l ON l.case_id = c.id
JOIN insure_claim_result r ON r.id = l.last_id
SET c.result_id = r.id, c.status = r.status, c.matched_at = COALESCE(c.matched_at, NOW())
WHERE c.result_id IS NULL OR c.result_id <> r.id OR c.status <> r.status;

-- ตรวจผล: จำนวนผล REP ที่ถูกแทนที่ (แก้แล้วส่งใหม่) — 0 ได้ถ้ายังไม่เคยมีการส่งใหม่
SELECT COUNT(*) AS superseded_results FROM insure_claim_result WHERE superseded_by IS NOT NULL;
