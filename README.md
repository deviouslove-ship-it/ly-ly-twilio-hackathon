# Call Ly Ly | Voice-First NPC

Call **[+1 447-221-4879](tel:+14472214879)** to meet Ly Ly, a mischievous storytelling cat who improvises interactive fiction. Choose any setting, genre, character or action, or ask Ly Ly to invent an entirely new story. The opening contains no predefined story choices. Speak Vietnamese or English, switch languages mid-story, solve challenges, collect items, and reach different endings. All you need is a phone.

Twilio Programmable Voice connects the phone to Conversation Relay. The Node.js WebSocket server receives Gemini's structured scene proposals over a stream, validates them, and sends only the selected language's spoken narrative and choices to Twilio. Both entry points validate Twilio signatures. Each call tracks its own title, goal, location, events, inventory, options and ending. No fixed story graph or answer bank is installed. The app saves no recordings or transcripts and does not promise continuity across new connections. Twilio, Deepgram and Google process the conversation. Please avoid sensitive information.

## How switching works

You can start in English or Vietnamese, even during the greeting. The call requests [Deepgram Nova-3 multilingual recognition](https://developers.deepgram.com/changelog/2026/10/23) through Twilio with `speechModel="nova-3-general"` and `transcriptionLanguage="multi"`. Recognition stays multilingual from the first utterance through the end of the call.

The greeting starts in Vietnamese, welcoming listeners to Ly Ly’s world of adventure and inviting them to choose the story’s world. The English invitation uses a separate text message tagged with `lang="en-US"`. Both parts allow interruptions. By default, Google Leda reads each reply using one of two language-specific voices. A separately opt-in ElevenLabs v4 evaluation profile can render expressive speech.

| Detected language | Reply language | Default Google voice |
| --- | --- | --- |
| `vi` | Vietnamese (`vi-VN`) | `vi-VN-Chirp3-HD-Leda` |
| `en` | US English (`en-US`) | `en-US-Chirp3-HD-Leda` |

The server reads [Twilio's `prompt.lang` field](https://www.twilio.com/docs/voice/conversationrelay/websocket-messages#prompt-message) on each final utterance, prioritizing clear Vietnamese or English transcript evidence over a wrong tag. Gemini also reports the caller language, and a numeric answer keeps the previous voice. On a switch, a [language message](https://www.twilio.com/docs/voice/conversationrelay/dynamic-configuration#switch-languages) changes only `ttsLanguage`. Gemini continues the same story in the selected language. The latest scene, item labels and choices are bilingual, so repeating a scene or checking items does not require another model call.

### Optional expressive voice trial (Leda remains the production default)

On the normal phone number, say **“Ly Ly, thử giọng mới”** to opt in for this call only. Say **“Ly Ly, trở về giọng cũ”** to restore Leda; each new call starts on Leda. A voice switch is acknowledged only after Twilio reports the matching provider and voice, and failures trigger restoration. Set `TTS_VOICE_TRIAL_ENABLED=false` to disable the per-call trial completely. A separate evaluation deployment may also set `TTS_VOICE_PROFILE=elevenlabs-v4`. Twilio's published Vietnamese ElevenLabs voice ID `foH7s9fX31wFFH2yqrFa` with the `-v4` model suffix is used for both Vietnamese and English, keeping one speaker. No additional ElevenLabs API key is used by this application. Google Leda remains the production default. The per-call trial restores the original Google voice through a dynamic config request on synthesis errors; an ElevenLabs-default test deployment uses Twilio provider failover.

Callers can request a whisper, happy, sad, suspenseful, calm, excited, slower, faster or natural delivery, including mid-story. The interpreter separates voice instructions from fictional actions; a style-only turn does not advance the world. A style persists for the call until it is changed. The server alone generates allowlisted audio tags; ElevenLabs v4 receives no SSML. If Twilio reports Google failover, future text has no ElevenLabs tags. An invalid provider/voice combination can still prevent setup; roll back with `TTS_VOICE_PROFILE=leda`.

Current checks use mock Gemini/Twilio protocol messages. **Actual Vietnamese pronunciation, emotional sound, first-audio latency and any billing difference must be checked on a real test call before making v4 the production default.** See [QA-EMOTIVE-20261224.md](QA-EMOTIVE-20261224.md).

## Play naturally

- Begin with a genre, place or character of your choice: for example, a detective mystery, a space adventure or a fairy-tale forest. The greeting invites any theme or a surprise story; it does not offer numbered options.
- After Ly Ly has read out the current options, say the number naturally (for example, “Anh chọn số một” or “I pick number two”), or describe your own action. A number before any options exist needs clarification. You can ask for a hint, repeat the last scene, check the inventory, or restart at any time.
- Choices and story consequences are generated by Gemini. The server keeps the world state consistent at a structural level: it rejects invalid choices, incorrect inventory losses/duplicates, story-identity changes, premature endings and stale/aborted model replies. Narrative coherence still depends on the model.
- Casual thanks does not end the call. Clear farewells and closing wishes trigger a friendly farewell, and the relay ends after playback (with a fallback timer). Unclear speech or upstream errors leave progress unchanged. Repeated unrelated or abusive speech gets a polite boundary and a graceful exit. Silence after playback prompts once, then ends the call if there is no reply.

## Deploy on Vercel

Use the [Vercel deployment and judge-call checklist](DEPLOY-VERCEL.md) for the contest project. The Vercel entrypoints use paths under `/api` and require no Docker deployment.

## Run locally or deploy to another Node host

1. Use Node.js 22+ or build the Dockerfile. Run `npm ci` and `npm test` in this directory.
2. Copy `.env.example` to `.env` for local use. For deployment, set those variables in the hosting platform. Use a separate Gemini key for this demo and the auth token for the Twilio account or subaccount that hosts the number. Never commit credentials. Leave the default Gemini model unless you have verified the replacement supports streaming text.
3. Host this directory as a Node service with HTTPS and WebSocket upgrades enabled. Set `PUBLIC_BASE_URL` to the exact public HTTPS origin, with no path. Start with `npm start`; `GET /healthz` confirms the listener is up, not that Twilio and Gemini are connected. The proxy must preserve `X-Twilio-Signature` and allow sockets to remain open for the configured call duration.
4. Follow [Conversation Relay onboarding](https://www.twilio.com/docs/voice/conversationrelay/onboarding). For a standalone host, configure a separate test number or TwiML App to **POST https://YOUR_HOST/twilio/voice**. The webhook supplies `wss://YOUR_HOST/twilio/relay`.
5. Dial from a separate phone. Before relying on the number for judging, use a second phone that you have not pre-verified with Twilio to prove the judge path works. Twilio [restricts inbound callers on trial accounts](https://www.twilio.com/docs/api/errors/21264). Keep the number, hosting and both service balances active through the judging period.

For Vietnamese dialogue Ly Ly calls herself “em” and addresses the caller as “quý khách” without guessing gender. The default recognition profile uses ConversationRelay Turn Detection with 500 ms minimum silence and 1500 ms uncertainty fallback. Unfinalized prompts are diagnostic-only; actual response timing varies. Local repeat, hint, inventory, replay, thanks and farewell do not require a model call. The storytelling path does not speak automatic thinking fillers; it returns a coherent longer passage and only then offers choices. Timing telemetry separates acknowledgment, actual scene output and playback. If the caller interrupts a committed scene before hearing a clue, they may ask to repeat the choices in either language without generating a different scene.

The defaults cap each call at three minutes and 18 user turns, allow three simultaneous calls per server instance, and give each response turn up to 15 seconds, including generation and any bounded retry. These are per-instance protections, not billing limits. A hung or empty answer receives a brief spoken fallback. For a signature error, check the exact public URL, account token and proxy configuration; do not disable signature validation. The host must pass the full real-call test before submission.

## Judge smoke test and demo shot list

1. Listen for the two languages and interrupt the greeting. Say “A detective mystery in a rainy city” or “Surprise me”. Wait for the first generated scene and numbered choices; no particular ending or answer is preinstalled.
2. After the options are spoken, switch to Vietnamese with “Anh chọn số một” or use “I choose number one”. Check that the next scene actually follows option one, including plausible consequences, rather than silently taking another option. Try an out-of-range number, then a creative action, and ask for a hint or inventory. Use “Nhắc lại lựa chọn” to check that the same world is maintained.
3. Interrupt, change your mind, ask an unrelated question, and return to the adventure. Say “Cảm ơn Ly Ly” and check it does not hang up.
4. Say “Chúc Ly Ly ngủ ngon” or “Goodbye”. Listen for the farewell before the call ends. On another call, stay silent across two waits.
5. Redial and request a completely different genre or setting. Follow its choices to an ending and replay, checking that the new call starts fresh.
6. Record a live call with English subtitles for Vietnamese speech. Follow the [official rules](https://twilio.devpost.com/rules).
**Verification boundary:** Local automated tests use simulated Twilio and Gemini. No real phone call, speech quality, end-to-end latency, hosting, or judge access has been verified by those tests.
