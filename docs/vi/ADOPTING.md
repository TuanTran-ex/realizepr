# Áp dụng RealizePR cho dự án của bạn

Một bản cài realizepr dùng được cho nhiều repository. Mỗi dự án giữ cấu hình và dữ liệu review của riêng nó; công cụ không giữ gì cả.

## 1. Thêm vào một dự án (khoảng hai phút)

```bash
cd your-project                    # một git repository
realizepr init --language vi       # hiện danh sách file, hỏi một lần rồi mới ghi (thêm --yes trong script)
realizepr doctor                   # những chỗ cần sửa được liệt kê kèm gợi ý
```

Mặc định `init` cài tất cả và không ghi gì trước khi bạn xác nhận. Lệnh in danh sách file sẽ tạo hoặc sửa, nhắc rằng workflow và hook chạy trên máy của mọi người mở PR hoặc dùng công cụ AI trong repository, rồi hỏi một lần. Trả lời `n` thì không có gì thay đổi. Chạy ngoài git repository thì dừng và không ghi gì. Trên repository sạch, cả quá trình cài mất xa dưới năm phút.

| Đường dẫn | Dùng để |
|---|---|
| `realizepr.config.json` | Cấu hình của dự án này (ngôn ngữ, thư mục, cổng, chat). |
| `.realizepr/data/` | Mỗi PR một file JSON. Commit thư mục này nếu muốn quản lý phiên bản các bản review. |
| `.realizepr/example-pr.json` | Một ví dụ đã điền sẵn để chép theo. |
| `.realizepr/.gitignore` | Bỏ qua `site/`, `cache/`, `local.json` và `server.json` (tự sinh hoặc của riêng từng người). |
| `.github/workflows/realizepr.yml` | Workflow CI (`--ci` riêng chỉ cài phần này). |
| file agent | Skill, khối trong `AGENTS.md` và hook (`--agent` riêng chỉ cài phần này, xem bên dưới). |

`realizepr init --config-only` chỉ ghi config và các thư mục cục bộ: không có gì chạy, nên không hỏi và chạy được ngoài git. Lệnh in một đoạn mẫu để dán vào `AGENTS.md` cho agent tạo trang sau khi mở PR (cài đầy đủ làm việc này giúp bạn).

Thiếu `gh` (hoặc chưa đăng nhập) thì phần còn lại vẫn được cài, và kết quả nêu rõ việc nào cần nó (`open`, `scaffold <owner/repo> <pr>`, kiểm tra repo public/private cho publisher công khai) cùng cách khắc phục: cài từ https://cli.github.com rồi `gh auth login`. Cuối lệnh `init` còn nhắc dữ liệu chat gửi đi: code của PR tới AI bạn chọn, chỉ sau khi bạn đồng ý trên trang; tắt chat bằng `"chat": { "enabled": false }`.

### Cập nhật và gỡ cài đặt

Chạy lại `realizepr init` để cập nhật. Mỗi file do công cụ ghi bắt đầu bằng dòng `realizepr:managed sha256=...` (khối trong `AGENTS.md` nằm giữa marker `realizepr`, hook được nhận ra qua lệnh của nó). Hash còn khớp thì file là của công cụ và được cập nhật; nếu bạn đã sửa thì giữ nguyên và danh sách cho biết khác bao nhiêu (`giữ ... +2 -4 dòng`). File từ bản cũ không có marker cũng được giữ, trừ khi trùng đúng nội dung hiện tại. Muốn lấy bản mới của file đã giữ, hãy xoá file rồi chạy lại `init`.

```bash
realizepr uninstall                # liệt kê file, hook và khối AGENTS.md, hỏi một lần rồi gỡ
realizepr uninstall --ci           # chỉ workflow (hoặc --agent chỉ file agent)
```

`uninstall` chỉ gỡ những gì công cụ đã ghi, không để hook hay workflow chạy ngầm, và không đụng file khác: config, dữ liệu `.realizepr/`, phần còn lại của `AGENTS.md` và file settings đều được giữ. File bạn đã sửa cũng được giữ, trừ khi thêm `--remove-edited`. Có `--yes` thì không hỏi.

### Tự động hoá với agent

`realizepr init --agent` (`init` mặc định đã gồm phần này) làm luôn việc dán cho bạn, cho Claude Code, Codex, GitHub Copilot và Antigravity. Nếu chỉ muốn cài một vài công cụ, hãy nêu tên: `realizepr init --agents codex,copilot` (các tên: `claude`, `codex`, `copilot`, `antigravity`).

| Công cụ | Skill (các bước viết trang) | Nhắc ngay sau khi mở PR |
|---|---|---|
| Claude Code | `.claude/skills/realizepr-review-page/SKILL.md` | Thêm hook `PostToolUse` vào `.claude/settings.json` |
| Codex | `.agents/skills/realizepr-review-page/SKILL.md` | Thêm hook vào `.codex/hooks.json`. Codex chỉ nạp hook trong dự án đã được tin cậy, và mỗi người dùng phải xem rồi tin cậy hook một lần bằng `/hooks` |
| GitHub Copilot | cùng file trong `.agents/skills/` | `.github/hooks/realizepr.json`. Cần thư mục đã được tin cậy |
| Antigravity | cùng file trong `.agents/skills/` | Không có: hook sau công cụ của nó không chuyển được chữ cho agent |

Cách cài nào cũng thêm một khối ngắn vào `AGENTS.md`, nằm giữa hai dấu mốc `realizepr`; những lần chạy sau chỉ thay khối đó. Cấu hình và hook sẵn có của bạn được giữ nguyên; skill hoặc file hook Copilot mà bạn đã sửa cũng được giữ (xoá đi rồi chạy lại để lấy bản mới nhất).

Các hook chạy lệnh `command -v realizepr >/dev/null 2>&1 && realizepr agent-hook || true` sau mỗi lệnh shell, trên máy của **bất kỳ ai** dùng các công cụ này trong repository; hãy review chúng như mọi đoạn code khác. Hook chỉ nhắc agent: không tự viết, commit hay push gì. Trên máy không có `realizepr` thì hook không làm gì, kể cả cloud agent của Copilot, trừ khi môi trường của nó có cài `realizepr`. Khi cloud agent mở pull request mà không qua lệnh shell thì không hook nào chạy; lời nhắc của CI vẫn hoạt động.

Phần cài đặt cho Codex, Copilot và Antigravity làm theo tài liệu của từng công cụ và **chưa được thử** trên công cụ thật. Copilot cũng đọc `.claude/settings.json`; hook của Claude giữ im lặng ở đó, nên bạn chỉ bị nhắc một lần.

`agent-hook` chỉ lên tiếng khi lệnh vừa mở một PR (đầu ra của lệnh có link PR) và PR đó chưa có file dữ liệu. Mặc định lệnh phải chứa `gh pr create`. Nếu team bạn mở PR bằng script riêng, hãy khai báo trong `agent.prCommands` của `realizepr.config.json`:

```json
"agent": { "prCommands": ["gh pr create", "my-pr-script create"] }
```

Commit tất cả file được ghi ra; `init` sẽ cảnh báo nếu có file nào bị git bỏ qua.

> Dự án cài từ trước còn `review-hub.config.json` vẫn chạy được: file này được đọc khi thư mục không có `realizepr.config.json`.

## 2. Một công cụ, nhiều dự án

- Chạy lệnh từ trong dự án: file cấu hình được tìm bằng cách đi ngược lên từ thư mục hiện tại, nên mỗi dự án dùng `.realizepr/` của riêng nó.
- Nhiều dự án chỉ dùng chung một server khi dùng chung một cấu hình. Thông thường mỗi dự án chạy một `realizepr up` với `port` khác nhau.
- Monorepo có thể giữ một file cấu hình ở thư mục gốc; PR của bất kỳ repo nào mà `gh` truy cập được đều dùng được, vì `repo` được lưu trong từng file dữ liệu.

## 3. Ngôn ngữ

`language` đặt ngôn ngữ cho giao diện và câu trả lời của chat. Có sẵn: `en`, `vi`.

Cách thêm một ngôn ngữ, ví dụ tiếng Pháp:

1. Sao chép `locales/en.json` thành `.realizepr/locales/fr.json`.
2. Chỉ dịch phần giá trị (giữ nguyên khoá và các `{placeholders}`). Khoá nào thiếu sẽ dùng tiếng Anh.
3. Đặt `"language": "fr"`.

Bản dịch đi kèm công cụ hoặc do cộng đồng đóng góp có thể nằm trong `locales/` của chính công cụ (hãy gửi pull request).

File dữ liệu là văn bản tự do, nên hãy viết bằng ngôn ngữ người review đọc được; `AUTHORING.md` giải thích cách viết.

## 4. Dịch vụ chat

Ngăn chat của từng file gọi một lệnh bên ngoài. Mặc định là CLI `claude`, nhưng CLI nào đọc prompt từ stdin và in ra câu trả lời đều dùng được:

```json
"chat": { "enabled": true, "command": "my-llm", "args": ["--system", "{system}", "--model", "{model}"], "model": "small" }
```

Đặt `"enabled": false` để bỏ hẳn ngăn chat (không dùng AI, không gửi gì tới dịch vụ chat). Công tắc này thắng mọi lựa chọn cá nhân: chat bị ẩn với tất cả mọi người.

Nhà cung cấp dựng sẵn là `claude`. Muốn thêm nhà cung cấp khác, khai báo CLI của nó trong `chat.custom` (`{ "command": "my-ai", "args": [] }`); bộ chọn sẽ liệt kê cả hai. Nhà cung cấp luôn được gọi qua CLI của họ; realizepr không lưu API key.

**Xác nhận.** Lần đầu một người hỏi AI trong project, trang hiện lệnh đầy đủ sẽ chạy, nhà cung cấp, dữ liệu gửi đi (nội dung file và diff của nó) và cách tắt chat, và không gửi gì cho tới khi người đó đồng ý. Lựa chọn được lưu trong `.realizepr/local.json`, theo từng người, không commit (`realizepr init` thêm file này vào `.realizepr/.gitignore` cùng `cache/`, `site/` và `server.json`). Nếu lệnh trong config đổi sau đó, trang hỏi lại. Từ chối thì không gửi gì và có thể xem lại thông báo ngay trên trang.

## Xem một PR trên máy của bạn

- `realizepr open <pr>` lấy file review và diff của PR qua `gh` (không checkout nhánh PR, thư mục làm việc của bạn không đổi), dựng trang bằng config và plugin của project **của bạn**, chạy server ở `127.0.0.1`, in địa chỉ và dòng "Nhấn Ctrl+C để dừng", rồi mở trình duyệt. Ctrl+C tắt server và xoá những gì đã lấy về.
- Nếu server của cùng project đang chạy (`up` hoặc một `open` khác), `open` đưa trang cho server đó, in PID và địa chỉ rồi thoát; nó không bao giờ tắt server mà nó không khởi động.
- `open` dừng với thông báo rõ khi PR chưa có file review (kèm cách tạo), `gh` chưa đăng nhập hoặc không có quyền, số PR không thuộc repo, hoặc bạn đang ngoài project dùng realizepr.
- `realizepr up` chạy server nền cho agent và tự động hoá. Nó in `started` hoặc `already running` kèm PID, `realizepr status` hiện PID, cổng và project, `realizepr stop` tắt đúng server đó, và nó tự tắt sau `server.idleMinutes` (mặc định 30) không có request. Trạng thái nằm ở `.realizepr/server.json`, không commit.
- Server chỉ lắng nghe `127.0.0.1` và từ chối request có host hoặc origin ngoài danh sách cho phép (`allowedOrigins`).

## Thống kê sử dụng

`realizepr stats` cho biết các trang review có được viết hay không. Lệnh hỏi `gh` các PR tạo trong 30 ngày gần nhất (tối đa 500; đổi bằng `--since 2026-12-01` và `--limit 200`) rồi in số PR, số PR có đổi một file `*.json` trong thư mục dữ liệu của bạn, và tỉ lệ.

```bash
realizepr stats
realizepr stats --since 2026-12-01 --limit 200
```

Lệnh chỉ chạy một truy vấn `gh`, không ghi và không gửi gì đi: số liệu tính ngay trên máy bạn. Không có PR trong kỳ thì in "không có dữ liệu"; chạm giới hạn thì in "kết quả chưa đầy đủ" kèm cách thu hẹp kỳ; thiếu `gh` hoặc chưa đăng nhập thì dừng và nói cách sửa. Lệnh chỉ đo việc dùng, không đo reviewer có hiểu hơn hay không.

## 5. Giới hạn hiện tại

| Giới hạn | Chi tiết |
|---|---|
| Nguồn diff | PR trên GitHub qua `gh`, hoặc bất kỳ bản clone git nào trên máy (xem "Không dùng GitHub"). Chưa đọc được thông tin PR của GitLab/Bitbucket; hãy review nhánh bằng nguồn git. |
| Tab quan hệ file | Đường nối import được phân tích cho TypeScript/JavaScript/Vue, Python, Dart và Go. Ngôn ngữ khác chỉ hiện cây thư mục và các `relations` bạn khai báo tay. Việc khớp dựa trên đuôi đường dẫn, nên monorepo có hai file cùng đường dẫn module có thể bị nối nhầm. |
| Server local | `realizepr serve` chỉ phục vụ trang trên 127.0.0.1. Muốn chia sẻ với team qua CI, xem [CI.md](CI.md). |
| Hệ điều hành | Linux và macOS (Node 20+) được hỗ trợ và test trong CI. Windows chỉ chạy qua WSL, mức thử nghiệm (chưa thử). Hỗ trợ theo khả năng (best effort). |
| Ngôn ngữ có sẵn | `en`, `vi`. Ngôn ngữ khác chỉ cần sao chép và dịch. |

## 6. Không dùng GitHub (nguồn git)

Review một nhánh của bản clone trên máy, không cần `gh`:

```bash
realizepr scaffold my-project 1 --base main --head my-branch   # [--path ../other-clone]
```

Lệnh này ghi một file dữ liệu có `"source": "git"`, `base`, `head` (và `repoPath` nếu bạn truyền `--path`; mặc định là thư mục gốc dự án). Thư mục đó phải là bản clone git bình thường; thư mục ngoài dự án chỉ được đọc khi `allowedRepoPaths` trong `realizepr.config.json` có liệt kê nó, ví dụ `"allowedRepoPaths": ["../other-clone"]`. Trang hiển thị `merge-base(base, head)..head`. Tên và số chỉ là nhãn. Không có link PR và trạng thái hiện là LOCAL. Điền dữ liệu, `check`, `up` như bình thường. `title` trong file dữ liệu sẽ thay cho tiêu đề commit mới nhất. Thay đổi chưa commit không được tính.

## 7. Lộ trình

1. Publish lên npm để chạy `npx realizepr` mà không cần clone (gói đã sẵn sàng: `package.json` có `bin`, `files`, `engines`).
2. Thêm bộ phân tích import cho ngôn ngữ khác (Java, Rust, PHP, C#).
3. Thêm ảnh chụp màn hình và một trang mẫu vào README.

## 8. Trước khi công khai repository này

- Không đưa dữ liệu review của riêng bạn vào repo công khai: chuyển `data/` và `realizepr.config.json` trong workspace của tác giả sang một dự án, hoặc thêm vào `.gitignore`.
- `cache/` và `site/` đã được bỏ qua.
- Bản tiếng Việt của tài liệu nằm trong `docs/vi/`.
