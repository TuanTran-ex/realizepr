# Chia sẻ trang review với team qua CI

Agent của tác giả viết file dữ liệu review và commit cùng pull request. CI dựng một trang tĩnh từ file đó, đăng tải và giữ **một** comment trên PR chứa link. Người review đọc trang rồi bấm duyệt trên GitHub.

## Cài đặt cho một repository

```bash
cd your-project
realizepr init --ci                          # cách đăng: artifact (mặc định)
realizepr init --ci --publisher cloudflare   # hoặc: pages
```

Lệnh này ghi `.github/workflows/realizepr.yml` (và `realizepr.config.json` cùng `.realizepr/` nếu chưa có). Hãy commit chúng.

## Quy trình hằng ngày

1. Mở pull request.
2. `realizepr scaffold <owner/repo> <pr>`, điền `.realizepr/data/<repo>-<pr>.json` (xem `AUTHORING.md`), rồi chạy `realizepr check <owner/repo> <pr>` đến khi thoát mã 0.
3. Commit file đó vào nhánh của PR và push. CI comment link và dựng lại trang ở mỗi lần push sau.

Trang review không bắt buộc. PR không có file dữ liệu sẽ nhận một comment nhắc và check vẫn xanh. File dữ liệu không qua được `check` thì job thất bại.

### Lời nhắc

CI chạy `realizepr ci-missing` khi không tìm thấy file dữ liệu. Lệnh này comment cách thêm trang; khi file được push, link trang thay cho comment đó. PR mới thường nhận lời nhắc một lần, vì tên file chứa số PR.

Không nhắc với PR nháp (draft), PR từ fork hoặc PR do bot mở. Muốn tắt, đặt `ci.remindMissing`: thêm `"ci": { "remindMissing": false }` vào `realizepr.config.json`.

Để agent của tác giả viết file ngay khi PR được mở, xem "Tự động hoá với agent" trong [ADOPTING.md](ADOPTING.md).

Workflow cài từ trước sẽ không nhắc: chạy lại `realizepr init --ci` (kèm `--publisher` bạn đang dùng) để cập nhật. Bản cập nhật giữ lại workflow bạn đã sửa và cho biết nó khác bao nhiêu; xem "Cập nhật và gỡ cài đặt" trong `ADOPTING.md`.

### Bắt buộc có trang

Mặc định trang là tuỳ chọn và check luôn xanh. Muốn bắt buộc, thêm `"ci": { "requirePage": true }` vào `realizepr.config.json` (mặc định `false`). Khi đó PR chưa có trang nhận comment "Review page required" và check đỏ kèm hướng dẫn tạo trang. PR nháp, PR từ fork và PR của bot vẫn được bỏ qua. CI đọc thiết lập này từ nhánh gốc nên PR không tự tắt được bằng cách sửa config của mình. Giá trị phải là `true` hoặc `false`; giá trị khác làm build dừng và nêu tên trường.

## Các cách đăng trang

### artifact (mặc định)
Không cần cài đặt hay secret. Trang là một file HTML đính kèm vào lần chạy workflow. Người review mở lần chạy từ comment, tải file về và mở bằng trình duyệt. Chỉ người có quyền truy cập repository mới tải được.

### cloudflare (Cloudflare Pages)
1. Tạo một dự án Pages (kiểu direct upload).
2. Thêm biến repository `CLOUDFLARE_PAGES_PROJECT` và các secret `CLOUDFLARE_API_TOKEN` (quyền sửa Pages) và `CLOUDFLARE_ACCOUNT_ID`.
3. **Đặt dự án sau Cloudflare Access** (Zero Trust, Access, Applications), gồm cả các bản preview. Nếu không, URL preview là công khai.

Mỗi PR có địa chỉ `https://pr-<number>.<project>.pages.dev`. PR từ fork bị bỏ qua.

### pages (GitHub Pages)
Đẩy mỗi trang vào `pr-<number>/index.html` trên nhánh `gh-pages`. Hãy bật Pages cho nhánh đó. **Với repository riêng tư, muốn giới hạn người đọc trang thì cần gói GitHub hỗ trợ kiểm soát truy cập Pages riêng tư; nếu không, trang là công khai.** PR từ fork bị bỏ qua.

## Trang tĩnh

Trang do CI dựng là trang tĩnh: các file đã đổi được nhúng sẵn (giới hạn: `static.embedMaxKbPerFile`, mặc định 200, và `static.embedMaxKbTotal`, mặc định 1500) và chat AI bị ẩn. Có thể thử trên máy bằng `realizepr export <owner/repo> <pr>`.

## Giới hạn

- Đánh giá và ghi chú chỉ lưu trong trình duyệt của từng người đọc.
- Bản preview cũ và thư mục trên `gh-pages` không được tự dọn.
- Plugin khai báo trong cấu hình của repository sẽ chạy trong CI cùng code của pull request.
- Workflow cài `realizepr` từ npm đúng phiên bản bạn đã khởi tạo; chạy lại `realizepr init --ci` để cập nhật.
