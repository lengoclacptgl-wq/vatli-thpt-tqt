# Cổng học tập & quản trị Vật lí – Công nghệ (THPT Trần Quốc Tuấn - Phân hiệu Phú Thiện)

Gói mã nguồn tĩnh chuẩn **Firebase Hosting** cho dự án Firebase **`vatli-thpt-tqt`** (đích: `https://vatli-thpt-tqt.web.app`).

## Cấu trúc thư mục

```text
.
├── .firebaserc              # Trỏ mặc định vào project ID: vatli-thpt-tqt
├── firebase.json            # Cấu hình Firebase Hosting (public/) & Firestore Rules
├── firestore.rules          # Quy tắc Firestore cho 6 collection đồng bộ thời gian thực
├── deploy.bat               # Nhấp đúp trên Windows để triển khai nhanh
└── public/
    ├── index.html           # Ứng dụng 2 cổng đăng nhập & 4 phân hệ quản trị + học sinh
    ├── banner-vatli-congnghe.png
    ├── firebase-sync.js     # Đồng bộ Firebase App, Analytics & Cloud Firestore (vatli-thpt-tqt)
    ├── word-export.js       # Xuất 3 file Word (.docx) chuẩn A4, Times New Roman
    └── vendor/
        └── docx.iife.js     # Thư viện docx đóng gói cục bộ (không phụ thuộc CDN ngoài)
```

## Hướng dẫn triển khai lên `https://vatli-thpt-tqt.web.app` (chỉ mất ~1 phút)

### Cách 1: Chạy trực tiếp trên máy tính Windows (nhanh nhất)
1. Cài [Node.js](https://nodejs.org/) (nếu máy chưa có).
2. Tải mã nguồn về máy: bấm **Code → Download ZIP** (hoặc chạy `git clone https://github.com/lengoclacptgl-wq/vatli-thpt-tqt.git`).
3. Giải nén và nhấp đúp chạy tệp **`deploy.bat`**, hoặc mở Terminal trong thư mục vừa giải nén và chạy:
   ```bash
   npm install -g firebase-tools
   firebase login
   firebase deploy --only hosting,firestore:rules --project vatli-thpt-tqt
   ```
4. Sau khi hoàn tất, trang web hoạt động chính thức tại:
   - **https://vatli-thpt-tqt.web.app**
   - **https://vatli-thpt-tqt.firebaseapp.com**

### Cách 2: Tự động triển khai bằng GitHub Actions (đã cấu hình sẵn)
Kho lưu trữ đã có sẵn tệp `.github/workflows/deploy.yml`. Bạn chỉ cần thêm 1 Secret duy nhất:
1. Vào **Firebase Console → `vatli-thpt-tqt` → Project Settings → Service accounts → Generate new private key** để tải tệp `.json` của Service Account (mở bằng Notepad và copy toàn bộ nội dung).
2. Vào GitHub **`lengoclacptgl-wq/vatli-thpt-tqt` → Settings → Secrets and variables → Actions → New repository secret**:
   - **Name:** `FIREBASE_SERVICE_ACCOUNT_VATLI_THPT_TQT`
   - **Secret:** Dán toàn bộ nội dung tệp `.json` vừa tải → bấm **Add secret**.
3. Từ giờ mỗi khi push code lên nhánh `main` (hoặc bấm **Actions → Deploy to Firebase Hosting → Run workflow**), trang web sẽ tự động xuất bản lên **https://vatli-thpt-tqt.web.app**.
