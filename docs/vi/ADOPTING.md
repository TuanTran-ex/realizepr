# Áp dụng realizepr cho dự án khác

> **Cập nhật 2026-11-29:** phương án B đã được chọn và các bước 1-7 của lộ trình đã làm (config, locales en/vi, package.json, `init`/`doctor`/`help`, LICENSE, tài liệu tiếng Anh). Bản chính nay là tiếng Anh ở `docs/ADOPTING.md`; file này giữ lại làm bản phân tích ban đầu. Còn lại: bước 8 (nguồn diff không phải GitHub, đọc import cho ngôn ngữ khác) và việc chuyển `data/` của dự án một dự án cụ thể ra khỏi repo trước khi publish.

Tài liệu này trả lời hai câu hỏi: dùng realizepr cho một repo bất kỳ thì làm thế nào (phần 2, chạy được ngay hôm nay), và cần đổi gì để người khác cũng dùng được dễ dàng (phần 3-5, đề xuất, chưa làm).

Trạng thái ghi ở đầu mỗi mục: **[Có sẵn]** là chạy được ngay, **[Đề xuất]** là chưa có code.

## 1. RealizePR là gì, gồm những gì

RealizePR biến một pull request (PR) thành một trang web dễ đọc: tóm tắt, rủi ro, sơ đồ trước/sau, giải thích từng file, diff, quan hệ giữa các file, và hộp hỏi đáp từng file.

Cách làm việc: mỗi PR có một file JSON nhỏ trong `data/`. Script tự lấy diff, thống kê, commit và quan hệ import. Người hoặc agent chỉ viết phần giải thích (tóm tắt, rủi ro, quyết định, `what` của từng file).

Nó chỉ cần Node 24 và `gh` (GitHub CLI), không có thư viện ngoài. Chat từng file cần thêm `claude` CLI đã đăng nhập.

## 2. Dùng ngay cho repo khác [Có sẵn]

RealizePR đã không gắn cứng vào một dự án cụ thể. Tên repo nằm trong từng file JSON (`repo`, `pr`), nên một bản realizepr phục vụ được nhiều repo cùng lúc, miễn là `gh` truy cập được repo đó.

Các bước cho một repo mới, ví dụ `my-org/my-service` PR số 12:

```bash
cd /path/to/realizepr
gh auth status                                  # phải đăng nhập và thấy được repo
bin/hub scaffold my-org/my-service 12           # in danh sách file, tạo data/my-service-12.json
```

Sau đó viết file `data/my-service-12.json` theo `examples/example-pr.json` và `AUTHORING.md`, rồi:

```bash
bin/hub check my-org/my-service 12              # phải thoát mã 0
bin/hub up                                      # mở http://127.0.0.1:4173/my-service-12.html
```

Để agent trong repo khác tự làm bước này, thêm đoạn sau vào `AGENTS.md` (hoặc `CLAUDE.md`) của repo đó:

```markdown
## Review page
Sau khi mở PR, tạo trang review bằng realizepr:
- Đường dẫn: <đường dẫn tuyệt đối tới realizepr>
- Đọc AUTHORING.md trước. Chạy `bin/hub scaffold <owner/repo> <pr>`, viết data/<repo>-<pr>.json,
  `bin/hub check <owner/repo> <pr>` phải thoát 0, rồi `bin/hub up`.
- Đưa link http://127.0.0.1:4173/<repo>-<pr>.html cho người review.
```

Giới hạn hiện tại khi dùng cho người khác (xem phần 3): chỉ GitHub, chữ giao diện tiếng Việt, thư mục `data/` trộn mọi dự án, chưa có cách cài đặt chuẩn.

## 3. Những điểm đang cản trở việc chia sẻ

Mình đã đọc code và thấy 7 điểm. Cột "Mức" cho biết việc sửa to hay nhỏ.

| # | Vấn đề | Bằng chứng trong repo | Mức |
|---|---|---|---|
| 1 | Giao diện và hướng dẫn viết data đều tiếng Việt cứng | Chuỗi như "Hỏi Claude", "Xem cả file", "Chưa có giải thích" nằm thẳng trong `src.mjs`; `AUTHORING.md` tiếng Việt | Vừa |
| 2 | Chỉ GitHub, vì diff lấy qua `gh` | `src.mjs` dòng 15 gọi `gh` | Lớn nếu muốn GitLab |
| 3 | Chat từng file chỉ chạy với `claude` CLI | `src.mjs` dòng 143 gọi `claude -p --model haiku` | Nhỏ |
| 4 | Không có file cấu hình: cổng 4173, model chat, mẫu tên file test (`isTest`), ngôn ngữ đều là hằng số trong code | `bin/hub`, `src.mjs` dòng 45 | Nhỏ |
| 5 | Thư mục `data/` chứa dữ liệu của mọi dự án, kể cả dự án riêng tư, trong cùng repo công cụ | `data/<repo>-<pr>.json` nằm cạnh mã nguồn | Vừa |
| 6 | Chưa có `package.json`, giấy phép, hướng dẫn cài đặt, `--help` | thư mục gốc không có các file này | Nhỏ |
| 7 | Sơ đồ quan hệ chỉ đọc import của TS/JS | `graph.mjs` | Vừa |

Điểm 5 là điểm cần quyết định trước nhất, vì nó quyết định cách đóng gói. Nếu để người khác dùng chung repo công cụ thì họ sẽ thấy review nội bộ của bạn.

## 4. Ba cách đóng gói [Đề xuất]

| | A. Clone, dùng chung | B. Công cụ cài được, dữ liệu ở repo dự án | C. Xuất trang tĩnh trong CI |
|---|---|---|---|
| Cách dùng | Mỗi người clone realizepr, tự có `data/` riêng | `npx realizepr` chạy trong repo dự án; JSON nằm ở `.realizepr/` của dự án đó | GitHub Action dựng trang và đăng lên PR |
| Dữ liệu nằm ở | realizepr (trộn nhiều dự án) | repo của từng dự án | artifact của CI |
| Chat từng file | Có | Có | Không (cần server local) |
| Công sức | Gần như 0 (đã chạy) | Vừa: thêm config, đổi đường dẫn `data/` | Lớn: tách phần dựng khỏi server |
| Hợp với | Một mình bạn, nhiều repo | Bạn và người khác dùng chung công cụ | Đội muốn xem review trên web không cần cài |

**Khuyến nghị: B.** Lý do: giải được điểm 5 (dữ liệu về lại repo dự án, riêng tư tự nhiên), không phải đổi cách làm hiện tại nhiều, và vẫn giữ chat local. Có thể làm C sau như bước mở rộng, vì phần dựng trang đã là hàm `buildAll`.

## 5. Lộ trình cho cách B [Đề xuất]

Mỗi bước nhỏ và có thể đảo ngược, theo thứ tự nên làm.

1. **Thêm `realizepr.config.json`** (đặt ở repo dự án hoặc thư mục hiện tại). Các khoá đề xuất:

   ```json
   {
     "dataDir": ".realizepr/data",
     "outDir": ".realizepr/site",
     "port": 4173,
     "language": "vi",
     "chat": { "enabled": true, "command": "claude", "model": "haiku" },
     "testPattern": "(\\.spec\\.|\\.test\\.|__tests__|/test/)",
     "defaultRepo": "my-org/my-service"
   }
   ```

   Không có file này thì dùng giá trị hiện tại, nên không làm hỏng cách dùng cũ.
2. **Tách `ROOT` thành hai thư mục**: thư mục cài công cụ (chứa `style.css`, `*.client.js`) và thư mục dữ liệu của dự án (lấy từ `dataDir`). Hiện `ROOT` là thư mục công cụ nên mọi thứ dồn vào đó.
3. **Thêm `package.json`** với `bin: { "realizepr": "bin/hub" }`, `engines.node >= 24`, và lệnh `realizepr init` tạo `.realizepr/` kèm `example-pr.json` và đoạn `AGENTS.md` mẫu ở phần 2.
4. **Thêm `--help`** và kiểm tra tiền điều kiện (có `gh`, đã đăng nhập, có `claude` nếu bật chat) với thông báo lỗi rõ.
5. **Tách chuỗi giao diện** ra `locales/vi.json` và `locales/en.json`, chọn bằng `language`. Viết `AUTHORING.en.md`. Đây là việc lớn nhất của bước chuẩn bị chia sẻ.
6. **Cho chat dùng lệnh cấu hình được** (`chat.command`), hoặc tắt hẳn khi không có CLI.
7. **Thêm giấy phép (Apache-2.0) và README tiếng Anh** ngắn: cài đặt, 3 lệnh, ảnh chụp một trang review.
8. **Tuỳ chọn:** nguồn diff cắm được (`gh` mặc định, thêm `git diff` từ local để dùng cho GitLab hoặc repo chưa lên GitHub), và bộ đọc import cho Python/Dart.

Sau bước 1-4, một dự án mới chỉ cần: `npx realizepr init`, sửa `defaultRepo`, thêm đoạn vào `AGENTS.md`. Đó là mức "dễ dàng" mình đề xuất làm trước.

## 6. Việc bạn cần quyết định

- Chọn A, B hay C (mình khuyên B).
- Có công khai realizepr không. Nếu có, `data/<repo>-<pr>.json` và thư mục `cache/` phải rời khỏi repo trước (`cache/` đã nằm trong `.gitignore`, `data/` thì chưa).
- Hướng dẫn và giao diện cần tiếng Anh ngay từ đầu, hay để sau.

## 7. Phụ lục: quy ước cho agent ở dự án khác

- RealizePR chỉ đọc PR qua `gh`, không ghi gì lên GitHub.
- Trang review nằm ở máy local (127.0.0.1); không đăng ra ngoài trừ khi bạn chọn cách C.
- Viết data theo `AUTHORING.md`: câu ngắn, nói việc trong sản phẩm trước, không bịa, ghi rõ điều chưa kiểm chứng.
