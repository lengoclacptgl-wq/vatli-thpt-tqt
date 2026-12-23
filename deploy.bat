@echo off
chcp 65001 >nul
echo ================================================================
echo  TRIEN KHAI FIREBASE HOSTING - DU AN: vatli-thpt-tqt
echo  Truong THPT Tran Quoc Tuan - Phan hieu Phu Thien
echo ================================================================
echo.
where firebase >nul 2>nul
if %errorlevel% neq 0 (
  echo [1/3] Dang cai dat firebase-tools...
  call npm install -g firebase-tools
)
echo [2/3] Dang kiem tra dang nhap Firebase...
call firebase login
echo [3/3] Dang deploy len https://vatli-thpt-tqt.web.app ...
call firebase deploy --only hosting,firestore:rules --project vatli-thpt-tqt
echo.
echo HOAN TAT! Truy cap: https://vatli-thpt-tqt.web.app
pause
