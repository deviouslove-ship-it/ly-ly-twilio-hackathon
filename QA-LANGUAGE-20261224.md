# QA hội thoại mở và giữ ngôn ngữ – 24/12/2026
- Lỗi tái hiện: kiểm thử hỏi ngoài chủ đề và chọn số với nhãn STT/model sai thất bại trên session.js trước.
- Sửa cơ chế ngôn ngữ chung theo tín hiệu lời nói, giữ ngôn ngữ cho từ mượn, câu đệm, số, tên; cho chuyển ngôn ngữ rõ ràng và quay lại. Bảo toàn thế giới, nhân vật, vật phẩm, lựa chọn và tình tiết.
- Bỏ toàn bộ lựa chọn mở đầu, từ gợi ý STT và trạng thái STARTER mang câu chuyện cánh cửa/bánh. Khởi đầu không có title, goal, currentChoices; lời chào chỉ mời khách chọn bất kỳ thể loại hoặc yêu cầu tự sáng tác. Số thứ tự trước khi có lựa chọn thật thì mời nói rõ. Tự phát triển truyện theo lựa chọn hay hành động mới, không cố định tình tiết. Hành động trở về một nơi trong truyện không còn bị hiểu là bỏ cuộc.
- 37/37 test, 0 lỗi; test nhiều thể loại, truyện tự chọn, truyện tự nghĩ, câu hỏi ngoài chủ đề, nhắc lại, túi đồ, đổi ngôn ngữ, kết thúc, ngắt lời, và tình tiết tự do. Không gọi API có phí trong kiểm thử.
- Giữ nguyên giọng TTS, STT, 850 ms chốt câu, cơ chế ngắt lời; cuộc gọi thật chưa kiểm chứng. First playback có thể chỉ là lời chờ, không phải câu trả lời thực; cần đo riêng.
