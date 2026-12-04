-- แก้แล้วส่งใหม่: ผล REP ของ TRAN_ID เดียวกันที่ได้ REP ใหม่กว่า → ผลเดิมชี้ไปที่ผลล่าสุด (superseded_by = id ของผลล่าสุด)
-- NULL = ผลปัจจุบัน (นับในยอดเงิน/สถานะเคส/หน้าปัญหา REP) · ไม่ NULL = ผลเดิมที่ถูกแทนที่แล้ว (เก็บไว้เป็นประวัติ)
-- "ใหม่กว่า" = วันส่งของไฟล์ REP (ไม่มี = วันที่อัปโหลด) → เลข REP → ลำดับที่บันทึก · ตัวคำนวณ: models/rep_version.php (รันทุกครั้งที่จับคู่ REP)

ALTER TABLE insure_claim_result
    ADD COLUMN superseded_by BIGINT UNSIGNED NULL AFTER case_id,
    ADD KEY idx_result_superseded (superseded_by);
