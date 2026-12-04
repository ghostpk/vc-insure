-- ธงรายการพิเศษของ รพ. ที่พบในค่าใช้จ่ายของเคส (ดู doc/PP-AND-ADP.md §2) คั่นด้วยจุลภาค เช่น DRUG_DELIVERY,TELEMED
-- ใช้ประกอบการวิเคราะห์ "กองทุนที่ส่งเบิกได้" (models/fund_rules.php)
ALTER TABLE insure_claim_case ADD COLUMN adp_flags VARCHAR(100) NOT NULL DEFAULT '' AFTER project_code;
