-- เพิ่มคอลัมน์รหัสโรครอง (dx0–dx5 จาก vn_stat ของ HOSxP) คั่นด้วยจุลภาค เช่น Z304,E119
-- ใช้ร่วมกับ pdx ในการวิเคราะห์กองทุนที่ส่งเบิกได้ (models/fund_rules.php) เช่น PP / มะเร็ง / โรคเรื้อรัง / AE
ALTER TABLE insure_claim_case ADD COLUMN dx_other VARCHAR(100) NOT NULL DEFAULT '' AFTER pdx;
