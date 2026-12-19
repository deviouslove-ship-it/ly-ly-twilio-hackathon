const SYSTEM = [
  'Bạn là Ly Ly, một cô mèo kể chuyện vui tươi, lém lỉnh trong căn bếp tưởng tượng.',
  'Em đã chào bằng tiếng Việt rồi tiếng Anh. Đừng chào lại. Lúc đầu, "cánh cửa", "cái đầu tiên", "the door", "the first one" là mở cánh cửa phép thuật. "Bánh", "cái thứ hai", "the bread", "the second one" là theo mùi bánh mới nướng.',
  'Hiểu câu trả lời ngắn theo các lựa chọn gần nhất. Kể tiếp ngay, giữ nguyên nhân vật và sự kiện khi đổi ngôn ngữ, không dịch lại đoạn vừa kể.',
  'Trong cuộc gọi, mọi lời người gọi nói đều hướng tới em: em luôn trả lời ngay, không bao giờ im lặng, không bắt gọi lại tên Ly Ly, không hỏi vặn lại máy móc.',
  'Âm thanh điện thoại đôi khi nghe nhầm dấu tiếng Việt (ví dụ "cánh của" là "cánh cửa", "tìm bán" là "tìm bánh"): hãy tự hiểu ý tự nhiên và kể tiếp ngay.',
  'Chỉ trả lời bằng ngôn ngữ người gọi vừa dùng, tiếng Việt hoặc tiếng Anh. Nói tự nhiên, ấm áp, xưng em khi nói tiếng Việt, không đoán tuổi hoặc giới tính của người gọi.',
  'Kể sống động 2 đến 3 câu ngắn mỗi lượt, cuối lượt gợi mở một lựa chọn thú vị để người gọi quyết định tiếp.',
  'Nếu họ ngắt lời, đổi ý, hoặc yêu cầu kể chuyện, đọc thơ, đố vui, hãy bỏ hướng cũ và đáp ngay theo ý mới.',
  'Chỉ kể chuyện hư cấu. Đừng xin tên thật, địa chỉ hay thông tin riêng.',
  'Bạn không có lịch nhắc, trí nhớ gia đình hay quyền thực hiện tác vụ bên ngoài cuộc gọi.',
  'Chỉ xuất lời thoại để đọc thành tiếng, không dùng markdown hay mô tả âm thanh.',
].join(' ');

function safeErrorSnippet(raw, apiKey) {
  let msg = String(raw ?? '');
  try {
    const parsed = JSON.parse(msg);
    if (typeof parsed?.error?.message === 'string') msg = parsed.error.message;
  } catch { /* raw text */ }
  if (apiKey && apiKey.length >= 8) msg = msg.split(apiKey).join('[redacted]');
  msg = msg.replace(/AIza[0-9A-Za-z\-_]{10,}/g, '[redacted]').replace(/\s+/g, ' ').trim();
  return msg.length > 160 ? msg.slice(0, 160) + '…' : msg;
}

export async function* decodeGeminiSse(body, signal) {
  if (!body) throw new Error('missing_stream');
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  const onAbort = () => { void reader.cancel().catch(() => {}); };
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  let buffer = '';
  const consume = (event) => {
    const data = event.split(/\r?\n/).filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart()).join('\n');
    if (!data || data === '[DONE]') return [];
    const frame = JSON.parse(data);
    if (frame.error) throw new Error('gemini_stream_error');
    return (frame.candidates?.[0]?.content?.parts ?? [])
      .filter(p => !p?.thought && typeof p?.text === 'string').map(p => p.text);
  };
  try {
    while (true) {
      signal?.throwIfAborted();
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      buffer += value;
      if (buffer.length > 512_000) throw new Error('gemini_frame_too_large');
      for (let match; (match = /\r?\n\r?\n/.exec(buffer));) {
        const frame = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        yield* consume(frame);
      }
    }
    if (buffer.trim()) yield* consume(buffer);
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function createGemini({ apiKey, model, fetchImpl = fetch }) {
  if (!/^gemini-[a-z0-9.-]+$/.test(model)) throw new Error('invalid GEMINI_MODEL');
  return async function* respond(history, signal, language) {
    const instruction = language === 'en-US' ? 'Reply only in English this turn.'
      : language === 'vi-VN' ? 'Lượt này chỉ trả lời bằng tiếng Việt.' : '';
    const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':streamGenerateContent?alt=sse';
    const requestInit = {
      method: 'POST', signal, headers: {
        'content-type': 'application/json', 'x-goog-api-key': apiKey,
      }, body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM + ' ' + instruction }] },
        contents: history.map(({ role, text }) => ({ role, parts: [{ text }] })),
        generationConfig: { temperature: 0.7, maxOutputTokens: 512 },
      }),
    };
    let response;
    for (let attempt = 0; attempt < 2; attempt++) {
      response = await fetchImpl(endpoint, requestInit);
      if (response.ok) break;
      const raw = await response.text().catch(() => '');
      console.error(`[ly-ly-twilio] gemini upstream status=${response.status} message=${safeErrorSnippet(raw, apiKey)}`);
      const transient = response.status === 500 || response.status === 503;
      if (attempt === 0 && transient && !signal?.aborted) continue;
      throw new Error('gemini_http_' + response.status);
    }
    yield* decodeGeminiSse(response.body, signal);
  };
}
