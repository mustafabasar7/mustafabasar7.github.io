# Intro redesign notes (2026-12-14)
- Goal: visitors close the page in seconds. Hook them at once, keep it simple, offer depth on request.
- Branch: `simple-intro` (not committed). Files: `src/components/BigIntro.tsx`, CSS at end of `src/styles.css`, wired in `Shell.tsx` (`<BigIntro />`, "Guided Tour" button calls `openBigIntro()`). Auto-start from `Playground.tsx` removed. Old `src/tour.ts` is unused.
- Flow: Hook screen (auto typing attack -> huge "403 BLOCKED") -> "Try to break it" (close) or "How? 30 sec" (5 big steps).
- Research: `ONBOARDING-RESEARCH.md` (3-5 steps best; click-triggered tours complete more; always Skip).
- Storage key: `mb_big_intro_seen_v1`.
- "Try to break it" now sends the real jailbreak preset (event `mb-run-attack`, handled in Playground.tsx); the live 403 guardrail error shows. Hook text matches the guardrail regex.
- Checked: desktop + 390px hook screen, all 5 steps fit without overflow (1280x720), auto-send 403, tsc clean, `vite build` OK. Mobile (390px) result after "Try to break it" scrolls into view (verified). Not done: Turkish copy (site is for an English audience), push (user decides; working tree also holds user edits). Repo-wide biome format errors (CRLF) are pre-existing.
