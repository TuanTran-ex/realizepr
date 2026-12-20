# Thứ tự đọc: file được chấm điểm thế nào

Trang review mở đầu bằng danh sách **Đọc trước**: mọi file của pull request, điểm cao nhất lên đầu, mỗi file có một lý do ngắn. Điểm đến từ các luật cố định, không dùng AI, nên cùng một PR luôn cho cùng một thứ tự.

## Tín hiệu và điểm mặc định

Điểm của một file là tổng điểm của các tín hiệu dưới đây. Mỗi tín hiệu có **trọng số** (mặc định `1`) nhân với điểm của nó.

| Tín hiệu (khoá `priority.weights`) | Điểm ở trọng số 1 | Xét điều gì |
|---|---|---|
| `lines` | 0 đến 20 | Số dòng đổi (thêm cộng xoá), tăng tuyến tính tới 400 dòng |
| `path` | 0 đến 40 | Loại file theo đường dẫn (bảng dưới) |
| `tests` | 15 | File mã nguồn, bảo mật hoặc migration mà test đi kèm không nằm trong các file đã đổi |
| `imports` | 0 đến 15 | Mỗi file đổi khác import nó được một điểm |
| `flag` | 30 | Tác giả đã gắn cờ file |

Loại file cho `path`:

| Loại | Điểm | Khớp (ví dụ) |
|---|---|---|
| security | 40 | `auth`, `login`, `session`, `token`, `crypto`, `permission`, `password`, `credential`, `secret`, `.env` trong đường dẫn |
| migration | 35 | `migrations/`, `.sql`, `schema.prisma` |
| config | 20 | `.github/`, `*.yml`, `*.toml`, `Dockerfile`, `package.json`, `tsconfig*.json`, tên có `config` |
| source | 10 | File mã khác |
| test, docs, generated, other | 0 | File test (theo `testPattern`), Markdown và văn bản, lockfile và `dist/`, mọi thứ còn lại |

Test đi kèm được tìm theo tên: một file test đã đổi có tên chứa tên file (`auth.mjs` và `auth.test.mjs`). Import được tìm trong diff của file JavaScript, TypeScript và Python, chỉ tính import tương đối giữa các file đã đổi; ngôn ngữ khác không có điểm import. Khi không xác định được loại file hoặc import, tín hiệu đó bị bỏ qua và không báo lỗi.

## Cờ của tác giả

Tác giả gắn cờ file cần xem kỹ bằng cách thêm `flag` (một lý do ngắn) vào file của một decision:

```json
{ "match": "src/payment.mjs", "what": "Tính phí thẻ", "flag": "Đổi cách làm tròn khi hoàn tiền" }
```

Cờ cộng điểm `flag`, và lý do hiện "cờ tác giả" cùng nội dung của bạn để reviewer phân biệt với tín hiệu tự động. File không có cờ chỉ được chấm theo tín hiệu tự động.

## Chỉnh trọng số

Trong `realizepr.config.json`:

```json
"priority": { "weights": { "lines": 1, "path": 1, "tests": 1, "imports": 1, "flag": 1 } }
```

Mỗi khoá là tuỳ chọn và phải là số từ `0` trở lên. `0` tắt tín hiệu (không cộng điểm và không bao giờ xuất hiện trong lý do); `2` nhân đôi. Khoá sai, số âm hoặc không phải số làm build dừng và nêu tên trường. Ở CI, config được đọc từ nhánh gốc nên pull request không tự đổi được trọng số của mình.

## Điểm bằng nhau

File xếp theo điểm giảm dần, cùng điểm thì theo đường dẫn nên thứ tự giống nhau ở mọi lần build. Khi mọi file cùng điểm, trang liệt kê theo đường dẫn, không hiện nhãn ưu tiên và ghi rằng các file có điểm như nhau.
