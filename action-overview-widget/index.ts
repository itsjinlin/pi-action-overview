import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";
import { Box, Container, Spacer, Text } from "@mariozechner/pi-tui";
import {
	extractAssistantToolCalls,
	renderWidgetLines,
	summarizeAssistantToolCallBlock,
	summarizeToolCall,
	summarizeToolExecutionStart,
	summarizeToolResultWithMeta,
	summarizeToolResultMessage,
	summarizeToolUpdate,
} from "./format.ts";
import type {
	ActionOverviewMessageDetails,
	ActionOverviewRenderState,
	ToolOverviewItem,
	TurnOverviewState,
} from "./types.ts";

const OVERVIEW_MESSAGE_TYPE = "action-overview-widget";
const MAX_TURN_HISTORY = 32;

class ActionOverviewMessageComponent extends Container {
	private box: Box;
	private text: Text;

	constructor(lines: string[]) {
		super();
		this.box = new Box(1, 1, (text) => text);
		this.text = new Text(lines.join("\n"), 0, 0);
		this.box.addChild(this.text);
		this.addChild(new Spacer(1));
		this.addChild(this.box);
	}

	setLines(lines: string[]): void {
		this.text.setText(lines.join("\n"));
	}

	invalidate(): void {
		super.invalidate();
		this.box.invalidate();
		this.text.invalidate();
	}
}

function ensureTurn(state: TurnOverviewState | undefined, turnIndex: number, timestamp: number): TurnOverviewState {
	if (state && state.turnIndex === turnIndex) {
		return state;
	}
	return {
		turnIndex,
		startedAt: timestamp,
		completed: false,
		tools: [],
	};
}

function cloneState(state: TurnOverviewState): TurnOverviewState {
	return {
		turnIndex: state.turnIndex,
		startedAt: state.startedAt,
		completed: state.completed,
		tools: state.tools.map((tool) => ({ ...tool })),
	};
}

function cloneRenderState(
	currentOverview: TurnOverviewState | undefined,
	turnHistory: TurnOverviewState[],
): ActionOverviewRenderState {
	return {
		history: turnHistory.map(cloneState),
		currentTurn: currentOverview ? cloneState(currentOverview) : undefined,
	};
}

function upsertTool(state: TurnOverviewState, tool: ToolOverviewItem): ToolOverviewItem {
	const existing = state.tools.find((item) => item.id === tool.id);
	if (existing) {
		Object.assign(existing, tool);
		return existing;
	}
	state.tools.push(tool);
	return tool;
}

export default function actionOverviewWidget(pi: ExtensionAPI) {
	let currentOverview: TurnOverviewState | undefined;
	let turnHistory: TurnOverviewState[] = [];
	let currentTurnIndex = 0;
	let lastRenderContext: ExtensionContext | undefined;
	let renderTimer: ReturnType<typeof setInterval> | undefined;
	let activeOverviewMessageId: string | undefined;
	let overviewMessageQueued = false;
	let messageSequence = 0;
	const messageState = new Map<string, ActionOverviewMessageDetails>();
	const messageComponents = new Map<string, ActionOverviewMessageComponent>();

	function hasRunningTools(): boolean {
		return !!currentOverview?.tools.some((tool) => tool.status === "running");
	}

	function nextMessageId(): string {
		messageSequence += 1;
		return `action-overview-${messageSequence}`;
	}

	function createMessageDetails(
		messageId: string,
		current: TurnOverviewState | undefined,
		history: TurnOverviewState[],
	): ActionOverviewMessageDetails {
		return {
			messageId,
			version: Date.now(),
			render: cloneRenderState(current, history),
		};
	}

	function renderOverviewLines(render: ActionOverviewRenderState, ctx: ExtensionContext): string[] {
		return renderWidgetLines(render.history, render.currentTurn, ctx);
	}

	function updateTranscriptOverview(ctx: ExtensionContext): void {
		if (!ctx.hasUI || !activeOverviewMessageId) return;
		const details = createMessageDetails(activeOverviewMessageId, currentOverview, turnHistory);
		messageState.set(activeOverviewMessageId, details);
		const component = messageComponents.get(activeOverviewMessageId);
		if (!component) return;
		component.setLines(renderOverviewLines(details.render, ctx));
	}

	function renderState(ctx: ExtensionContext): void {
		lastRenderContext = ctx;
		updateTranscriptOverview(ctx);
	}

	function stopRenderTimer(): void {
		if (!renderTimer) return;
		clearInterval(renderTimer);
		renderTimer = undefined;
	}

	function syncRenderTimer(): void {
		if (!lastRenderContext?.hasUI) {
			stopRenderTimer();
			return;
		}
		if (!hasRunningTools() || !activeOverviewMessageId) {
			stopRenderTimer();
			return;
		}
		if (renderTimer) {
			return;
		}
		renderTimer = setInterval(() => {
			if (!lastRenderContext?.hasUI) {
				stopRenderTimer();
				return;
			}
			renderState(lastRenderContext);
		}, 1000);
	}

	function pushCompletedTurn(state: TurnOverviewState): void {
		if (state.tools.length === 0) {
			return;
		}
		turnHistory.push(cloneState(state));
		if (turnHistory.length > MAX_TURN_HISTORY) {
			turnHistory = turnHistory.slice(turnHistory.length - MAX_TURN_HISTORY);
		}
	}

	function resetState(ctx: ExtensionContext): void {
		lastRenderContext = ctx;
		currentOverview = undefined;
		turnHistory = [];
		currentTurnIndex = 0;
		activeOverviewMessageId = undefined;
		overviewMessageQueued = false;
		messageSequence = 0;
		messageState.clear();
		messageComponents.clear();
		stopRenderTimer();
	}

	function ensureOverviewMessage(ctx: ExtensionContext): void {
		if (!ctx.hasUI || overviewMessageQueued || activeOverviewMessageId) {
			return;
		}
		const hasAnyTools = (currentOverview?.tools.length ?? 0) > 0 || turnHistory.length > 0;
		if (!hasAnyTools) {
			return;
		}
		const messageId = nextMessageId();
		activeOverviewMessageId = messageId;
		overviewMessageQueued = true;
		const details = createMessageDetails(messageId, currentOverview, turnHistory);
		messageState.set(messageId, details);
		pi.sendMessage<ActionOverviewMessageDetails>(
			{
				customType: OVERVIEW_MESSAGE_TYPE,
				content: "",
				display: true,
				details,
			},
			{ deliverAs: "steer" },
		);
	}

	pi.registerMessageRenderer<ActionOverviewMessageDetails>(OVERVIEW_MESSAGE_TYPE, (message, _options, theme) => {
		const details = message.details;
		if (!details) {
			return new Text(theme.fg("muted", "Assistant Actions unavailable"), 0, 0);
		}
		const cached = messageState.get(details.messageId) ?? details;
		const component = messageComponents.get(cached.messageId);
		const lines = renderWidgetLines(cached.render.history, cached.render.currentTurn, {
			hasUI: true,
			ui: { theme },
		} as ExtensionContext);
		if (component) {
			component.setLines(lines);
			return component;
		}
		const nextComponent = new ActionOverviewMessageComponent(lines);
		messageComponents.set(cached.messageId, nextComponent);
		return nextComponent;
	});

	pi.on("context", async (event) => {
		return {
			messages: event.messages.filter(
				(message) => message.role !== "custom" || message.customType !== OVERVIEW_MESSAGE_TYPE,
			),
		};
	});

	pi.on("session_start", async (_event, ctx) => {
		resetState(ctx);
	});

	pi.on("session_shutdown", async (_event, ctx) => {
		resetState(ctx);
	});

	pi.on("message_start", async (event, ctx) => {
		lastRenderContext = ctx;
		if (event.message.role !== "user") {
			return;
		}
		currentOverview = undefined;
		turnHistory = [];
		currentTurnIndex = 0;
		activeOverviewMessageId = undefined;
		overviewMessageQueued = false;
		stopRenderTimer();
	});

	pi.on("message_end", async (event, ctx) => {
		lastRenderContext = ctx;
		if (event.message.role === "custom" && event.message.customType === OVERVIEW_MESSAGE_TYPE) {
			overviewMessageQueued = false;
			renderState(ctx);
			syncRenderTimer();
			return;
		}
		if (!currentOverview) return;
		if (event.message.role !== "toolResult") return;
		const toolCallId = event.message.toolCallId;
		if (!toolCallId) return;
		const existing = currentOverview.tools.find((item) => item.id === toolCallId);
		if (!existing) return;
		const update = summarizeToolResultMessage(event, existing.name);
		if (!update) return;
		delete existing.liveSummary;
		existing.status = update.status;
		if (update.summary) {
			existing.resultSummary = update.summary;
		}
		existing.summaryMeta = update.meta;
		renderState(ctx);
		syncRenderTimer();
	});

	pi.on("turn_start", async (event, ctx) => {
		lastRenderContext = ctx;
		currentTurnIndex = event.turnIndex;
		currentOverview = ensureTurn(undefined, event.turnIndex, event.timestamp);
		currentOverview.completed = false;
		currentOverview.tools = [];
		renderState(ctx);
		syncRenderTimer();
	});

	pi.on("tool_call", async (event, ctx) => {
		lastRenderContext = ctx;
		if (!currentOverview) {
			currentOverview = {
				turnIndex: currentTurnIndex || 1,
				startedAt: Date.now(),
				completed: false,
				tools: [],
			};
		}

		upsertTool(currentOverview, {
			id: event.toolCallId,
			name: event.toolName,
			callSummary: summarizeToolCall(event),
			status: "running",
			startedAt: Date.now(),
			liveSummary: undefined,
		});
		ensureOverviewMessage(ctx);
		renderState(ctx);
		syncRenderTimer();
	});

	pi.on("tool_execution_update", async (event, ctx) => {
		lastRenderContext = ctx;
		if (!currentOverview) return;
		const existing =
			currentOverview.tools.find((item) => item.id === event.toolCallId) ??
			upsertTool(currentOverview, {
				id: event.toolCallId,
				name: event.toolName,
				callSummary: summarizeToolExecutionStart({
					type: "tool_execution_start",
					toolCallId: event.toolCallId,
					toolName: event.toolName,
					args: event.args,
				}),
				status: "running",
				startedAt: Date.now(),
			});
		existing.liveSummary = summarizeToolUpdate(event);
		ensureOverviewMessage(ctx);
		renderState(ctx);
		syncRenderTimer();
	});

	pi.on("tool_execution_start", async (event, ctx) => {
		lastRenderContext = ctx;
		if (!currentOverview) {
			currentOverview = {
				turnIndex: currentTurnIndex || 1,
				startedAt: Date.now(),
				completed: false,
				tools: [],
			};
		}
		upsertTool(currentOverview, {
			id: event.toolCallId,
			name: event.toolName,
			callSummary: summarizeToolExecutionStart(event),
			status: "running",
			startedAt: Date.now(),
			liveSummary: undefined,
		});
		ensureOverviewMessage(ctx);
		renderState(ctx);
		syncRenderTimer();
	});

	pi.on("tool_result", async (event, ctx) => {
		lastRenderContext = ctx;
		if (!currentOverview) return;
		const existing = currentOverview.tools.find((item) => item.id === event.toolCallId);
		if (!existing) return;
		delete existing.liveSummary;
		const result = summarizeToolResultWithMeta(event);
		existing.resultSummary = result.summary;
		existing.summaryMeta = result.meta;
		existing.status = event.isError ? "failed" : "done";
		renderState(ctx);
		syncRenderTimer();
	});

	pi.on("message_update", async (event, ctx) => {
		lastRenderContext = ctx;
		if (!currentOverview) return;
		const blocks = extractAssistantToolCalls(event);
		if (blocks.length === 0) return;
		for (const block of blocks) {
			upsertTool(currentOverview, {
				id: block.id,
				name: block.name,
				callSummary: summarizeAssistantToolCallBlock(block),
				status: "running",
				startedAt: Date.now(),
			});
		}
		ensureOverviewMessage(ctx);
		renderState(ctx);
		syncRenderTimer();
	});

	pi.on("tool_execution_end", async (event, ctx) => {
		lastRenderContext = ctx;
		if (!currentOverview) return;
		const existing = currentOverview.tools.find((item) => item.id === event.toolCallId);
		if (!existing) return;
		if (existing.status === "running" && !existing.resultSummary) {
			delete existing.liveSummary;
		}
		existing.status = event.isError ? "failed" : "done";
		renderState(ctx);
		syncRenderTimer();
	});

	pi.on("turn_end", async (event, ctx) => {
		lastRenderContext = ctx;
		if (!currentOverview) {
			currentOverview = {
				turnIndex: event.turnIndex,
				startedAt: Date.now(),
				completed: false,
				tools: [],
			};
		}
		currentOverview.completed = true;
		pushCompletedTurn(currentOverview);
		currentOverview = undefined;
		renderState(ctx);
		syncRenderTimer();
	});

	pi.on("agent_end", async (_event, ctx) => {
		lastRenderContext = ctx;
		renderState(ctx);
		syncRenderTimer();
	});
}
