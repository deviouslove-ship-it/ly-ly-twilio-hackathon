# Deploy the contest version on Vercel

The [contest repository](https://github.com/deviouslove-ship-it/ly-ly-twilio-hackathon) deploys `main` to [production](https://ly-ly-twilio-hackathon.vercel.app). Keep the existing project, domain and incoming webhook for the bilingual demo. Vietnamese and English share the same Twilio connection and structured Gemini scene stream. No database or additional service credentials are required beyond the Twilio and Gemini settings below.

## 1. Prepare the project

- Check the contest repo, branch `main`, root directory `.`, **Other** framework preset, a supported Node.js version (24.x recommended), and **Fluid Compute**. Leave the build/output overrides empty. These API routes export a Node HTTP server following [Vercel's WebSocket guide](https://vercel.com/docs/functions/websockets).
- Set these variables for **Production** in Vercel before configuring the Twilio number. If the stable domain is assigned only after importing, fill in the final value and deploy again before using the endpoints.

| Variable | Value |
|---|---|
| `PUBLIC_BASE_URL` | Exact stable production HTTPS origin, e.g. `https://ly-ly-twilio-hackathon.vercel.app`. No path, query, generated deploy URL, or redirect. |
| `TWILIO_AUTH_TOKEN` | Auth token for the Twilio account/subaccount that owns the demo number. Never commit or paste the token into a public place. |
| `GEMINI_API_KEY` | A separate Gemini key for the demo; set budget controls separately from the home project. |
| `GEMINI_MODEL` | Optional; defaults to `gemini-3.5-flash-lite`. Change only after checking model access and streaming compatibility. |
| `TTS_VOICE_PROFILE` | Default `leda`: `vi-VN-Chirp3-HD-Leda`, `en-US-Chirp3-HD-Leda`. Set `elevenlabs-v4` only on a separate evaluation deployment until audio acceptance; `leda` restores the original voice. Set `legacy` to roll back WaveNet; use `custom` to activate optional `TTS_VOICE` and `TTS_EN_VOICE`. |
| `TTS_VOICE_TRIAL_ENABLED` | Optional; defaults to true for Google profiles. Set false to disable per-call opt-in without changing Leda. |
| `SPEECH_TIMEOUT_MS` | Optional end-of-speech timeout for both languages. Defaults to 1500 ms. Accepts 600–5000 or `auto`; with turn detection enabled, numeric values are floored at 1200 ms. |
| `STT_TURN_DETECTION` | Optional; defaults to `true`. Enables audio-based end-of-turn detection with 500 ms minimum silence. Set `false` only to use the conventional configured timeout. |
| `MAX_CALL_SECONDS` | Optional; defaults to 180. The Vercel adapter accepts 30–210; the relay Function gets 240 seconds including cleanup. |
| `MAX_CONCURRENT_CALLS`, `MAX_TURNS` | Optional; defaults are 3 concurrent sockets per instance and 18 user turns per call. These are not billing limits. |

## 2. Verify the public endpoints

For the emotion evaluation branch, inspect the isolated preview deployment before any production change. For an approved production release, confirm that Vercel completed the deployment for that commit. Run these checks from the repo without credentials.

```sh
npm ci
npm test
npm run check:vercel -- https://ly-ly-twilio-hackathon.vercel.app
```

The smoke check expects `GET /api/healthz` to return 200 with configuration present (prior production baseline reports `npc-welcome-leda-20261224`; new opt-in trial release reports `npc-voice-trial-20261224`, with `X-LyLy-TTS-Profile: leda`, `X-LyLy-Emotive-TTS: false`, and `X-LyLy-Voice-Trial: true` expected. This means only explicit in-call trial commands can switch TTS) and **unsigned** `POST /api/twilio/voice` and unsigned `wss://HOST/api/twilio/relay` upgrades to return 403. The health header `X-LyLy-Speech-Timeout-Ms` reports the effective non-secret endpointing setting. This verifies the deployed endpoints and rejection behavior, not a successful signed Twilio call. Server logs contain numeric `first_text`, `reply_ready` and `first_playback` timing events; distinguish the first neutral acknowledgment from the actual scene response. Confirm the production alias is reachable from outside your Vercel account; a generated preview URL may be behind [Deployment Protection](https://vercel.com/docs/deployment-protection). Keep signature validation enabled on both Twilio routes. Do not send real family data to the demo.

## 3. Verify the existing Twilio connection

1. In [Twilio Conversation Relay onboarding](https://www.twilio.com/docs/voice/conversationrelay/onboarding), review and accept the service terms where required.
2. The demo number **+1 447-221-4879** uses **POST `https://ly-ly-twilio-hackathon.vercel.app/api/twilio/voice`**. The application returns **`wss://ly-ly-twilio-hackathon.vercel.app/api/twilio/relay`** in TwiML with both `vi-VN` and `en-US` language profiles. Keep these URLs unchanged.
3. If Twilio shows 403, first verify the exact stable URL, webhook method, account/subaccount token, and production access settings. Do not bypass signature checking. If a call opens with no reply, inspect Twilio's debugger and the Vercel Function logs for the same call, then check Gemini model access.

The webhook requests Deepgram `nova-3-general` with `transcriptionLanguage="multi"` for the whole call. Twilio manages recognition, so the server needs no Deepgram key. Google TTS starts in `vi-VN` and switches between the two configured voices. Only recognition uses `multi`.

Verify this provider combination with a live call. [Twilio's automatic detection guidance](https://www.twilio.com/docs/voice/twiml/connect/conversationrelay#automatic-language-detection) warns about provider restrictions for `multi` and specifies ElevenLabs for multilingual TTS. If the call ends during setup, check the Twilio Debugger for a provider or language error. The HTTP and WebSocket smoke checks cannot detect that failure.

## 4. Check the judge's experience before submitting

- Call from an outside phone number that was **not** verified in the Twilio account. Twilio trial [can block inbound calls from unverified numbers](https://www.twilio.com/docs/api/errors/21264). A test from the owner's own verified number is not enough.
- Listen for the Vietnamese greeting followed by the English invitation. Try interrupting each part on separate calls.
- Start in English with a genre request (for example, a detective mystery). Check that the next scene and options are English. Ask “Nhắc lại” and check the same scene in Vietnamese. Only after the choices are spoken, say a natural number selection such as “Anh chọn 1” or “Anh chọn số một”. Verify the next scene follows that actual option, not merely that the number was understood. Try an out-of-range number and a creative action; the story must not reset or silently select a different option.
- Interrupt an in-progress answer, change your mind, request a hint or inventory. Try a wrong STT language tag in local tests and a clear language switch on the phone. Ask an unrelated question and verify the conversation returns to the story.
- Say “Thank you” on its own; the call continues. Then say “Good night” or “Cảm ơn, anh đi đây”; listen for the farewell before disconnect. On a separate call, wait in silence for a single check-in and graceful closing.
- Redial and request an unrelated genre. Inspect whether the story state starts fresh and the new generated plot differs. A fresh connection starts a new story; no caller data are stored.
- Record a real call for the public YouTube demo, include English subtitles for Vietnamese audio, and keep the number and service available through judging. Follow the [official rules](https://twilio.devpost.com/rules). Save the checked-in SHA and the stable demo number in the submission evidence.
- **Rollback:** If a later deploy breaks a working demo, roll back only the contest project's production alias to its last known-good deployment, verify it with an outside call, and check that Twilio still points to that stable alias.

Local unit tests simulate Twilio and the model. They do not verify deployed platform behavior, pronunciation, actual call latency, or judge access. The helper and preparation do not provision a number, publish a demo, or submit an entry.
