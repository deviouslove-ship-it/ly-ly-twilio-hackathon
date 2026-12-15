# Deploy the contest version on Vercel

Use a **new Vercel project** for [ly-ly-twilio-hackathon](https://github.com/deviouslove-ship-it/ly-ly-twilio-hackathon). Do not connect it to the personal Android Ly Ly Voice project, its domain, or its environment variables. Creating or importing a Vercel project may immediately trigger a deployment; do this only when you are ready.

## 1. Prepare the project

- Import the contest repo, branch `main`, root directory `.`. Choose **Other** for Framework Preset, a supported Node.js version (24.x recommended), and **Fluid Compute**. Leave the build/output overrides empty. These API routes export a Node HTTP server following [Vercel's WebSocket guide](https://vercel.com/docs/functions/websockets).
- Set these variables for **Production** in Vercel before configuring the Twilio number. If the stable domain is assigned only after importing, fill in the final value and deploy again before using the endpoints.

| Variable | Value |
|---|---|
| `PUBLIC_BASE_URL` | Exact stable production HTTPS origin, e.g. `https://ly-ly-twilio-hackathon.vercel.app`. No path, query, generated deploy URL, or redirect. |
| `TWILIO_AUTH_TOKEN` | Auth token for the Twilio account/subaccount that owns the demo number. Never commit or paste the token into a public place. |
| `GEMINI_API_KEY` | A separate Gemini key for the demo; set budget controls separately from the home project. |
| `GEMINI_MODEL` | Optional; defaults to `gemini-3.5-flash-lite`. Change only after checking model access and streaming compatibility. |
| `MAX_CALL_SECONDS` | Optional; defaults to 180. The Vercel adapter accepts 30–210; the relay Function gets 240 seconds including cleanup. |
| `MAX_CONCURRENT_CALLS`, `MAX_TURNS` | Optional; defaults are 3 concurrent sockets per instance and 18 user turns per call. These are not billing limits. |

## 2. Verify the public endpoints

Run from the repo after deployment (no secrets required):

```sh
npm ci
npm test
npm run check:vercel -- https://YOUR-PRODUCTION-DOMAIN
```

The smoke check expects `GET /api/healthz` to return 200 with configuration present and **unsigned** `POST /api/twilio/voice` and unsigned `wss://HOST/api/twilio/relay` upgrades to return 403. This verifies the deployed endpoints and rejection behavior, not a successful signed Twilio call. Confirm the production alias is reachable from outside your Vercel account; a generated preview URL may be behind [Deployment Protection](https://vercel.com/docs/deployment-protection). Keep signature validation enabled on both Twilio routes. Do not send real family data to the demo.

## 3. Point Twilio at the new project

1. In [Twilio Conversation Relay onboarding](https://www.twilio.com/docs/voice/conversationrelay/onboarding), review and accept the service terms where required.
2. Set the demo number's incoming voice webhook (or its TwiML App Voice URL) to **POST `https://HOST/api/twilio/voice`**. The application returns **`wss://HOST/api/twilio/relay`** in TwiML. Do not mix these paths with the standalone Node server's `/twilio/*` paths.
3. If Twilio shows 403, first verify the exact stable URL, webhook method, account/subaccount token, and production access settings. Do not bypass signature checking. If a call opens with no reply, inspect Twilio's debugger and the Vercel Function logs for the same call, then check Gemini model access.

## 4. Check the judge's experience before submitting

- Call from an outside phone number that was **not** verified in the Twilio account. Twilio trial [can block inbound calls from unverified numbers](https://www.twilio.com/docs/api/errors/21264). A test from the owner's own verified number is not enough.
- Hear the greeting in Vietnamese, choose the magic door, speak over Ly Ly to ask for the bread instead, and confirm the old response stops and the story follows the new request. Hang up and dial again; the new call should not remember the previous story.
- Record a real call for the public YouTube demo, include English subtitles for Vietnamese audio, and keep the number and service available through judging. Follow the [official rules](https://twilio.devpost.com/rules). Save the checked-in SHA and the stable demo number in the submission evidence.
- **Rollback:** If a later deploy breaks a working demo, roll back only the contest project's production alias to its last known-good deployment, verify it with an outside call, and check that Twilio still points to that stable alias.

Local unit tests simulate Twilio and the model. They do not verify deployed platform behavior, pronunciation, actual call latency, or judge access. The helper and preparation do not provision a number, publish a demo, or submit an entry.
