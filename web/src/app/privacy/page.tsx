import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "นโยบายความเป็นส่วนตัวและการใช้ AI",
  description:
    "รายละเอียดข้อมูลที่ PingKhana จัดเก็บ วิธีลบข้อมูล การใช้ Google Gemini AI และผู้ให้บริการโครงสร้างพื้นฐาน",
};

export default function PrivacyPage() {
  return (
    <article className="mx-auto max-w-2xl space-y-8 pb-6">
      <header>
        <Link
          href="/"
          className="-ml-2 inline-flex min-h-11 items-center px-2 text-sm whitespace-nowrap text-muted hover:text-fg"
        >
          ← กลับหน้าประกาศ
        </Link>
        <h1 className="mt-3 text-2xl leading-[1.3] font-semibold tracking-[-0.02em] text-balance sm:text-3xl">
          นโยบายความเป็นส่วนตัวและการใช้{"\u00A0"}AI
        </h1>
        <p className="mt-2 max-w-[65ch] text-sm leading-[1.6] text-pretty text-muted">
          PingKhana เป็นโปรเจกต์เพื่อช่วยนักศึกษาและครูไม่พลาดกำหนดส่งสำคัญ
          เราเก็บข้อมูลเท่าที่จำเป็นต่อการแจ้งเตือนและจดจำตัวกรองเท่านั้น
        </p>
      </header>

      <section className="space-y-3 rounded-2xl border border-line bg-surface p-5 shadow-card">
        <h2 className="text-lg font-semibold">1. ข้อมูลที่เราจัดเก็บ</h2>
        <ul className="list-disc space-y-2 pl-5 text-sm leading-[1.6] text-pretty">
          <li>
            <b>ผู้ใช้ LINE OA / LIFF:</b> เก็บเฉพาะ{" "}
            <code className="text-xs">LINE userId</code> ชั้นปี สาขา ประเภทประกาศ
            กลุ่มแหล่งข่าวที่เลือก และรายการประกาศที่คุณกดให้แจ้งเตือน
          </li>
          <li>
            <b>บัญชีเว็บ (ถ้าเลือกเข้าสู่ระบบด้วย Google):</b> เก็บอีเมล ชื่อ และรหัส{" "}
            <code className="text-xs">Google sub</code>{" "}
            เพื่อซิงก์แหล่งข่าวและแท็กที่ติดตามข้ามอุปกรณ์
          </li>
          <li>
            <b>คุกกี้และการจำค่าในเบราว์เซอร์:</b> คุกกี้{" "}
            <code className="text-xs">pk_follow</code> และ{" "}
            <code className="text-xs">pk_tags</code> ใช้จำแหล่งและแท็กที่คุณติดตามโดยไม่ต้องล็อกอิน
            และ <code className="text-xs">localStorage</code>{" "}
            ใช้จำโหมดสว่าง/มืดและสถานะการซิงก์
          </li>
        </ul>
      </section>

      <section className="space-y-3 rounded-2xl border border-line bg-surface p-5 shadow-card">
        <h2 className="text-lg font-semibold">2. การลบข้อมูลได้ทันที</h2>
        <ul className="list-disc space-y-2 pl-5 text-sm leading-[1.6] text-pretty">
          <li>
            <b>ในแชท LINE:</b> พิมพ์คำว่า <b>“ยกเลิก”</b> ในแชทบอท{" "}
            <span className="whitespace-nowrap">@524osura</span>{" "}
            หรือกดลบข้อมูลในหน้า <Link href="/liff" className="text-brand underline">ตั้งค่า LIFF</Link>{" "}
            ระบบจะลบข้อมูลโปรไฟล์และรายการเตือนทั้งหมดออกจากฐานข้อมูลทันที
          </li>
          <li>
            <b>บัญชี Google บนเว็บ:</b> กดปุ่ม <b>“ลบบัญชี”</b> ในหน้า{" "}
            <Link href="/account" className="text-brand underline">บัญชี</Link>{" "}
            เพื่อลบบัญชีออกจากระบบได้ทุกเมื่อ
          </li>
          <li>
            <b>คุกกี้ติดตาม:</b> ล้างคุกกี้ของเว็บไซต์ในเบราว์เซอร์ได้ตลอดเวลา
          </li>
        </ul>
      </section>

      <section className="space-y-3 rounded-2xl border border-line bg-surface p-5 shadow-card">
        <h2 className="text-lg font-semibold">3. การใช้ Google Gemini AI</h2>
        <p className="text-sm leading-[1.6] text-pretty">
          PingKhana ใช้{" "}
          <b>Google Gemini AI</b>{" "}
          ช่วยอ่านข้อความประกาศ รูปโปสเตอร์ และไฟล์ PDF สาธารณะเพื่อสรุปเนื้อหา
          แยกหมวดหมู่ และดึงวันปิดรับสมัครให้อ่านง่ายขึ้น
        </p>
        <p className="rounded-xl bg-surface-2 p-3 text-sm leading-[1.6] text-pretty text-muted">
          คำสรุปจาก AI อาจคลาดเคลื่อนได้ และ PingKhana ไม่ใช่ช่องทางทางการของคณะหรือมหาวิทยาลัย
          กรุณาตรวจสอบรายละเอียด วันปิดรับ และคุณสมบัติจากลิงก์ประกาศต้นทางทุกครั้ง
        </p>
      </section>

      <section className="space-y-3 rounded-2xl border border-line bg-surface p-5 shadow-card">
        <h2 className="text-lg font-semibold">4. ผู้ให้บริการโครงสร้างพื้นฐาน (Subprocessors)</h2>
        <ul className="list-disc space-y-1.5 pl-5 text-sm leading-[1.6] text-pretty">
          <li>
            <b>Vercel:</b> โฮสต์หน้าเว็บไซต์และจัดเก็บไฟล์ข้อมูลสำรอง (Blob Storage)
          </li>
          <li>
            <b>Render:</b> โฮสต์เซิร์ฟเวอร์ API และระบบดึงประกาศอัตโนมัติ
          </li>
          <li>
            <b>Neon:</b> ฐานข้อมูล PostgreSQL สำหรับจัดเก็บประกาศและการตั้งค่าเตือน
          </li>
          <li>
            <b>Google:</b> Gemini AI สำหรับประมวลผลประกาศสาธารณะ และ Google Sign-In (กรณีผู้ใช้เลือกใช้)
          </li>
          <li>
            <b>LINE:</b> ระบบรับส่งข้อความ LINE OA และหน้าตั้งค่า LIFF
          </li>
        </ul>
      </section>
    </article>
  );
}
