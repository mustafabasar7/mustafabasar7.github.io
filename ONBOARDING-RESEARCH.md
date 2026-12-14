# Onboarding Research: AI Control Panel

## 1. Best practices (product tours / interactive demos)

- **Length:** 3-4 steps complete best. Chameleon (550M data points): 3 steps = 72%, 4 steps = 74%, 7+ steps = 16%. Completion drops about 50% at step 5. https://www.chameleon.io/blog/mastering-product-tours , https://www.chameleon.io/benchmark-report-quick-wins
- **One job per tour:** one idea, one action. Linear beats branching. https://www.guideflow.com/blog/product-tour-best-practices , https://docs.navless.ai/building-interactive-demos/best-practices-and-launching/tour-building-best-practices
- **Copy length:** vendors say 10-30 words per step. Opening steps are shortest (10-20, Navattic). Our goal is stricter: headline <=8 words, body <=15 words. https://docs.navattic.com/help/best-practices
- **Opt-in beats forced:** click-triggered tours complete at 67%, delay-triggered at 31%. About 70% skip imposed tours. Add a visible Skip and a "Replay tour" button.
- **Progressive disclosure:** show only the next idea. Put a progress indicator ("2 of 4") up front.
- **Try it yourself:** end on one real action. The tour should be a bridge to that action, not a dead-end "Done" modal (Guideflow).
- **Mobile:** mobile viewers stay about 1.2 min vs 2.7 min on desktop. Cut copy further. Tooltips pointing off-screen break, so full-screen cards avoid that problem (Navless, Navattic).
- **Inference (not a cited rule):** giant full-screen type with no pointers fits this app. It removes anchoring and mobile bugs.

## 2. Examples of simple AI gateway / guardrail / MCP explainers

1. **Gravitee AI Gateway:** hero "One gateway. Every AI Interaction Governed, Managed and Secured." Then a 5-step "request to enforced response" flow: route, authenticate, apply policy, trace, return. https://www.gravitee.io/platform/ai-gateway
2. **Cloudflare AI Gateway:** "An intelligent control plane for your AI applications." Three benefit cards: reduce cost, improve reliability, add observability. Setup is "one line." https://www.cloudflare.com/products/ai-gateway/
3. **LiteLLM:** "Put your full AI stack behind one key." Diagram of Your App to AI Gateway to LLMs / MCPs / Agents. One-sentence definition below the fold. https://www.litellm.ai/
4. **Portkey:** "Secure your AI apps with guardrails." Three claims: block injections on input, stop leaks on output, see logs. https://portkey.ai/features/guardrails
5. **Island:** two headings, "Manage every inference call" and "Control tools and connectors." Each has three bullets. https://www.island.io/product/ai/ai-gateway

**Pattern:** a one-line promise, a simple "App to Gateway to Models/Tools/Agents" picture, and 3-5 steps or cards. All are written for enterprise buyers, so our plain-language version can beat them.

Source for the MCP vs A2A framing (tool vs agent, USB-port and "phone a coworker" analogies): https://addyosmani.com/agents/14-agent-protocols-mcp-and-a2a/

## 3. Plain-language one-liners (beginner level)

- **AI gateway:** "A front door every AI request walks through, so one place can check it, log it, and send it where it should go."
- **Guardrails (prompt injection block):** "A bouncer that reads each message first; if someone tries to trick the AI with sneaky orders, it stops them (error 403, 'forbidden') before the AI ever sees it."
- **MCP tool server:** "A menu of actions (like search or send email) that an AI can use, in one standard format, like a USB port for tools."
- **A2A delegation:** "When one AI gets a big job and hands part of it to another AI that is better at it, like asking a coworker."
- **SLM cost routing:** "Easy questions go to a small, cheap AI and hard ones go to a big, expensive AI, so you save money and still get good answers."

(Definitions match the cited sources: MCP = standard connection for tools; A2A = agents delegate tasks to other agents; prompt injection = text that overrides instructions. Gravitee confirms guardrails can deny a request before the LLM sees it.)

## 4. Recommended structure: 5 full-screen steps + live try-it

Slightly above the 3-4 sweet spot, but each card is one short sentence, with an always-visible Skip and progress dots "1/5". Steps 1-4 are static big type. Step 5 is the interaction.

| # | Headline (<=8 words) | Big body (<=15 words) |
|---|---|---|
| 1 | AI needs a front door | Every AI request passes through one gateway before it reaches a model. |
| 2 | Guardrails block tricky attacks | Sneaky "ignore your rules" messages are stopped with a 403 before the AI sees them. |
| 3 | AI uses tools and teammates | Tool servers (MCP) give it abilities. Delegation (A2A) hands work to other AIs. |
| 4 | Small AI first, saves money | Easy questions go to a cheap model; only hard ones use the big one. |
| 5 | Now try to break it | Press "Send attack" and watch the guardrail block it live. |

Notes for implementation:
- Replace driver.js popovers with a full-screen overlay: headline 48-72px (clamp), body 24-32px, one accent color, large Next button, Skip top-right.
- Persist "seen" in localStorage inside try/catch. Add a "Replay intro" link in the header.
- On mobile, use the same cards, stacked, with a thumb-reachable Next button.
- Step 5 closes the overlay and pre-fills the attack prompt. Success state: red "403 Blocked" badge with a one-line reason.
