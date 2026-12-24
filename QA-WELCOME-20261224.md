# Kiểm thử lời chào – 24/12/2026

- Chỉ thay lời chào đầu cuộc gọi của Mèo Ly Ly, tiếng Việt và câu mời ngắn tương ứng tiếng Anh. Không đổi giọng Leda, STT, giới hạn thời gian hoặc logic truyện. Không gắn kịch bản cố định.
- Kiểm thử webhook Twilio có chữ ký mô phỏng xác minh đúng lời chào tiếng Việt, hai ngôn ngữ Leda và khả năng ngắt lời. Kiểm thử WebSocket xác minh lời mời tiếng Anh. `npm test`: 44/44 đạt.
- Chưa gọi thử điện thoại thật; không khẳng định trải nghiệm audio thực từ các test mô phỏng.
