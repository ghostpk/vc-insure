# HOSxP ของ รพ.วชิระภูเก็ต — ผลตรวจโครงสร้างจริง

ตรวจเมื่อ **19 พ.ย. 2569** ด้วยข้อมูลเชื่อมต่อที่ตั้งใน `back-end/.env` (user อ่านอย่างเดียว) โดยอ่านเฉพาะ `information_schema`, ตารางรหัสสิทธิ `pttype` และยอดนับรวม — **ไม่ได้อ่านข้อมูลผู้ป่วย และไม่ได้อ่านค่ารหัสผ่านของใคร** (ดูเฉพาะรูปแบบ/ความยาวแบบสถิติรวม)

## ยืนยันแล้ว

| เรื่อง | ผลที่พบ |
|---|---|
| ชนิดฐานข้อมูล | **PostgreSQL 14.15** พอร์ต 5432 (ไม่ใช่ MySQL) ฐานเข้ารหัส WIN874 → ต้องตั้ง `client_encoding=UTF8` · PHP ต้องเปิด `pdo_pgsql` |
| `opduser` | มีคอลัมน์ `loginname`, `name`, `password`, `passweb` (varchar 250), `account_disable` (char 1), `accessright`, `groupname`, `entryposition` — ผู้ใช้ราว 7,000 บัญชี |
| รูปแบบ `passweb` | hex 32 ตัว (md5) ใน 7,043 บัญชี · ว่าง 10 · ผิดรูปแบบ 1 → ตรงกับที่โค้ดล็อกอินสมมติ (`md5(รหัสผ่าน)`) **แต่ยังไม่ได้ลองล็อกอินด้วยรหัสจริง** ต้องให้ `sanc` ทดสอบ |
| `pttype` | 436 สิทธิ · คอลัมน์ `pttype` (char 2), `name`, `isuse` (char 1), `hipdata_code` (varchar 6), `pcode`, `hipdata_pttype` (char 3), `uc`, `pttype_group1/2` · อ่านรายการได้ใน 0.5 วินาที |
| `ovst` | `vn` varchar(13) — เลข 12 หลัก = SEQ NO ใน REP · `hn`, `an` (ว่าง/NULL = ผู้ป่วยนอก), `vstdate` (date), `vsttime`, `pttype` char(2), `hospmain`, `hospsub`, `main_dep`, `spclty` · index `(vstdate, vn)` |
| `vn_stat` | `vn`, `pdx`, `income`, `uc_money`, `paid_money`, `rcpt_money`, `cid`, `age_y`, `sex`, `pttype`, `inc01`–`inc17` · index `vstdate` |
| `visit_pttype` | `vn`, `pttype`, `auth_code`, `claim_code`, `nhso_ucae_type_code`, `project_code`, `pttype_order` (ใช้สิทธิลำดับแรก) |
| `opitemrece` | `vn`, `icode`, `qty`, `unitprice`, `sum_price`, `income`, `paidst`, `vstdate` (มี index) · `income` (ตาราง) = รหัสหมวด + `name` |
| `paidst` (opitemrece.paidst) | 00 ค้างชำระ · **01 ชำระเองเบิกได้** · **02 ลูกหนี้สิทธิ** (เบิกกับกองทุน) · **03 ชำระเองเบิกไม่ได้** · 04 ส่วนลดเงินสด — ผลรวม 01+03 ≈ `vn_stat.paid_money` |
| `patient` | `hn` varchar(9) (index `patient_hn_idx`), `pname`, `fname`, `lname`, `cid` varchar(13), `passport_no`, `birthday`, `sex` |
| ปริมาณ OPD | สิทธิ UCS ราว 1,650–1,970 visit/วันทำการ |
| ข้อมูลสกปรก | มี visit ที่ `vstdate` เป็น 5353-07-14 และ 2027-06-26 → ตัวดึงจำกัดช่วงวันที่ไม่เกินวันนี้ |
| ข้อควรระวัง PostgreSQL | เทียบข้อความแยกตัวพิมพ์ (ใช้ LOWER) · `char(n)` มีช่องว่างท้าย (TRIM) · ตั้ง `statement_timeout` และ read-only ทุกการเชื่อมต่อ |
| hipdata_code ที่พบ | UCS 57 สิทธิ · SSS 22 · OFC 15 · LGO 3 · BKK 2 · FWF 3 · SSI 1 · OTH 47 · PVT 3 · STP 3 · BMT 2 · NRH 1 · ว่าง 276 (ส่วนใหญ่ชื่อ "ฮ-(ยกเลิก)") |
| สิทธิที่เลิกใช้ | `isuse='N'` 305 จาก 436 สิทธิ → หน้าตั้งค่าซ่อนไว้ตั้งต้น |

## ยังไม่ได้ตรวจ (ทำใน S2 ก่อนเขียนตัวดึงเคส)

- ตารางผู้ป่วยใน (IPD): `ipt`, `an_stat`, `iptdiag` ฯลฯ ตาม DESIGN §4.3 (ทำใน S3) · OPD ตรวจแล้วข้างบน
- ความหมายของ `pttype.hipdata_pttype` (char 3) — อาจเป็นรหัสสิทธิย่อยของ สปสช. ใช้เดาสิทธิย่อยอัตโนมัติได้
- รหัส icode 3034119 / 3032990 / 3034580 (ADP พิเศษ — doc/PP-AND-ADP.md) ในตารางรายการค่ารักษา
- สิทธิ SELECT ของ user `.env` ต่อตารางที่เหลือ และต่อ **replica** หรือเครื่องหลัก (ควรเป็น replica)

## ข้อควรระวังที่พบ (PostgreSQL)

- เทียบข้อความแยกตัวพิมพ์ → ค้นชื่อผู้ใช้ด้วย `LOWER()`
- `char(n)` เติมช่องว่างท้าย → `trim()` ก่อนใช้เป็นคีย์
- ตั้ง `statement_timeout` (20 วินาที) และ `default_transaction_read_only = on` ทุกครั้งที่ต่อ — โค้ดทำให้แล้วใน `connect.php`
