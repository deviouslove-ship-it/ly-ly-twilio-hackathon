# Ly Ly Storytelling — kiểm định giọng cảm xúc, 24/12/2026

> Lịch sử đợt thử. Kể từ 20:31 ngày 24/12, giữ Leda và tắt thử ElevenLabs; xem báo cáo hiện hành [QA-LEDA-EMOTION-20261224.md](QA-LEDA-EMOTION-20261224.md). Không thực hiện chỉ dẫn bật thử cũ.

## Phạm vi và trạng thái
- Bản thử nghiệm xuất phát từ main `99a67fad0107a20be749972c6d5ee7905eb90bb4`. Không đổi số gọi, cấu hình giọng mặc định Leda/Kore, hay Track Quán. Chỉ kích hoạt thử ElevenLabs khi người dùng chủ động nói “Ly Ly, thử giọng mới” trong cuộc gọi kể chuyện. Nói “Ly Ly, trở về giọng cũ” để khôi phục.
- Profile mới `elevenlabs-v4`: voice ID mặc định vi-VN do Twilio công bố `foH7s9fX31wFFH2yqrFa`, cùng một speaker và đuôi `-v4` ở vi-VN/en-US. Giữ Leda ở cả hai ngôn ngữ khi failover; xử lý `configUpdated` để ngừng đưa audio tags khi giọng Google đang hoạt động. Profile mặc định vẫn là `leda`. Không SSML, không key ElevenLabs bổ sung.
- Gemini nhận diện yêu cầu giọng độc lập với hành động hư cấu. Thay giọng không tự tăng bước truyện; kể lại, tiếp tục, chọn phương án, đổi ngôn ngữ và reset giọng giữ đúng trạng thái. Metadata được giới hạn enum; server tự chèn tag an toàn, bỏ markup tự do.

## Kiểm thử đã chạy
`npm test`: 58/58 đạt, 0 fail/skip, 44 test cũ + 14 test mới. Kết quả chạy cuối: 3,019 giây toàn suite, trên máy thử offline. Không có yêu cầu trả phí đến Gemini/ElevenLabs/Twilio.
- Test chữ có dấu Việt giữ nguyên 100% trong mẫu kiểm 9 kiểu; tag do server phát sinh; không đọc SSML hoặc tag từ model.
- Cùng story state qua yêu cầu “giọng thì thầm”, đổi vui, kể lại buồn, chọn số 1, chuyển tiếng Anh và trở lại tự nhiên.
- Từ chối giá trị không thuộc enum; hội thoại mới không thừa hưởng giọng cũ; lịch sử sau ngắt lời không chứa tag.
- HTTP Twilio webhook có chữ ký và WebSocket có chữ ký chạy với Gemini mock: cả hai ngôn ngữ cùng voice ID, đúng v4, khai báo failover, giữ Deepgram multilingual, gửi lời Việt mang tag và lựa chọn kế tiếp đúng. Mô phỏng sự kiện Google fallback: không gửi tag ở đáp án kế tiếp, không phát lại tự động.
- Benchmark riêng 10.000 lượt mỗi cấu hình, cùng đoạn tiếng Việt 676 ký tự. Thời gian **chỉ xử lý chuỗi cục bộ**: Leda p50 0,002545 ms, p95 0,003326 ms; ElevenLabs p50 0,003837 ms, p95 0,007614 ms. Output v4 936 ký tự gồm tag. Không phải độ trễ âm thanh, không suy ra phí.

## Cổng thử âm thanh thật — chưa thực hiện
1. Giữ production Leda. Trên cuộc gọi hiện có đã được phép, nói “Ly Ly, thử giọng mới”, đợi thông báo đã bật sau sự kiện configUpdated. Kiểm thử, rồi nói “Ly Ly, trở về giọng cũ”. Không mua số hay tín dụng. Nếu không xác nhận được cấu hình hoặc TTS báo lỗi, chương trình yêu cầu trở về Leda; không giả định giọng mới đã hoạt động.
2. So giọng Leda và v4 trên cùng máy/điện thoại, cùng 3 đoạn Việt có dấu: câu hỏi thông thường, kể vui, kể buồn/thì thầm. Mỗi chế độ thử ít nhất 3 lượt. Nghe thanh điệu, từ có dấu, âm cuối, độ tự nhiên, việc tag có bị đọc thành chữ không.
3. Thử thay giọng giữa truyện, đổi tiếng Anh và quay lại tiếng Việt, ngắt lời, chọn phương án, reset tự nhiên; xác nhận mạch truyện không đổi.
4. So `endOfSpeechToPlaybackMs` p50/p95 qua telemetry thật (không dùng số benchmark local). Kiểm tra thời gian thoại và hóa đơn Twilio thực tế. Nếu lỗi cấu hình voice hoặc phát âm không đạt, giữ Leda. Không tuyên bố v4 đã nghiệm thu.
5. Chỉ chọn v4 làm mặc định sau khi người dùng nghe và xác nhận; rollback bằng `TTS_VOICE_PROFILE=leda` và `TTS_VOICE_TRIAL_ENABLED=false`. Doc Twilio lưu ý failover không xử lý voice/model không hợp lệ và có thể làm trễ lời chào; khi fallback các token đã xếp hàng trước đó không được sửa.

Nguồn: [Twilio voice configuration](https://www.twilio.com/docs/voice/conversationrelay/voice-configuration), [provider failover](https://www.twilio.com/docs/voice/conversationrelay/provider-failover), [Conversation Relay pricing](https://www.twilio.com/en-us/products/conversational-ai/pricing). Bảng giá không niêm yết phụ phí riêng v4; chưa kiểm chứng hóa đơn tài khoản.

## Kiểm định bổ sung opt-in trong cuộc gọi
- 6 bài mới: xác nhận đúng provider/voice từ event, lệnh tường minh, không tiêu phí lượt truyện, lỗi config, timeout, cuộc gọi độc lập, phục hồi lỗi TTS và đường WebSocket + webhook có chữ ký. Leda mặc định không gửi tag hay đổi provider khi người gọi không chủ động thử. Không dùng API thật trong bộ test.
- Trial dùng dynamic config cho 2 ngôn ngữ và chỉ bật tag sau xác nhận giọng hiện hành. Khi lỗi/timeout, gửi config phục hồi một lần, không phát lại đoạn đã nghe. Cần gọi thử thật để chứng minh Twilio chấp nhận update và đo âm thanh.
