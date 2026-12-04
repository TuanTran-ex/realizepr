# Soạn data cho một PR (dành cho agent)

Mục tiêu: người review mở một trang dễ hiểu, agent tốn ít token. Script tự lấy diff, thống kê, quan hệ import; **agent chỉ viết một file JSON ngắn**.

## Quy trình
1. `bin/hub scaffold <owner/repo> <pr>` — in danh sách file (+/-) và tạo `data/<repo>-<pr>.json` rỗng. Đọc danh sách này thay vì đọc cả diff.
2. Đọc nguồn có sẵn, không đọc lại toàn bộ code: thân PR (What/Why/Changes/Risk), `design.md` / `proposal.md` của change, và chỉ mở file khi cần chắc một chi tiết.
3. Viết `data/<repo>-<pr>.json` theo mẫu `examples/example-pr.json`.
4. `bin/hub check <owner/repo> <pr>` — phải thoát 0 (mọi file code có `what`, không file nào ở mục "Tự gom"). Sửa đến khi đạt.
5. `bin/hub up` — bảo đảm server chạy; trang ở `http://127.0.0.1:4173/<repo>-<pr>.html`.

## Văn phong (quan trọng nhất)
Tiếng Việt thường, câu ngắn. Người đọc là người review, không nhất thiết đã đọc code.
- Nói **việc trong sản phẩm** trước, rồi mới nói PR đổi gì. Không dùng tên hàm làm chủ ngữ.
- Chỉ nhắc tên hàm, file, mã lỗi khi người review cần tìm chúng.
- Thuật ngữ nào cần biết thì giải nghĩa một lần trong `guide.glossary`.
- `before`/`after` mô tả hành vi, không mô tả code.
- `ask` là một câu hỏi rõ ràng người review trả lời được "ổn" hoặc "cần sửa".
- Không bịa: nếu chưa kiểm chứng thì nói "chưa kiểm chứng" trong `risks` hoặc `outOfScope`.

## Trường dữ liệu
```
schemaVersion                 1 (phiên bản định dạng dữ liệu; thiếu thì coi là 1)
repo, pr                      "your-org/your-repo", 65
summary                       2-4 câu: PR làm gì, vì sao, người dùng thấy gì
risks[]                       chỗ dễ sai + hậu quả
verify[]                      đã kiểm chứng gì (và chưa kiểm chứng gì)
guide.glossary[]              {term, meaning}
guide.diagram                 {before:{caption,nodes,edges}, after:{...}} hoặc một đồ thị {nodes,edges}
                              node {id,label,state: new|changed|ctx|decision|removed}
                              edge [from,to,label?,kind?] kind: bad (nhánh cứng/bị bỏ) | good
guide.reading[]               thứ tự đọc, kèm lý do ngắn
guide.checks[]                câu hỏi để người review tự rà
guide.outOfScope[]            PR không làm gì / chưa kiểm chứng
decisions[]                   3-5 quyết định (nhóm thay đổi theo ý nghĩa, không theo thư mục)
  title, why, before, after, ask
  files[]                     glob hoặc {match, what, look}
                              what = file này làm gì + PR đổi gì (BẮT BUỘC cho file code)
                              look = cần chú ý gì khi đọc (tuỳ chọn)
relations[]                   tuỳ chọn: [fromPath, toPath, "nhãn"] cho quan hệ mà import không thể hiện
skip[]                        {match, reason} file không cần đọc (sổ ghi của agent, lockfile…)
```
File spec/test không cần `what`: trang tự hiển thị dòng `describe/it` đã đổi.

## Tiết kiệm token
Không chép diff vào JSON. Không viết `what` cho file spec. Dùng glob để gộp (`comment-adapters/*`). Sơ đồ chỉ gồm node và cạnh, bố cục tự động.
