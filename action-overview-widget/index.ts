import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";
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
import type { ToolOverviewItem, TurnOverviewState } from "./types.ts";

const WIDGET_KEY = "assistant-action-overview";
const MAX_TURN_HISTORY = 32;

function clearWidget(ctx: ExtensionContext) {
	if (!ctx?.hasUI) return;
	ctx.ui.setWidget(WIDGET_KEY, undefined);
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

function renderState(
	currentOverview: TurnOverviewState | undefined,
	turnHistory: TurnOverviewState[],
	ctx: ExtensionContext,
): void {
	if (!ctx.hasUI) return;
	if (turnHistory.length === 0 && (!currentOverview || currentOverview.tools.length === 0)) {
		ctx.ui.setWidget(WIDGET_KEY, undefined);
		return;
	}
	ctx.ui.setWidget(WIDGET_KEY, renderWidgetLines(turnHistory, currentOverview, ctx));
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

	function hasRunningTools(): boolean {
		return !!currentOverview?.tools.some((tool) => tool.status === "running");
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
		if (!hasRunningTools()) {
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
			renderState(currentOverview, turnHistory, lastRenderContext);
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

	function resetState(ctx: ExtensionContext, clearUi = true): void {
		lastRenderContext = ctx;
		currentOverview = undefined;
		turnHistory = [];
		currentTurnIndex = 0;
		stopRenderTimer();
		if (clearUi) {
			clearWidget(ctx);
		}
	}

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
		renderState(currentOverview, turnHistory, ctx);
		syncRenderTimer();
	});

	pi.on("turn_start", async (event, ctx) => {
		lastRenderContext = ctx;
		currentTurnIndex = event.turnIndex;
		currentOverview = ensureTurn(undefined, event.turnIndex, event.timestamp);
		currentOverview.completed = false;
		currentOverview.tools = [];
		renderState(currentOverview, turnHistory, ctx);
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
		renderState(currentOverview, turnHistory, ctx);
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
		renderState(currentOverview, turnHistory, ctx);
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
		renderState(currentOverview, turnHistory, ctx);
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
		renderState(currentOverview, turnHistory, ctx);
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
		renderState(currentOverview, turnHistory, ctx);
		syncRenderTimer();
	});

	pi.on("message_end", async (event, ctx) => {
		lastRenderContext = ctx;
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
		renderState(currentOverview, turnHistory, ctx);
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
		renderState(currentOverview, turnHistory, ctx);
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
		renderState(currentOverview, turnHistory, ctx);
		syncRenderTimer();
	});

	pi.on("agent_end", async (_event, ctx) => {
		lastRenderContext = ctx;
		renderState(currentOverview, turnHistory, ctx);
		syncRenderTimer();
	});
}
