# Call Ly Ly | Voice-First NPC

Ly Ly is a Vietnamese-speaking storyteller in an imaginary kitchen. Callers choose what happens next and can interrupt her mid-story to change the scene. The new phone mode does not require the Android app or a running phone at home.

**Call path:** phone → Twilio Programmable Voice → Conversation Relay → this Node.js WebSocket server → Gemini text stream → Conversation Relay speech. Twilio handles Vietnamese speech recognition and playback. The relay validates Twilio signatures on both entry points and keeps only a short, bounded conversation in memory for each call. It does not store recordings or transcripts or connect to personal reminders, accounts or home memory. Twilio and Google still process the conversation; do not use sensitive information in the demo.

## Deploy on Vercel

Use the [Vercel deployment and judge-call checklist](DEPLOY-VERCEL.md) for the contest project. The Vercel entrypoints use paths under `/api` and require no Docker deployment.

## Run locally or deploy to another Node host

1. Use Node.js 22+ or build the Dockerfile. Run `npm ci` and `npm test` in this directory.
2. Copy `.env.example` to `.env` for local use. For deployment, set those variables in the hosting platform. Use a separate Gemini key for this demo and the auth token for the Twilio account or subaccount that hosts the number. Never commit credentials. Leave the default Gemini model unless you have verified the replacement supports streaming text.
3. Host this directory as a Node service with HTTPS and WebSocket upgrades enabled. Set `PUBLIC_BASE_URL` to the exact public HTTPS origin, with no path. Start with `npm start`; `GET /healthz` confirms the listener is up, not that Twilio and Gemini are connected. The proxy must preserve `X-Twilio-Signature` and allow sockets to remain open for the configured call duration.
4. Follow [Conversation Relay onboarding](https://www.twilio.com/docs/voice/conversationrelay/onboarding). Configure the Voice webhook for your Twilio number or its TwiML App as **POST https://YOUR_HOST/twilio/voice**. The webhook supplies `wss://YOUR_HOST/twilio/relay`. Keep the default Vietnamese configuration for the first call.
5. Dial from a separate phone. Before relying on the number for judging, use a second phone that you have not pre-verified with Twilio to prove the judge path works. Twilio [restricts inbound callers on trial accounts](https://www.twilio.com/docs/api/errors/21264). Keep the number, hosting and both service balances active through the judging period.

The defaults cap each call at three minutes and 18 user turns, allow three simultaneous calls per server instance, and give each model request nine seconds. These are per-instance protections, not billing limits. A hung or empty answer receives a brief spoken fallback. For a signature error, check the exact public URL, account token and proxy configuration; do not disable signature validation. The host must pass the full real-call test before submission.

## Judge smoke test and demo shot list

1. Dial the demo number. Expect a Vietnamese greeting and a choice: a magic door or the smell of freshly baked bread.
2. Say “Mở cánh cửa phép thuật” (“Open the magic door”). Ly Ly should tell the start of a story.
3. Speak over her reply: “Khoan, đi tìm bánh đi” (“Wait, let's look for bread”). Playback should stop promptly and the next reply should follow the new choice.
4. End with “Tạm biệt” (“Goodbye”), then call again. A fresh call should not remember the previous story.
5. Record an end-to-end call from an external phone. Add English subtitles. Show the interruption live; do not substitute a mock or splice over a delayed response. In the submission description, explain the significant new work: Twilio phone access, streaming Vietnamese dialogue, turn interruption, and independent calls. Follow the [official rules](https://twilio.devpost.com/rules) for public code with an open-source license, phone access, English materials, and a public YouTube video under three minutes.

**Verification boundary:** Local automated tests use simulated Twilio and Gemini. No real phone call, speech quality, end-to-end latency, hosting, or judge access has been verified by those tests.
