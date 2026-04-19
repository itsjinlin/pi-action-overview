# Action Overview Widget — Output Area Overview Handoff

> Last updated: 2026-04-19  
> Repository: `/Users/wjinlin/code/pi-lab`  
> Branch: `feat/output-area-overview`  
> Baseline commit: `607334d` (`first: 初始化 action overview widget 扩展`)

## 1. Background and target

The original extension renders **action-overview-widget** as a fixed widget **above the editor** using `ctx.ui.setWidget(...)`.

The current feature goal is to move it into the **assistant output area / transcript area**, specifically as an extensible overview panel that appears **above assistant output**.

The user explicitly chose the custom-message direction:

- **Chosen direction**: implement as an **in-transcript custom block/message**
- **Do not** continue with the editor-above fixed widget approach
- Prefer the route that is **more extensible** for future capabilities

## 2. User constraints and preferences

These constraints are important and should be preserved by any future agent:

1. **Do not implement unclear placement behavior based on guesswork.** If ordering/placement semantics are uncertain, clarify first or document the uncertainty before pushing the implementation further.
2. **Favor extensibility** over the smallest possible patch.
3. The intended direction is what we previously referred to as **“方案 1”**:
   - show the overview in the assistant output area
   - likely via custom message rendering
4. Before feature work started, the local repo was initialized and a baseline commit was created. That baseline should remain the rollback point.

## 3. Current repo state

### Git

- Repo initialized locally
- Baseline commit exists:
  - `607334d` — `first: 初始化 action overview widget 扩展`
- Working branch:
  - `feat/output-area-overview`

### Current working tree status at handoff time

At the time of writing this handoff, the tree contains:

- modified: `action-overview-widget/index.ts`
- modified: `action-overview-widget/types.ts`
- untracked: `.gitignore`

Important:

- The `.gitignore` file is present in the working tree but is **not part of the feature work** for output-area overview.
- The changes in `index.ts` and `types.ts` are **partial / in-progress** and **not yet validated as production-ready**.
- No new commit was made for the partial output-area implementation yet.

## 4. Relevant files

Main extension files:

- `action-overview-widget/index.ts`
- `action-overview-widget/format.ts`
- `action-overview-widget/types.ts`
- `action-overview-widget/README.md`

Current README still describes the extension as an **above-editor widget**, so it is now partially outdated with respect to the target direction.

Also note:

- README still mentions `compact-tool-renderer`, but there is **no** `compact-tool-renderer/` directory in this repo.
- That mention should be cleaned up when the feature is finalized.

## 5. What was already completed before this handoff

These items were already completed successfully:

### Lifecycle compatibility update

`action-overview-widget/index.ts` had already been updated earlier to match current pi lifecycle behavior:

- removed reliance on obsolete `session_switch`
- uses `session_start` for init/reset
- uses `session_shutdown` for cleanup
- added reusable reset behavior

### README improvements already done earlier

`action-overview-widget/README.md` was previously updated to include:

- one-off usage with `pi -e`
- project-local auto-discovery install path
- global auto-discovery install path
- `/reload` workflow
- `pi install` / settings usage
- compatibility note for `session_start` / `session_shutdown`

### Git setup already done earlier

- repository initialized
- first commit created
- feature branch created and checked out

## 6. Investigation work completed so far

A substantial amount of pi API/source investigation was already done before attempting implementation.

### pi version examined

- `@mariozechner/pi-coding-agent 0.67.68`

### Docs/source examined

The following areas were inspected during investigation:

- extension docs
- TUI docs
- packages docs
- interactive mode custom message rendering path
- extension event/type definitions
- custom message APIs
- agent loop / turn ordering behavior
- extension examples for message renderers and widgets

### Important API findings

#### 6.1 Editor widget API is not suitable for the new placement

- `ctx.ui.setWidget(...)` only supports placement around the editor area
- It is **not** the right API for transcript/assistant-output placement

#### 6.2 `setWorkingMessage(...)` is too lightweight

- `ctx.ui.setWorkingMessage(...)` can show transient status text
- but it is not a strong fit for a richer, extensible, structured overview panel

#### 6.3 Custom message rendering is the right technical direction

The relevant APIs are:

- `pi.registerMessageRenderer(customType, renderer)`
- `pi.sendMessage({ customType, content, display, details }, options?)`

This is the best-fit direction for rendering inside the assistant output / transcript stream.

#### 6.4 Custom messages can leak into LLM-visible context unless filtered

A very important finding:

- custom messages are converted into LLM-visible user/context messages by the normal message conversion pipeline
- therefore, UI-only overview messages should **not** be blindly added without filtering

Mitigation identified:

- use the extension `context` event to filter out overview custom messages before they reach the LLM context

#### 6.5 Updating an existing custom message is not directly supported

Another key limitation:

- there is no straightforward API to mutate or replace an already-sent custom message in place

This led to the current design idea:

- send a custom message as a **marker/anchor**
- let the custom renderer read from shared in-memory state
- update the rendered component in memory for live refreshes

This is currently the most promising approach, but it still needs careful validation.

#### 6.6 Ordering / placement semantics are still not fully guaranteed

This is the main unresolved product/technical issue discovered so far.

`pi.sendMessage(..., { deliverAs: "steer" })` appears to queue a custom message into the active flow, but the exact transcript position needs more real validation.

Observed/inspected behavior suggests:

- custom messages can appear in the transcript flow before a later assistant response
- however, this does **not automatically guarantee** perfect “always directly above the current assistant content” semantics in every case

So the desired placement is **close to achievable**, but exact behavior still needs testing and possibly design adjustment.

#### 6.7 Agent loop ordering notes

From source inspection:

- turn lifecycle emits `turn_start`
- queued steering/follow-up messages are handled by the agent loop
- first-turn / subsequent-turn behavior is slightly nuanced in the loop implementation

Practical implication:

- message insertion timing must be treated carefully
- if the overview marker is sent at the wrong moment, it may land in a transcript position that is technically valid but not exactly where the user expects visually

## 7. Current implementation direction (in-progress, not finalized)

The work has already begun in code, but is **not complete**.

### Intended architecture

Keep the current overview aggregation logic, but swap the rendering layer:

1. Track tool state in memory
2. Send a custom message once per active overview block
3. Render that message with `registerMessageRenderer(...)`
4. Let the renderer display the current in-memory overview state
5. Filter the overview custom messages out of LLM context

### Reason for this architecture

This is more extensible than `setWorkingMessage(...)` and better suited for future features like:

- collapse / expand
- richer grouping
- failure emphasis
- persistent final snapshots
- history display per turn
- future clickable/interactive transcript UI work if pi later supports more capabilities

## 8. What has already been changed in code during the in-progress implementation

### 8.1 `action-overview-widget/types.ts`

New types were introduced to support transcript rendering:

- `ActionOverviewRenderState`
- `ActionOverviewMessageDetails`

Current shape includes:

- render snapshot data
- version
- message id

Purpose:

- provide structured details for custom message rendering
- support a message-anchor + in-memory-state model

### 8.2 `action-overview-widget/index.ts`

Partial implementation has been started with the following ideas:

- add a dedicated custom message type for overview rendering
- register a custom message renderer
- create a TUI component to render the overview block
- maintain a map of message state / component instances
- send a custom overview message when tools start appearing
- update the in-memory component during tool lifecycle events
- filter out overview custom messages from context

### 8.3 Important caution about the current code

The current `index.ts` is **not yet considered stable**.

Reasons:

1. It has not been fully runtime-tested in pi interactive mode.
2. Transcript ordering behavior is still uncertain.
3. The renderer/state wiring was implemented as an exploratory first pass and may require cleanup/refactor.
4. The current file should be treated as **work in progress**, not as a finished feature.

## 9. Known problems and unresolved questions

This section is the most important for future agents.

### Problem 1: No supported “update this existing custom message” API

Current limitation:

- custom messages are easy to emit
- but not easy to update in-place through a first-class API

Current workaround idea:

- emit a single marker message
- keep the live state in memory
- renderer reads latest state and component is invalidated/refreshed

Open question:

- how robust is this approach across transcript rerenders, reloads, session resumes, and message expansion/rebuilds?

### Problem 2: Exact transcript placement is not yet guaranteed

Goal:

- overview should appear in assistant output area, effectively as a panel above assistant content

Current uncertainty:

- `deliverAs: "steer"` may place the message in the flow, but exact visible position relative to the next assistant message must be verified in live UI

This is the main placement risk.

### Problem 3: Persistence vs. live state is unresolved

Because live updates currently depend on in-memory state, there is a design question:

- should the overview only be live during the current run?
- should the final snapshot persist in transcript history?
- should historical messages reconstruct from `details.render` snapshots alone?

Possible strategies:

1. **Live-only marker + in-memory state**
   - best live update behavior
   - weak persistence/reload behavior
2. **Snapshot in `details` only**
   - persistent and reconstructable
   - harder to keep truly live without re-emitting messages
3. **Hybrid approach**
   - live in memory during the turn
   - finalize into a stable snapshot at turn end / agent end

The hybrid approach currently looks the most promising.

### Problem 4: Custom messages must be excluded from LLM context

This is mandatory, not optional.

Any future implementation must preserve a `context` filter so the overview UI messages do not pollute the model context.

### Problem 5: Session reload/resume behavior for transcript components is unresolved

Open questions:

- what should happen after `/reload`?
- should old overview transcript entries render from snapshots?
- should live components be rebuilt from stored `details` only?
- is in-memory-only rendering acceptable for first implementation?

This was not finished yet.

### Problem 6: Current README no longer matches the target feature direction

README still says the extension is an above-editor widget.

Once the output-area approach is finalized, README must be updated to explain:

- transcript/custom message behavior
- any persistence behavior
- any limitations of placement/history
- whether the block is live-only or persisted

## 10. Functional goals for the final feature

The desired end state is roughly:

1. When the assistant starts using tools, an overview block appears in the **assistant output area**.
2. It shows tool calls in assistant/source order.
3. Running items update while tools are executing.
4. Result summaries appear when tools complete.
5. Failures are visible distinctly.
6. The overview should be designed so future richer UI is possible.
7. The overview UI should **not** pollute the LLM context.

### Nice-to-have / likely follow-up goals

- final snapshot remains visible in transcript history
- live block transitions cleanly into final snapshot
- support better per-turn separation/history
- cleaner differentiation between current turn and previous turn summaries
- improved placement guarantees relative to assistant content

## 11. Recommended next steps for the next agent

A future agent taking over should probably proceed in this order:

### Step 1 — Re-read current code and decide whether to keep or refactor the partial prototype

Files to inspect first:

- `action-overview-widget/index.ts`
- `action-overview-widget/types.ts`
- `action-overview-widget/format.ts`

Question to answer:

- keep the current prototype and refine it?
- or revert to baseline and re-implement more cleanly?

Because the current implementation is partial, a measured refactor may be better than piling more code on top blindly.

### Step 2 — Validate transcript insertion timing in a real pi session

This is essential.

Test whether the overview custom message:

- appears before the assistant output you want it associated with
- appears once per turn or once per run as intended
- behaves correctly when multiple tool calls happen
- behaves correctly with steering/follow-up turns

### Step 3 — Decide persistence model explicitly

Make a concrete choice:

- live-only
- snapshot-only
- hybrid

Recommended current direction:

- **hybrid**: live component during the active turn, final snapshot persisted in message details after completion

### Step 4 — Clean up renderer/state separation

Suggested refactor boundary:

- state collection / aggregation
- transcript message lifecycle
- renderer component
- persistence snapshot model

This should stay decoupled so placement and rendering can evolve independently.

### Step 5 — Update README after behavior is real and verified

Do not finalize README wording before the transcript behavior is actually verified in pi.

## 12. Suggested implementation shape for continuation

A practical continuation plan:

### Option A — Keep current prototype and finish it

- preserve current aggregation logic
- keep custom message renderer path
- verify `deliverAs` timing experimentally
- finalize snapshot behavior at `turn_end` / `agent_end`
- update docs

### Option B — Reset to baseline and rebuild more cleanly

- reset `index.ts` / `types.ts` to baseline
- re-implement transcript block with a cleaner abstraction
- only reintroduce parts that are validated

If another agent is taking over fresh, **Option B is acceptable** if they believe the current prototype is too speculative.

## 13. Testing checklist for whoever continues

At minimum, test all of the following in actual pi interactive mode:

1. first tool call in a normal user prompt
2. multiple tool calls in one turn
3. running updates from `tool_execution_update`
4. successful tool completion
5. failed tool completion
6. no-tool turns
7. `/reload`
8. `/new`
9. `/resume`
10. `/fork`
11. queued steer/follow-up behavior while a run is active
12. whether custom overview messages are absent from LLM-visible context

## 14. Notes about current code safety

The current in-progress implementation should be treated as exploratory.

Before committing it, the next agent should verify at least:

- it loads in pi without runtime errors
- renderer registration works
- no duplicate overview messages are created unintentionally
- context filtering works as intended
- live refresh works without leaking stale components

## 15. Important non-goals / things not to assume

Future agents should **not** assume any of the following are already solved:

- exact message ordering in transcript
- persistence after reload
- final transcript history semantics
- stable in-place custom message updating API
- that the partial current implementation is correct

## 16. Minimal status summary for a quick handoff

If another agent only reads one section, this is the short version:

- Goal: move action overview from editor widget to assistant output area using a custom transcript/message block.
- User chose the custom message approach and prefers extensibility.
- Baseline commit: `607334d`.
- Branch: `feat/output-area-overview`.
- Investigated pi APIs and source; `registerMessageRenderer(...)` + `sendMessage(...)` is the right direction.
- Critical caveat: custom messages can enter LLM context unless filtered.
- Critical caveat: updating an already-sent custom message is not directly supported.
- Critical caveat: exact placement/order relative to assistant output is still not fully verified.
- Partial prototype code exists in `action-overview-widget/index.ts` and `types.ts`, but it is not finished or validated.
- README is currently outdated for the target feature direction.

## 17. Recommended handoff action before resuming implementation

When work resumes on another device, the next agent should first:

1. read this handoff file completely
2. inspect current diffs in `action-overview-widget/index.ts` and `types.ts`
3. decide whether to continue from the prototype or rework from baseline
4. validate transcript placement behavior in a real pi session before making the feature “official”

---

If this file is being used as the restart point, start from Section 9 and Section 11 first.
