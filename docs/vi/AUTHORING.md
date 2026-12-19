# Viết file dữ liệu cho một PR (cho agent và người)

`realizepr guide` in bản tiếng Anh của file này.

Mục tiêu: người review mở một trang dễ hiểu, còn agent tốn ít token. Công cụ tự lấy diff, thống kê và quan hệ import. **Bạn chỉ viết một file JSON ngắn.**

## Các bước
1. `realizepr scaffold <owner/repo> <pr>` in danh sách file đã đổi (+/-) và tạo `<dataDir>/<repo>-<pr>.json`. Đọc danh sách này thay vì đọc cả diff.
2. Đọc những gì đã có sẵn, không đọc lại toàn bộ code: nội dung PR (What/Why/Changes/Risk), `design.md` / `proposal.md` của thay đổi, và chỉ mở file khi cần xác nhận một chi tiết.
3. Điền JSON theo mẫu `examples/example-pr.json`.
4. `realizepr check <owner/repo> <pr>` phải thoát mã 0 (mọi file code có `what`, không file nào còn nằm ở mục "Tự gom"). Sửa đến khi đạt.
5. `realizepr up`, rồi mở `http://127.0.0.1:<port>/<repo>-<pr>.html`.

## Văn phong (phần quan trọng nhất)
Viết bằng ngôn ngữ người review đọc được (khoá cấu hình `language` chỉ điều khiển giao diện, không điều khiển chữ bạn viết). Câu ngắn. Người đọc là người review, có thể chưa đọc code.
- Nói **hành vi của sản phẩm** trước, rồi mới nói PR đổi gì. Không dùng tên hàm làm chủ ngữ.
- Chỉ nhắc tên hàm, file, mã lỗi khi người review cần tìm chúng.
- Thuật ngữ nào cần biết thì giải nghĩa một lần trong `guide.glossary`.
- `before` / `after` mô tả hành vi, không mô tả code.
- `ask` là một câu hỏi rõ ràng, người review trả lời được "ổn" hoặc "cần sửa".
- Không bịa: điều gì chưa kiểm chứng thì ghi rõ trong `risks` hoặc `outOfScope`.

## Các trường dữ liệu
```
schemaVersion                 1 (phiên bản định dạng dữ liệu; thiếu thì coi là 1)
repo, pr                      "your-org/your-repo", 65
summary                       2-4 câu: PR làm gì, vì sao, người dùng thấy gì
risks[]                       chỗ dễ sai + hậu quả
verify[]                      đã kiểm chứng gì (và chưa kiểm chứng gì)
guide.glossary[]              {term, meaning}
guide.diagram                 {before:{caption,nodes,edges}, after:{...}} hoặc một đồ thị {nodes,edges}
                              node {id,label,state: new|changed|ctx|decision|removed}
                              edge [from,to,label?,kind?] kind: bad (nhánh viết cứng/bị bỏ) | good
guide.beforeAfter             văn bản {before, after}, dùng khi không có sơ đồ hai khung
guide.reading[]               thứ tự nên đọc, kèm lý do ngắn
guide.checks[]                câu hỏi để người review kiểm tra
guide.outOfScope[]            PR không làm gì / chưa kiểm chứng gì
decisions[]                   3-5 quyết định (nhóm thay đổi theo ý nghĩa, không theo thư mục)
  title, why, before, after, ask
  files[]                     glob hoặc {match, what, look, flag}
                              what = file này là gì + PR đổi gì (BẮT BUỘC với file code)
                              look = cần chú ý gì khi đọc (tuỳ chọn)
                              flag = vì sao file này cần xem kỹ (tuỳ chọn); đẩy file lên cao trong
                                     danh sách "Đọc trước", xem docs/PRIORITY.md
relations[]                   tuỳ chọn: [fromPath, toPath, "label"] cho quan hệ mà import không thể hiện
skip[]                        {match, reason} file không cần đọc (sổ ghi của agent, lockfile...)
notes{path: text}             cách khác để ghi `what` cho từng file
```
File spec/test không cần `what`: trang tự hiển thị các dòng `describe/it` đã đổi.

## Tiết kiệm token
Không chép diff vào JSON. Không viết `what` cho file spec. Dùng glob để gộp (`comment-adapters/*`). Sơ đồ chỉ gồm node và cạnh; bố cục được tính tự động.
