## LAGUS3 Breadboard

เว็บสแตติกสำหรับ Morse Decoder C/N และผังต่อ Breadboard 8 แผ่น อ้างอิงวงจร LAGUS3 และเว็บไซต์ต้นทาง commit **15da4cd** หน้าหลักมี 9 แท็บ ส่วนผังใหม่เปิดได้ที่ [breadboard.html](breadboard.html)

- [รายการรูเสียบและเส้นทางสาย](breadboard-layout.json)
- [ผลทดสอบและข้อจำกัดของแบบ](TEST-RESULTS.md)
- [ไฟล์ Quartus](LAGUS3_Quartus.zip)

เปิดจากเครื่องด้วย Python 3.10+ ในโฟลเดอร์นี้แล้วเข้า http://127.0.0.1:8765/

    python -m http.server 8765 --bind 127.0.0.1

คำสั่งตรวจผังและตรรกะ ใช้ Node.js 20+ กับ Python 3.10+

    python tools/build-layout.py --check
    python tests/test-layout.py
    node --test tests/breadboard-logic.test.mjs

รันทดสอบเบราว์เซอร์ด้วย Python Playwright และ Chrome ที่ติดตั้งไว้

    python -m pip install playwright
    python tests/web-smoke.py http://127.0.0.1:8765/

ข้อมูลขาเกตต้นทางใน tools/source-netlist.json ใช้สร้าง breadboard-layout.json ซ้ำด้วย python tools/build-layout.py ภาพ 3D โหลด Three.js เมื่อเปิดโหมด ส่วนผัง 2D ตารางสายและใบพิมพ์ใช้ได้แม้เปิด 3D ไม่ได้
