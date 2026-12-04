-- ยอดค่าใช้จ่ายของเคสแยกตามสถานะการชำระใน HOSxP (opitemrece.paidst) · ตารางขึ้นต้น insure_
--   pay_fund            = paidst 02 ลูกหนี้สิทธิ (เบิกกับกองทุน/ต้นสังกัด)
--   pay_self_claimable  = paidst 01 ชำระเองเบิกได้
--   pay_self_other      = paidst 03 ชำระเองเบิกไม่ได้
-- ส่วนที่เหลือ (ค้างชำระ/ส่วนลด/ไม่ระบุ) = income_total − สามยอดข้างบน
ALTER TABLE insure_claim_case
    ADD COLUMN pay_fund DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER paid_money,
    ADD COLUMN pay_self_claimable DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER pay_fund,
    ADD COLUMN pay_self_other DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER pay_self_claimable;
