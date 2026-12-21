# RealizePR

**Hiểu một pull request trước khi bấm duyệt.**

RealizePR biến một pull request (PR) trên GitHub thành một trang review dễ đọc: tóm tắt, rủi ro, sơ đồ trước/sau, giải thích từng file bằng ngôn ngữ thường, diff, quan hệ giữa các file, và hộp hỏi đáp AI cho từng file (tuỳ chọn).

Mỗi PR được mô tả bằng một file JSON nhỏ. Công cụ tự lấy diff, thống kê, commit và quan hệ import, nên người (hoặc agent) viết review chỉ cần viết phần giải thích.

- Không có thư viện ngoài. Cần Node 20 trở lên và [GitHub CLI](https://cli.github.com) (`gh`, đã đăng nhập) cho PR trên GitHub; hoặc chỉ cần `git` để review một nhánh trên máy (`scaffold <name> <n> --base <ref>`).
- Dùng cho bao nhiêu dự án cũng được: mỗi dự án giữ cấu hình và dữ liệu trong repo của nó.
- Mặc định là tiếng Anh; đổi ngôn ngữ bằng một khoá cấu hình (tiếng Việt có sẵn).

## Bắt đầu nhanh

```bash
cd your-project
realizepr init --language vi   # hiện danh sách file, hỏi một lần; bỏ --language để dùng tiếng Anh
realizepr doctor               # kiểm tra node, gh, lệnh chat
realizepr scaffold your-org/your-repo 12
# điền .realizepr/data/your-repo-12.json (xem AUTHORING.md)
realizepr check your-org/your-repo 12
realizepr up                   # http://127.0.0.1:4173/your-repo-12.html
```

Cài lệnh `realizepr` bằng `npm i -g realizepr`. Muốn chạy từ bản clone thì dùng `npm link` trong repo, hoặc gọi `node /path/to/realizepr/bin/hub <command>`.

## Các lệnh

| Lệnh | Tác dụng |
|---|---|
| `init [--yes] [--language <code>]` | Cài tất cả: `realizepr.config.json`, `.realizepr/`, workflow CI và file agent. Hiện danh sách file, hỏi một lần (`--yes` bỏ qua), không ghi gì ngoài git repository. Chạy lại để cập nhật; phần bạn sửa được giữ. |
| `init --ci` / `init --agent` / `init --config-only` | Chỉ workflow CI / chỉ skill cho agent, khối `AGENTS.md` và hook (Claude Code, Codex, GitHub Copilot; Antigravity chỉ có skill và `AGENTS.md`) / chỉ config và thư mục cục bộ. |
| `uninstall [--ci\|--agent] [--yes]` | Liệt kê và gỡ workflow, file agent, hook và khối `AGENTS.md`; config và dữ liệu review được giữ. |
| `guide` | In hướng dẫn viết file dữ liệu (bản tiếng Anh). |
| `doctor` | Kiểm tra Node, đăng nhập `gh`, lệnh chat và hiện cấu hình đang dùng. |
| `scaffold <owner/repo> <pr>` | In danh sách file đã đổi và tạo file dữ liệu mẫu. |
| `scaffold <name> <n> --base <ref> [--head <ref>] [--path <dir>]` | Tương tự cho một nhánh git trên máy, không cần GitHub. |
| `check <owner/repo> <pr>` | Dựng một trang. Chỉ thoát mã 0 khi mọi file code đều có `what` và thuộc một quyết định. |
| `build` / `serve [port]` / `up [port]` | Dựng mọi trang / dựng, theo dõi thay đổi và tự tải lại / chạy `serve` ở chế độ nền. |
| `open <pr>` | Lấy file review và diff của PR qua `gh` (không checkout), dựng trang bằng cấu hình của bạn, chạy server local và mở trình duyệt. Dùng lại server của cùng dự án nếu đang chạy. |
| `status` / `stop` | Hiện PID, cổng và thời điểm chạy của server nền của dự án này / dừng đúng server đó. |
| `stats [--since <ngày>] [--limit <n>]` | Đếm PR của 30 ngày gần nhất (tối đa 500) và số PR có trang review, từ một truy vấn `gh`. In ngay trên máy bạn, không gửi gì đi. Báo "không có dữ liệu" khi không có PR, và "kết quả chưa đầy đủ" khi chạm giới hạn. |

## Cấu hình

`realizepr.config.json` được tìm bằng cách đi ngược lên từ thư mục hiện tại (hoặc đặt biến `REALIZEPR_CONFIG`). Mọi khoá đều tuỳ chọn.

```json
{
  "language": "vi",
  "dataDir": ".realizepr/data",
  "outDir": ".realizepr/site",
  "cacheDir": ".realizepr/cache",
  "localesDir": ".realizepr/locales",
  "port": 4173,
  "allowedOrigins": [],
  "allowedRepoPaths": [],
  "defaultRepo": null,
  "testPattern": "(\\.spec\\.|\\.test\\.|__tests__|/test/|/tests/|_test\\.)",
  "chat": {
    "enabled": true,
    "command": "claude",
    "model": "haiku",
    "args": ["-p", "--model", "{model}", "--tools", "", "--no-session-persistence", "--disable-slash-commands", "--setting-sources", "", "--system-prompt", "{system}"],
    "timeoutSeconds": 120
  }
}
```

`allowedOrigins` liệt kê các origin ngoài máy local được phép mở trang và dùng chat (ví dụ địa chỉ `https://<machine>.<tailnet>.ts.net` do `tailscale serve --bg <port>` cấp khi bạn mở trang từ điện thoại). Origin local luôn được phép.

`allowedRepoPaths` liệt kê các thư mục ngoài dự án mà review kiểu nguồn git được phép đọc (ví dụ `"../other-clone"`).

Đường dẫn tương đối tính từ thư mục chứa file cấu hình. Nếu muốn quản lý phiên bản các bản review, hãy commit `.realizepr/data/` cùng dự án; `init` đã bỏ qua `site/` và `cache/`. (`defaultRepo` đang để dành, chưa được dùng.)

### Ngôn ngữ

`language` chọn chữ trên giao diện và ngôn ngữ mà trợ lý chat dùng để trả lời. Có sẵn `en` và `vi`. Muốn thêm ngôn ngữ, sao chép `locales/en.json` thành `<localesDir>/<code>.json` rồi dịch phần giá trị (khoá nào thiếu sẽ dùng tiếng Anh). Khoá bắt đầu bằng `c.` được dùng trên trình duyệt. File dữ liệu (tóm tắt, rủi ro, `what`) thì viết bằng ngôn ngữ người review đọc được.

### Chat

Ngăn "Hỏi Claude" trên mỗi file chạy `chat.command` với `chat.args` (`{model}` và `{system}` được thay thế), đưa câu hỏi vào stdin và hiển thị stdout. Mặc định là CLI `claude` ở chế độ in, không có công cụ nào. Lệnh nào đọc prompt từ stdin và in ra câu trả lời đều dùng được. Đặt `"enabled": false` để ẩn ngăn chat.

## Quyền riêng tư

**Không có telemetry.** Công cụ chỉ ra mạng qua bốn đường: `gh`, lệnh AI bạn cấu hình (sau khi bạn đồng ý trên trang), các bước CI của chính bạn, và cài gói từ npm. Một test sẽ lỗi nếu mã thêm đường khác. Danh sách ở [docs/PRIVACY.md](../PRIVACY.md).

Chỉ chạy realizepr trong repository bạn tin cậy: cấu hình của repository chọn các lệnh (`chat.command`, `plugins`) sẽ chạy trên máy bạn; xem [SECURITY.md](../../SECURITY.md). Server local chỉ lắng nghe trên 127.0.0.1. Server chỉ trả lời host local (hoặc host trong `allowedOrigins`), chỉ nhận yêu cầu chat từ các origin đó và chỉ cho PR có file dữ liệu. Diff được đọc qua `gh`; `scaffold`, `check`, `build` và `serve` không ghi gì lên GitHub. Workflow CI (tuỳ chọn) thì có: nó comment lên pull request và đăng trang theo cách đăng bạn chọn (xem [CI.md](CI.md)). Khi bật chat, diff và nội dung file được gửi tới dịch vụ mà `chat.command` kết nối.

## Nền tảng được hỗ trợ và hỗ trợ cộng đồng

| Nền tảng | Mức |
|---|---|
| Linux, Node 20+ | Hỗ trợ. Test chạy trong CI. |
| macOS, Node 20+ | Hỗ trợ. Test chạy trong CI. |
| Windows qua WSL | Thử nghiệm: chưa thử (kết quả thử sẽ ghi ở đây). Windows gốc không được hỗ trợ. |

Hỗ trợ theo khả năng (best effort) từ cộng đồng: issue và pull request được đọc, không hứa thời gian trả lời. Xem [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Xem thêm

- [AUTHORING.md](AUTHORING.md): cách viết file dữ liệu (cho người và agent).
- [PRIORITY.md](PRIORITY.md): file được chấm điểm thế nào cho danh sách "Đọc trước" và cách chỉnh trọng số.
- [ADOPTING.md](ADOPTING.md): áp dụng realizepr cho dự án khác, giới hạn hiện tại, lộ trình.
- [CI.md](CI.md): chia sẻ trang review với team qua CI.
- Bản tiếng Anh: [README.md](../../README.md).

## Mở rộng

Plugin là một module được liệt kê trong `plugins` của `realizepr.config.json` (đường dẫn tương đối so với file cấu hình, hoặc tên gói). Module export hàm `register`:

```js
export function register({ registerSource, onBuilt, parseDiff }) {
  registerSource('my-source', { fetch: ({ repo, number, data }) => ({ meta, files: parseDiff(diffText) }) });
  onBuilt((entries, { siteDir }) => { /* đăng tải, thông báo, lập chỉ mục... */ });
}
```

Đặt `"source": "my-source"` trong file dữ liệu để dùng nguồn đó. API này đang ở mức `0.x` và có thể thay đổi.

## Giấy phép

RealizePR được phát hành theo [Apache License 2.0](../../LICENSE) (`Apache-2.0`). Xem [NOTICE](../../NOTICE).
Tên và logo được quy định trong [chính sách thương hiệu](../../TRADEMARK.md). Đóng góp theo
[CONTRIBUTING.md](../../CONTRIBUTING.md) (ký DCO); báo lỗi bảo mật theo [SECURITY.md](../../SECURITY.md).

## Chia sẻ với team (CI)

`realizepr init --ci` cài một workflow GitHub Actions: dựng trang review tĩnh cho mỗi pull request và gắn link trong một comment. Cách đăng trang: `artifact` (mặc định), `cloudflare`, `pages`. Xem [CI.md](CI.md).

Để PR mới nào cũng có trang review mà không ai phải nhớ, chạy `realizepr init --ci --agent`: agent được yêu cầu viết trang khi mở pull request, và CI để lại một lời nhắc (không bắt buộc) khi chưa có trang. Xem [ADOPTING.md](ADOPTING.md).
