# NEXT STEPS — action-overview output-area migration

Quick restart notes for the next agent.

## Read first

1. `action-overview-widget/HANDOFF-output-area-overview.md`
2. `action-overview-widget/index.ts`
3. `action-overview-widget/types.ts`
4. `action-overview-widget/README.md`

## Goal

Move `action-overview-widget` from an editor-above widget to an **assistant output / transcript custom block**.

Preferred direction:

- use `pi.registerMessageRenderer(...)`
- use `pi.sendMessage(...)`
- do **not** keep the final design based on `ctx.ui.setWidget(...)`

## Current branch / baseline

- Branch: `feat/output-area-overview`
- Baseline commit: `607334d`

## Current status

There is a **partial prototype** in:

- `action-overview-widget/index.ts`
- `action-overview-widget/types.ts`

It is **not fully validated**.

## Most important findings

1. `setWidget()` cannot place content in transcript/output area.
2. Custom message renderer is the correct direction.
3. Custom overview messages must be filtered from LLM context.
4. Updating an already-sent custom message is not directly supported.
5. Exact transcript placement/order is still the main unresolved issue.

## Immediate tasks

### 1) Decide whether to keep or rework the current prototype

Inspect current diffs and choose one:

- refine current prototype, or
- revert partial changes and rebuild more cleanly from baseline

### 2) Validate transcript placement in real pi UI

Test whether the overview message actually appears where desired relative to assistant output.

This is the top priority unresolved behavior.

### 3) Finalize the state model

Choose one explicit behavior model:

- live-only
- snapshot-only
- hybrid

Current recommended direction: **hybrid**.

### 4) Preserve context filtering

Any final solution must keep overview custom messages out of model-visible context.

### 5) Update docs after behavior is verified

Once transcript behavior is confirmed, update `README.md` to reflect the real behavior and limitations.

## Minimum test checklist

- one tool call
- multiple tool calls
- tool execution updates
- successful tool completion
- failed tool completion
- no-tool turn
- `/reload`
- `/new`
- `/resume`
- `/fork`
- steer/follow-up behavior during active run
- confirm overview messages are filtered from LLM context

## Files touched in current worktree

- modified: `action-overview-widget/README.md`
- modified: `action-overview-widget/index.ts`
- modified: `action-overview-widget/types.ts`
- new: `action-overview-widget/HANDOFF-output-area-overview.md`
- untracked unrelated file also present: `.gitignore`

## If you only remember one thing

The biggest open problem is **not rendering**, but **stable placement/order of the custom overview block relative to assistant output**.
