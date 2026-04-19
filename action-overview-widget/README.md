# Action Overview Widget

Standalone pi extension that adds an above-editor widget showing a compact overview of tool actions in the current assistant turn.

## Behavior

- Resets when a new user prompt starts
- Appends tool actions in assistant source order
- Updates running rows during `tool_execution_update`
- Updates each tool row when results arrive
- Keeps recent turn overviews visible after `turn_end`
- Cleans up widget/timers on `session_shutdown` for `/reload`, `/new`, `/resume`, `/fork`, and exit

## Quick try

Use `-e` / `--extension` for a one-off run:

```bash
pi -e ./action-overview-widget/index.ts
```

Recommended with the compact renderer:

```bash
pi -e ./action-overview-widget/index.ts -e ./compact-tool-renderer/index.ts
```

## Recommended install

For day-to-day use, install the extension in one of pi's auto-discovered extension locations instead of passing `-e` every time.

### Project-local install

Use this when the widget should only apply to the current project:

```bash
mkdir -p .pi/extensions
cp -R ./action-overview-widget .pi/extensions/action-overview-widget
pi
```

Pi will load:

```text
.pi/extensions/action-overview-widget/index.ts
```

After editing the extension, run `/reload` inside pi.

### Global install

Use this when the widget should be available in every project:

```bash
mkdir -p ~/.pi/agent/extensions
cp -R ./action-overview-widget ~/.pi/agent/extensions/action-overview-widget
pi
```

Pi will load:

```text
~/.pi/agent/extensions/action-overview-widget/index.ts
```

After editing the extension, run `/reload` inside pi.

## Package/settings install

You can also reference the extension directory from pi settings:

```json
{
  "extensions": ["/absolute/path/to/action-overview-widget"]
}
```

Or install a local package/path:

```bash
pi install ./action-overview-widget
```

For project settings instead of global settings, use:

```bash
pi install -l ./action-overview-widget
```

## Current status

> **Handoff note (2026-04-19):** work is in progress to move this overview from an above-editor widget into the assistant output/transcript area via a custom message renderer. The current implementation is **not finalized yet**. See:
>
> - `action-overview-widget/HANDOFF-output-area-overview.md`
>
> for the latest technical investigation, known issues, partial code status, and recommended continuation plan.

## Compatibility

This extension targets recent pi versions using the current session lifecycle:

- `session_start` for startup, reload, new, resume, and fork
- `session_shutdown` for cleanup before reload/session replacement/exit

It does not rely on the removed `session_switch` event.
