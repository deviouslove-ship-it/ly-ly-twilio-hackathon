# Call Ly Ly | Voice-First NPC

Call **[+1 447-221-4879](tel:+14472214879)** to meet Ly Ly, a mischievous storytelling cat in an imaginary kitchen. Pick the magic door or follow the smell of freshly baked bread. Speak Vietnamese or English, switch languages mid-story, or interrupt Ly Ly to change the scene. All you need is a phone.

Twilio Programmable Voice connects the phone to Conversation Relay. The Node.js WebSocket server streams Gemini's replies back to Twilio for speech. Both entry points validate Twilio signatures. The server keeps a short history in memory for each call and saves no recordings or transcripts. Twilio and Google process the conversation. Please avoid sensitive information.

## How switching works

The interruptible greeting starts in Vietnamese. A queued English reply tagged with `lang="en-US"` uses the English voice without changing the initial recognizer. The [TwiML language settings](https://www.twilio.com/docs/voice/twiml/connect/conversationrelay#language-settings) configure Google speech recognition and playback for both languages.

| Language | Speech model | Default voice |
| --- | --- | --- |
| Vietnamese (`vi-VN`) | `latest_long` | `vi-VN-Wavenet-A` |
| US English (`en-US`) | `telephony` | `en-US-Wavenet-F` |

The server checks each final transcript for language cues. On a switch, it sends a [Conversation Relay language message](https://www.twilio.com/docs/voice/conversationrelay/dynamic-configuration#switch-languages) before the next spoken reply. The voice and recognizer change together. Gemini continues with the same story history.

Google starts in Vietnamese and recognizes one language at a time. [Twilio's prompt language field](https://www.twilio.com/docs/voice/conversationrelay/websocket-messages#prompt-message) reflects the active recognizer. The first phrase in a different language can be misheard, especially if it is short. Try a full sentence such as “Please open the magic door” or “Mình đi tìm bánh nhé” if a switch is missed.

## Deploy on Vercel

Use the [Vercel deployment and judge-call checklist](DEPLOY-VERCEL.md) for the contest project. The Vercel entrypoints use paths under `/api` and require no Docker deployment.

## Run locally or deploy to another Node host

1. Use Node.js 22+ or build the Dockerfile. Run `npm ci` and `npm test` in this directory.
2. Copy `.env.example` to `.env` for local use. For deployment, set those variables in the hosting platform. Use a separate Gemini key for this demo and the auth token for the Twilio account or subaccount that hosts the number. Never commit credentials. Leave the default Gemini model unless you have verified the replacement supports streaming text.
3. Host this directory as a Node service with HTTPS and WebSocket upgrades enabled. Set `PUBLIC_BASE_URL` to the exact public HTTPS origin, with no path. Start with `npm start`; `GET /healthz` confirms the listener is up, not that Twilio and Gemini are connected. The proxy must preserve `X-Twilio-Signature` and allow sockets to remain open for the configured call duration.
4. Follow [Conversation Relay onboarding](https://www.twilio.com/docs/voice/conversationrelay/onboarding). For a standalone host, configure a separate test number or TwiML App to **POST https://YOUR_HOST/twilio/voice**. The webhook supplies `wss://YOUR_HOST/twilio/relay`.
5. Dial from a separate phone. Before relying on the number for judging, use a second phone that you have not pre-verified with Twilio to prove the judge path works. Twilio [restricts inbound callers on trial accounts](https://www.twilio.com/docs/api/errors/21264). Keep the number, hosting and both service balances active through the judging period.

The defaults cap each call at three minutes and 18 user turns, allow three simultaneous calls per server instance, and give each model request nine seconds. These are per-instance protections, not billing limits. A hung or empty answer receives a brief spoken fallback. For a signature error, check the exact public URL, account token and proxy configuration; do not disable signature validation. The host must pass the full real-call test before submission.

## Judge smoke test and demo shot list

1. Listen for Vietnamese followed by English. On a second call, try interrupting the greeting.
2. Start in English with “The door” or “The first one.” Expect a short story in English ending with a choice.
3. Say “Kể tiếp đi” (“Keep going”). Check that the same scene continues in Vietnamese. Answer “The second one” to pick the most recent second option in English.
4. Interrupt with “Khoan, đi tìm bánh đi” (“Wait, let's look for bread”). The old reply should stop and the story should follow the bread in Vietnamese. End with “Tạm biệt” or “Goodbye.”
5. Call again and start with “Bánh” (“Bread”). Check that the story starts fresh in Vietnamese. Interrupt with “Wait, open the magic door instead” and listen for English.
6. Record a real call and subtitle Vietnamese dialogue in English. Show the interruption live. Follow the [official rules](https://twilio.devpost.com/rules) for the submission.

**Verification boundary:** Local automated tests use simulated Twilio and Gemini. No real phone call, speech quality, end-to-end latency, hosting, or judge access has been verified by those tests.
