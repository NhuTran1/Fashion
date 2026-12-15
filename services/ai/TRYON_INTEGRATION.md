
# Thử đồ AI trên intergration-b

Web dùng http://localhost:8082/thu-do và http://localhost:8082/thu-do-truc-tiep. Cấu hình local dùng API 3001, gateway Colab 3106 và MySQL 3308. Mở Web bằng localhost để phiên đăng nhập hoạt động.

## Chuẩn bị catalog

MySQL riêng đã được khởi tạo trên máy này và catalog NS đã được nạp. Nếu cần mở lại MySQL sau khi khởi động lại máy, chạy từ thư mục gốc và giữ cửa sổ này mở:

    & 'C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqld.exe' --no-defaults "--datadir=$PWD\storage\local\mysql-dev-3308\data" --port=3308 --bind-address=127.0.0.1 --mysqlx=OFF --console

Phần thiết lập dưới đây dành cho bản sao mới. Nếu chưa có MySQL riêng trên 3308, khởi động Docker Desktop rồi chạy `docker compose -p intergration-b up -d mysql`. Từ thư mục gốc chạy:

    npm.cmd ci
    node --env-file=.env node_modules/prisma/build/index.js migrate deploy --config apps/api/prisma.config.ts
    npm.cmd run test:prepare -w apps/api
    node --env-file=.env apps/api/dist/seed.js

Chạy `npm.cmd run start -w apps/api` ở một terminal. Để nhập catalog NS và tạo manifest từ catalog đó, chạy ở terminal khác:

    node --env-file=.env samples/catalog-demo/import.mjs
    node --env-file=.env scripts/prepare-tryon-assets.cjs

Script đối chiếu màu và nội dung ảnh với fixture của hai áo thun trắng và quần Chino be. Để thêm mẫu, xác nhận ảnh flat-lay và điền ID của đúng sản phẩm, biến thể và ảnh theo [giao thức manifest](COLAB_DEV.md). Script giữ lại manifest hiện có.

## Mở Web và Colab

Dừng API dev vừa dùng để nhập catalog. Chạy một trong hai lệnh tại thư mục gốc:

    powershell -ExecutionPolicy Bypass -File .\scripts\start-tryon-dev.ps1 -Leffa
    powershell -ExecutionPolicy Bypass -File .\scripts\start-tryon-dev.ps1

Với Leffa, mở [namzio_leffa_v6.ipynb](namzio_leffa_v6.ipynb) và chạy cell worker trên Colab T4. Leffa VITON-HD dùng cho áo. Lệnh thứ hai chạy cùng [namzio_colab_worker.ipynb](namzio_colab_worker.ipynb) để thử áo và quần bằng FASHN. Hai Colab Secrets phải trùng .env của bản đích. Nếu bản gốc đang mở cùng ngrok dev domain, dừng tunnel cũ trước khi dùng launcher. Chờ WORKER_READY rồi đăng nhập bằng tài khoản Customer đã seed. Kiểm tra `GET /api/v1/tryon/config` để xem workerReady và danh sách SKU.

Chế độ FASHN/FastAPI tiếp tục dùng TRYON_ENABLED=true và AI_SERVICE_URL. Với CatVTON, đặt TRYON_PROVIDER=catvton cho NestJS và FastAPI rồi cấu hình COLAB_VTON_URL. Chế độ này cho phép ảnh nền và prompt. Luồng tách trang phục Admin dùng FastAPI với AI_SERVICE_TOKEN và COLAB_VTON_URL.

## Android

Giữ API/gateway worker đang chạy. Kết nối điện thoại USB, bật USB debugging và chạy:

    adb reverse tcp:3001 tcp:3001
    adb reverse tcp:8083 tcp:8083
    $env:EXPO_PUBLIC_USE_MOCK='false'
    $env:EXPO_PUBLIC_API_BASE_URL='http://127.0.0.1:3001/api/v1'
    npm.cmd exec --workspace apps/mobile -- expo start --port 8083 --localhost

Mở app Expo SDK 58 hoặc development build có Expo Camera. Vào Phòng thử đồ AI, chọn SKU, chụp với hẹn giờ 0/5/10/30 giây, xem ảnh gốc rồi xác nhận consent. Khi có kết quả, vuốt để đổi giữa ảnh gốc và ảnh AI. Trong Studio, dùng **Xóa kết quả** hoặc **Xóa ảnh và kết quả** để dọn ảnh.
