<?php
/**
 * สัญญากลางของการอ่านข้อมูลจาก HIS (อ่านอย่างเดียว ห้ามเขียนกลับ)
 * ถ้าวันหน้าเปลี่ยน HIS ให้เพิ่ม implementation ใหม่ ส่วนอื่นของระบบไม่ต้องแก้
 *
 * เมธอดจะเพิ่มทีละรอบตามแผน (DEV-PLAN.md):
 *   S0: verifyUser, findUser (ล็อกอินด้วยรหัส HIS), getPttypeList   S2: getOpdVisits, ...   S3: getIpdAdmissions, ...
 *
 * ทุกเมธอดโยน PDOException ถ้าต่อ HIS ไม่ได้ — ผู้เรียกต้องจับแล้วตอบข้อความกลางๆ
 */
interface HisRepository
{
    /**
     * ตรวจชื่อผู้ใช้/รหัสผ่านกับบัญชีผู้ใช้ HIS
     *
     * @return array{username:string, name:string}|null  null = ไม่พบ / รหัสผิด / บัญชีถูกปิดใน HIS
     * @throws PDOException
     */
    public function verifyUser(string $username, string $password): ?array;

    /**
     * ค้นชื่อผู้ใช้ใน HIS (ไม่ตรวจรหัสผ่าน) — ให้แอดมินตรวจว่าพิมพ์ชื่อผู้ใช้ถูกก่อนเพิ่มเข้าระบบ
     *
     * @return array{username:string, name:string}|null
     * @throws PDOException
     */
    public function findUser(string $username): ?array;

    /**
     * ค้นรายชื่อผู้ใช้ HIS จากบางส่วนของชื่อผู้ใช้หรือชื่อ-สกุล (ไม่คืนรหัสผ่าน) — ให้ผู้จัดการผู้ใช้เลือกคนที่จะเพิ่มเข้าระบบ
     *
     * @return array<int, array{username:string, name:string, disabled:bool}>  เรียงตามชื่อ จำกัดจำนวน
     * @throws PDOException
     */
    public function searchUsers(string $term, int $limit = 30): array;

    /**
     * รายการสิทธิ (pttype) ทั้งหมดใน HIS พร้อมจำนวน visit ในช่วง N วันล่าสุด
     *
     * @return array<int, array{pttype:string, name:string, hipdata_code:string, isuse:?int, visit_count:int}>
     * @throws PDOException
     */
    public function getPttypeList(int $visitDays = 90): array;

    /**
     * visit OPD (ไม่รวมผู้ป่วยใน) ของสิทธิ (pttype) ที่ระบุ ในช่วงวันที่ [from, to] ('Y-m-d')
     * กรองวันที่ผิดปกติ (HOSxP มี visit ที่ vstdate เป็นปี 5353/2027) — to ต้องไม่เกินวันนี้
     *
     * @param string[] $pttypes รหัสสิทธิ
     * @return array<int, array<string,mixed>> vn, hn, vstdate, vsttime, pttype, hospmain, hospsub, dept, spclty, pdx, sex, age_y, cid,
     *         income, uc_money, paid_money, auth_code, claim_code, ucae_code, project_code
     * @throws PDOException
     */
    public function getOpdVisits(string $from, string $to, array $pttypes): array;

    /**
     * ค่าใช้จ่ายรวมรายหมวด (income) ต่อ visit OPD ในช่วงวันที่ — key = vn
     *
     * @return array<string, array<string, array{amount: float, items: int}>>
     * @throws PDOException
     */
    public function getOpdCharges(string $from, string $to): array;

    /**
     * ชื่อหมวดค่าใช้จ่าย (ตาราง income) — key = รหัสหมวด
     *
     * @return array<string,string>
     * @throws PDOException
     */
    public function getIncomeNames(): array;

    /**
     * ยอดค่าใช้จ่ายต่อ visit OPD แยกตามสถานะการชำระ (opitemrece.paidst) ในช่วงวันที่ — key = vn
     * fund = 02 ลูกหนี้สิทธิ · self_claimable = 01 ชำระเองเบิกได้ · self_other = 03 ชำระเองเบิกไม่ได้
     *
     * @return array<string, array{fund: float, self_claimable: float, self_other: float}>
     * @throws PDOException
     */
    public function getOpdPaySplit(string $from, string $to): array;

    /**
     * ชื่อ-สกุลและเลขบัตรประชาชนของผู้ป่วยตาม HN — อ่านสดจาก HOSxP ตอนแสดงหน้าจอเท่านั้น (ระบบนี้ไม่เก็บชื่อ-สกุล)
     *
     * @param string[] $hns
     * @return array<string, array{name: string, cid: string}> key = hn
     * @throws PDOException
     */
    public function getPatients(array $hns): array;

    /**
     * visit OPD ที่มีรายการค่ารักษา (opitemrece.icode) ตามรหัสที่ระบุ ในช่วงวันที่ — ใช้หา "รายการพิเศษ" ของ รพ. (ADP: ส่งยาถึงบ้าน/Telemed/LAB นอกหน่วย)
     *
     * @param string[] $icodes
     * @return array<string, string[]> key = vn → icode ที่พบ
     * @throws PDOException
     */
    public function getOpdSpecialItems(string $from, string $to, array $icodes): array;

    /**
     * ชื่อรายการ (ยา/เวชภัณฑ์/ค่าบริการ) ตามรหัส icode ใน HOSxP — ไม่พบรหัสจะไม่มี key นั้น
     *
     * @param string[] $icodes
     * @return array<string,string> icode => ชื่อรายการ
     * @throws PDOException
     */
    public function getItemNames(array $icodes): array;

    /**
     * สิทธิ/HN/วันที่/AN ของ visit ตามเลข vn — ใช้วินิจฉัยว่าทำไมผล REP ถึงชนกับเคสไม่เจอ (ไม่คืนชื่อ/เลขบัตร)
     *
     * @param string[] $vns
     * @return array<string, array{pttype:string, hn:string, vstdate:string, an:string}> key = vn (ที่ไม่พบจะไม่มี key)
     * @throws PDOException
     */
    public function getVisitsByVn(array $vns): array;

    /**
     * รายละเอียดของ visit เดียว (อ่านสดตอนผู้ใช้กดดู ไม่เก็บลงฐานของระบบ): การวินิจฉัย (พร้อมชื่อโรค) · รายการยา/หัตถการ/ค่าบริการรายตัว ·
     * สิทธิที่ลงทะเบียนใน visit นี้พร้อมหน่วยบริการและรหัสปิดสิทธิ — ไม่คืนชื่อ/เลขบัตร (ส่วนนั้นอยู่ที่ getPatients)
     * ส่วนย่อยที่อ่านไม่ได้ (เช่น ไม่มีตารางชื่อโรค) จะไม่พังทั้งก้อน — ใส่ไว้ใน warnings
     *
     * @return array{
     *   dx: array<int, array{code:string, name:string, primary:bool}>,
     *   items: array<int, array{icode:string, name:string, qty:float, unit_price:float, amount:float, paidst:string, income:string, income_name:string}>,
     *   items_total: float, items_count: int, items_truncated: bool,
     *   rights: array<int, array{pttype:string, pttype_name:string, used:bool, hospmain:string, hospmain_name:string, hospsub:string, hospsub_name:string, auth_code:string, claim_code:string, ucae_code:string, project_code:string}>,
     *   warnings: string[]
     * }
     * @throws PDOException เมื่อเชื่อมต่อ HOSxP ไม่ได้
     */
    public function getVisitDetail(string $vn): array;
}
