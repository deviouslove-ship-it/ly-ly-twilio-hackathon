# Track 2 responsive open storytelling
Base 9d9b1c924fe8d7672f90710af3b455bba150a244. The previous release and QA report remain historical. No hardcoded narrative graph, model/provider change, database, or Track 1 change.

- Default endpointing 1000 → 850 ms; explicit configured value wins and health exposes it as a non-secret response header.
- Fast meta actions remain local; slow creative scene generation emits one neutral acknowledgment after 1300 ms from final transcript, then only the validated story is spoken. The filler never becomes a clue or choice. Timing logs contain numeric service/playback values only.
- All authored direct Vietnamese address is “quý khách”, with “em” for Ly Ly. Gemini prompt uses the same rule regardless of voice; sentence-initial direct model phrasing is normalized on output without changing story state. English remains unchanged. No gender inference.
- New mock tests cover first speech vs actual response timing, interruption during acknowledgment (aborted proposal cannot change world), and interruption after committed scene with unheard clue: repeat in another language reads that same generated clue and options, no new generation.
- Baseline 31 tests plus 3 new controls. Model and telephony simulated; no real-call latency or pronunciation claim.

Final repeated result: 34/34 passed three consecutive runs; zero failures; git diff --check clean.
