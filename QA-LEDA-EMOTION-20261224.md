# Kiểm định hiện hành — Mèo Ly Ly giữ giọng Leda

24/12/2026, sau cuộc gọi thử: anh báo Ly Ly không nhận được lệnh “thử giọng mới” và hết phút gọi Mỹ. Không có bằng chứng rằng ElevenLabs đã được kích hoạt. Không thử cuộc gọi trả phí thêm, không mua phút, không tự chuyển provider. Không đổi Track Quán.

## Thay đổi
- Giữ profile mặc định Google Chirp3-HD Leda song ngữ; tắt opt-in thử ElevenLabs mặc định, kể cả khi caller nói lệnh thử. Tùy chọn thử nghiệm được lưu riêng trong code, chỉ bật lại khi có yêu cầu.
- Chuyển phong cách kể bằng nghĩa tự nhiên, không phụ thuộc một câu lệnh cụ thể: vui, buồn, nhẹ nhàng như kể bí mật, hồi hộp, bình tĩnh, hào hứng, nhanh/chậm hoặc bình thường. Điều chỉnh **lời kể, nhịp câu, dấu câu**, không tuyên bố điều khiển sắc thái giọng thực chính xác của Leda.
- Giữ mạch truyện và lựa chọn. Nếu yêu cầu kể lại cùng cảnh với cảm xúc mới, cho phép Gemini diễn đạt lại bằng dữ liệu cảnh hiện có mà không commit trạng thái, không thêm tình tiết; nếu dữ liệu trả về không hợp lệ, đọc lại đoạn gốc. Không đưa SSML hoặc audio tags của ElevenLabs vào Google.
- Không thay đổi STT, ngưỡng thời gian, lời chào, tên giọng hay số điện thoại.

## Kiểm thử
`npm test`: **60/60 đạt**, 0 fail/skip, 2,482 giây (58 bài trước + 2 bài mới). Thử tiếng Việt có dấu, lựa chọn số 1, 3 sắc thái và kể lại, giữ bước truyện, chặn lệnh thử provider khi tắt, từ chối đoạn diễn đạt lại chứa markup, không phát tag Google. Kiểm thử dùng mock Gemini và Twilio; chưa đo chất lượng hoặc độ trễ âm thanh qua cuộc gọi thật sau cập nhật.

Bản đánh giá giọng mới trước đó vẫn là lịch sử tại nhánh đánh giá. Không yêu cầu anh gọi thử tiếp hay nạp thêm phút.
