import { basename, dirname } from "node:path";
import type {
	BashToolResultEvent,
	ExtensionContext,
	FindToolResultEvent,
	GrepToolResultEvent,
	LsToolResultEvent,
	MessageEndEvent,
	MessageUpdateEvent,
	ReadToolResultEvent,
	Theme,
	ToolCallEvent,
	ToolExecutionStartEvent,
	ToolExecutionUpdateEvent,
	ToolResultEvent,
	WriteToolResultEvent,
} from "@mariozechner/pi-coding-agent";
import type { ToolOverviewItem, ToolSummaryMeta, TurnOverviewState } from "./types.ts";

interface DisplayRun {
	group: string;
	toolName: string;
	tools: ToolOverviewItem[];
	turnIndexes: number[];
}

function shorten(value: string, max = 48): string {
	const normalized = value.replace(/\s+/g, " ").trim();
	if (normalized.length <= max) return normalized;
	return `${normalized.slice(0, max - 3)}...`;
}

function shortenPath(path: string): string {
	return path.replace(`${process.env.HOME ?? ""}/`, "~/");
}

function countLines(text: string): number {
	if (!text) return 0;
	return text.split("\n").length;
}

function firstNonEmptyLine(text: string): string {
	return (
		text
			.split("\n")
			.map((line) => line.trim())
			.find((line) => line.length > 0) ?? ""
	);
}

function collectText(event: ToolResultEvent): string {
	return event.content
		.filter((item) => item.type === "text")
		.map((item) => item.text)
		.join("\n");
}

function collectPartialText(event: ToolExecutionUpdateEvent): string {
	const partial = event.partialResult;
	if (!partial || typeof partial !== "object" || !("content" in partial)) {
		return "";
	}
	const content = (partial as { content?: Array<{ type: string; text?: string }> }).content;
	if (!Array.isArray(content)) {
		return "";
	}
	return content
		.filter((item) => item.type === "text")
		.map((item) => item.text ?? "")
		.join("\n");
}

function splitTrailingNotices(text: string): { main: string; notices: string[] } {
	const blocks = text.split(/\n{2,}/);
	const notices: string[] = [];

	while (blocks.length > 0) {
		const tail = blocks[blocks.length - 1]?.trim() ?? "";
		if (!tail) {
			blocks.pop();
			continue;
		}

		const isBracketNotice = tail.startsWith("[") && tail.endsWith("]");
		const isCommandNotice =
			tail.startsWith("Command exited with code") ||
			tail.startsWith("Command timed out after") ||
			tail === "Command aborted";
		if (!isBracketNotice && !isCommandNotice) break;
		notices.unshift(tail);
		blocks.pop();
	}

	return { main: blocks.join("\n\n").trim(), notices };
}

function noticeSummary(notice: string): string {
	if (notice.startsWith("[") && notice.endsWith("]")) {
		return notice.slice(1, -1);
	}
	return notice;
}

function countDirectories(text: string): number {
	return text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.endsWith("/")).length;
}

function countGrepMatches(text: string): number {
	return text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => {
			if (!line) return false;
			const firstColon = line.indexOf(":");
			const secondColon = firstColon >= 0 ? line.indexOf(":", firstColon + 1) : -1;
			return firstColon > 0 && secondColon > firstColon;
		}).length;
}

function countGrepFiles(text: string): number {
	const files = new Set<string>();
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const firstColon = trimmed.indexOf(":");
		if (firstColon <= 0) continue;
		files.add(trimmed.slice(0, firstColon));
	}
	return files.size;
}

function diffStats(diff: string): { additions: number; removals: number } {
	let additions = 0;
	let removals = 0;
	for (const line of diff.split("\n")) {
		if (line.startsWith("+") && !line.startsWith("+++")) additions++;
		if (line.startsWith("-") && !line.startsWith("---")) removals++;
	}
	return { additions, removals };
}

export function summarizeToolCall(event: ToolCallEvent): string {
	switch (event.toolName) {
		case "bash":
			return shorten(event.input.command);
		case "read": {
			const range =
				event.input.offset !== undefined || event.input.limit !== undefined
					? `:${event.input.offset ?? 1}${event.input.limit ? `-${(event.input.offset ?? 1) + event.input.limit - 1}` : "+"}`
					: "";
			return `${shortenPath(event.input.path)}${range}`;
		}
		case "write":
		case "edit":
			return shortenPath(event.input.path);
		case "find":
			return `${event.input.pattern} in ${shortenPath(event.input.path ?? ".")}`;
		case "grep": {
			const pattern = event.input.literal ? event.input.pattern : `/${event.input.pattern}/`;
			return `${pattern} in ${shortenPath(event.input.path ?? ".")}`;
		}
		case "ls":
			return shortenPath(event.input.path ?? ".");
		default:
			return event.toolName;
	}
}

export function summarizeToolExecutionStart(event: ToolExecutionStartEvent): string {
	const input = event.args as Record<string, unknown> | undefined;
	switch (event.toolName) {
		case "bash":
			return shorten(typeof input?.command === "string" ? input.command : "command");
		case "read": {
			const path = typeof input?.path === "string" ? shortenPath(input.path) : "file";
			const offset = typeof input?.offset === "number" ? input.offset : 1;
			const limit = typeof input?.limit === "number" ? input.limit : undefined;
			const range = input?.offset !== undefined || input?.limit !== undefined ? `:${offset}${limit ? `-${offset + limit - 1}` : "+"}` : "";
			return `${path}${range}`;
		}
		case "write":
		case "edit":
			return typeof input?.path === "string" ? shortenPath(input.path) : "file";
		case "find":
			return `${String(input?.pattern ?? "*")} in ${shortenPath(typeof input?.path === "string" ? input.path : ".")}`;
		case "grep": {
			const pattern = String(input?.pattern ?? "");
			const literal = Boolean(input?.literal);
			return `${literal ? pattern : `/${pattern}/`} in ${shortenPath(typeof input?.path === "string" ? input.path : ".")}`;
		}
		case "ls":
			return shortenPath(typeof input?.path === "string" ? input.path : ".");
		default:
			return event.toolName;
	}
}

export function summarizeAssistantToolCallBlock(block: { id: string; name: string; arguments: Record<string, unknown> }): string {
	return summarizeToolExecutionStart({
		type: "tool_execution_start",
		toolCallId: block.id,
		toolName: block.name,
		args: block.arguments,
	});
}

function summarizeReadResult(event: ReadToolResultEvent): string {
	const imageCount = event.content.filter((item) => item.type === "image").length;
	if (imageCount > 0) {
		return imageCount === 1 ? "loaded 1 image" : `loaded ${imageCount} images`;
	}
	const text = collectText(event);
	const { main, notices } = splitTrailingNotices(text);
	const parts = [`${countLines(main || text)} lines`];
	if (event.details?.truncation?.truncated) parts.push("truncated");
	const firstNotice = notices[0] ? noticeSummary(notices[0]) : "";
	if (firstNotice) parts.push(firstNotice);
	return parts.join(" · ");
}

function summarizeWriteResult(event: WriteToolResultEvent): string {
	const path = typeof event.input.path === "string" ? shortenPath(event.input.path) : "file";
	const content = typeof event.input.content === "string" ? event.input.content : "";
	return `${path} · ${countLines(content)} lines`;
}

function summarizeBashResult(event: BashToolResultEvent): string {
	const text = collectText(event);
	const { main, notices } = splitTrailingNotices(text);
	const parts = [`${countLines(main || text)} lines`];
	if (event.details?.fullOutputPath) parts.push("full output saved");
	const firstNotice = notices[0] ? noticeSummary(notices[0]) : "";
	if (firstNotice) parts.push(firstNotice);
	return parts.join(" · ");
}

function summarizeLsResult(event: LsToolResultEvent): string {
	const result = summarizeLsResultData(collectText(event));
	return result.summary;
}

function summarizeLsResultData(text: string): { summary: string; meta?: ToolSummaryMeta } {
	if (text.trim() === "(empty directory)") return { summary: "empty directory", meta: { kind: "ls", entries: 0, dirs: 0 } };
	const { main, notices } = splitTrailingNotices(text);
	const body = main || text;
	const entries = countLines(body);
	const parts = [`${entries} entries`];
	const dirs = countDirectories(body);
	if (dirs > 0) parts.push(`${dirs} dirs`);
	const firstNotice = notices[0] ? noticeSummary(notices[0]) : "";
	if (firstNotice) parts.push(firstNotice);
	return { summary: parts.join(" · "), meta: { kind: "ls", entries, dirs } };
}

function summarizeFindResult(event: FindToolResultEvent): string {
	const result = summarizeFindResultData(collectText(event));
	return result.summary;
}

function summarizeFindResultData(text: string): { summary: string; meta?: ToolSummaryMeta } {
	if (text.trim() === "No files found matching pattern") return { summary: "no files", meta: { kind: "find", files: 0 } };
	const { main, notices } = splitTrailingNotices(text);
	const files = countLines(main || text);
	const parts = [`${files} files`];
	const firstNotice = notices[0] ? noticeSummary(notices[0]) : "";
	if (firstNotice) parts.push(firstNotice);
	return { summary: parts.join(" · "), meta: { kind: "find", files } };
}

function summarizeGrepResult(event: GrepToolResultEvent): string {
	const result = summarizeGrepResultData(collectText(event), event.details?.linesTruncated);
	return result.summary;
}

function summarizeGrepResultData(
	text: string,
	linesTruncated?: boolean,
): { summary: string; meta?: ToolSummaryMeta } {
	if (text.trim() === "No matches found") return { summary: "no matches", meta: { kind: "grep", matches: 0, files: 0 } };
	const { main, notices } = splitTrailingNotices(text);
	const body = main || text;
	const matches = countGrepMatches(body);
	const parts = [`${matches} matches`];
	const files = countGrepFiles(body);
	if (files > 0) parts.push(`${files} files`);
	if (linesTruncated) parts.push("long lines clipped");
	const firstNotice = notices[0] ? noticeSummary(notices[0]) : "";
	if (firstNotice) parts.push(firstNotice);
	return { summary: parts.join(" · "), meta: { kind: "grep", matches, files } };
}

export function summarizeToolResult(event: ToolResultEvent): string {
	if (event.isError) {
		return firstNonEmptyLine(collectText(event)) || "failed";
	}

	switch (event.toolName) {
		case "bash":
			return summarizeBashResult(event);
		case "read":
			return summarizeReadResult(event);
		case "write":
			return summarizeWriteResult(event);
		case "edit": {
			if (!event.details?.diff) return "applied";
			const stats = diffStats(event.details.diff);
			const parts = [`+${stats.additions}/-${stats.removals}`];
			if (event.details.firstChangedLine) {
				parts.push(`line ${event.details.firstChangedLine}`);
			}
			return parts.join(" · ");
		}
		case "ls":
			return summarizeLsResult(event);
		case "find":
			return summarizeFindResult(event);
		case "grep":
			return summarizeGrepResult(event);
		default:
			return event.isError ? "failed" : "done";
	}
}

export function summarizeToolResultWithMeta(event: ToolResultEvent): { summary: string; meta?: ToolSummaryMeta } {
	if (event.isError) {
		return { summary: firstNonEmptyLine(collectText(event)) || "failed" };
	}

	switch (event.toolName) {
		case "bash":
			return { summary: summarizeBashResult(event) };
		case "read":
			return { summary: summarizeReadResult(event) };
		case "write":
			return { summary: summarizeWriteResult(event) };
		case "edit": {
			if (!event.details?.diff) return { summary: "applied" };
			const stats = diffStats(event.details.diff);
			const parts = [`+${stats.additions}/-${stats.removals}`];
			if (event.details.firstChangedLine) {
				parts.push(`line ${event.details.firstChangedLine}`);
			}
			return { summary: parts.join(" · ") };
		}
		case "ls":
			return summarizeLsResultData(collectText(event));
		case "find":
			return summarizeFindResultData(collectText(event));
		case "grep":
			return summarizeGrepResultData(collectText(event), event.details?.linesTruncated);
		default:
			return { summary: "done" };
	}
}

export function summarizeToolUpdate(event: ToolExecutionUpdateEvent): string {
	const text = collectPartialText(event);
	const { main } = splitTrailingNotices(text);
	const body = main || text;

	switch (event.toolName) {
		case "bash":
			return body ? `${countLines(body)} lines streamed` : "running";
		case "read":
			return body ? `${countLines(body)} lines loaded` : "running";
		case "grep":
			return body ? `${countGrepMatches(body)} matches so far` : "running";
		case "find":
			return body ? `${countLines(body)} files so far` : "running";
		case "ls":
			return body ? `${countLines(body)} entries so far` : "running";
		default:
			return body ? shorten(firstNonEmptyLine(body), 42) : "running";
	}
}

export function extractAssistantToolCalls(
	event: MessageUpdateEvent,
): Array<{ id: string; name: string; arguments: Record<string, unknown> }> {
	if (event.message.role !== "assistant") {
		return [];
	}

	const blocks: Array<{ id: string; name: string; arguments: Record<string, unknown> }> = [];
	for (const content of event.message.content) {
		if (content.type !== "toolCall") continue;
		blocks.push({
			id: content.id,
			name: content.name,
			arguments: (content.arguments ?? {}) as Record<string, unknown>,
		});
	}
	return blocks;
}

export function summarizeToolResultMessage(
	event: MessageEndEvent,
	toolName?: string,
): { status: "done" | "failed"; summary?: string; meta?: ToolSummaryMeta; toolCallId?: string } | undefined {
	if (event.message.role !== "toolResult") {
		return undefined;
	}

	const message = event.message as {
		toolCallId?: string;
		content?: Array<{ type: string; text?: string }>;
		isError?: boolean;
		details?: Record<string, unknown>;
	};
	const text = (message.content ?? [])
		.filter((item) => item.type === "text")
		.map((item) => item.text ?? "")
		.join("\n");
	const lines = countLines(text);
	const firstLine = firstNonEmptyLine(text);
	const status = message.isError ? "failed" : "done";

	let summary: string | undefined;
	let meta: ToolSummaryMeta | undefined;
	if (status === "failed") {
		summary = firstLine || "failed";
	} else if (toolName === "edit" && typeof message.details?.diff === "string") {
		const stats = diffStats(message.details.diff);
		summary = `+${stats.additions}/-${stats.removals}`;
	} else if (toolName === "read") {
		summary = lines > 0 ? `${lines} lines` : undefined;
	} else if (toolName === "write") {
		summary = lines > 0 ? `${lines} lines` : "written";
	} else if (toolName === "bash") {
		summary = lines > 0 ? `${lines} lines` : "completed";
	} else if (toolName === "grep") {
		const result = summarizeGrepResultData(text);
		summary = result.summary;
		meta = result.meta;
	} else if (toolName === "find") {
		const result = summarizeFindResultData(text);
		summary = result.summary;
		meta = result.meta;
	} else if (toolName === "ls") {
		const result = summarizeLsResultData(text);
		summary = result.summary;
		meta = result.meta;
	} else {
		summary = firstLine || (lines > 0 ? `${lines} lines` : "completed");
	}

	return {
		status,
		summary,
		meta,
		toolCallId: message.toolCallId,
	};
}

function widgetTitle(theme: Theme): string {
	return theme.fg("accent", "Assistant Actions");
}

function toolGroup(name: string): string {
	switch (name) {
		case "bash":
			return "run";
		case "grep":
		case "find":
		case "ls":
			return "search";
		case "read":
			return "read";
		case "edit":
		case "write":
			return "edit";
		default:
			return "tool";
	}
}

function groupPrefix(label: string, show: boolean, theme: Theme): string {
	return show ? theme.fg("dim", `${label.padEnd(6)} `) : "       ";
}

function formatElapsed(elapsedMs: number): string {
	if (elapsedMs < 1000) {
		return "<1s";
	}
	return `${(elapsedMs / 1000).toFixed(1)}s`;
}

function defaultLiveSummary(toolName: string): string {
	switch (toolName) {
		case "bash":
			return "running";
		case "read":
			return "reading";
		case "write":
			return "writing";
		case "edit":
			return "editing";
		case "grep":
			return "searching";
		case "find":
			return "finding";
		case "ls":
			return "listing";
		default:
			return "running";
	}
}

function statusIcon(status: "running" | "done" | "failed", theme: Theme): string {
	switch (status) {
		case "running":
			return theme.fg("warning", "●");
		case "done":
			return theme.fg("success", "✓");
		case "failed":
			return theme.fg("error", "✕");
	}
}

function aggregateStatus(tools: ToolOverviewItem[]): "running" | "done" | "failed" {
	if (tools.some((tool) => tool.status === "failed")) {
		return "failed";
	}
	if (tools.some((tool) => tool.status === "running")) {
		return "running";
	}
	return "done";
}

function formatTurnLabel(turnIndexes: number[], theme: Theme): string {
	if (turnIndexes.length === 0) {
		return theme.fg("dim", "#?");
	}
	const unique = [...new Set(turnIndexes)];
	if (unique.length === 1) {
		return theme.fg("dim", `#${unique[0]}`);
	}
	return theme.fg("dim", `#${unique[0]}-#${unique[unique.length - 1]}`);
}

function summarizeCollapsedCalls(tools: ToolOverviewItem[]): string {
	const labels = tools
		.map((tool) => tool.callSummary.trim())
		.filter((label) => label.length > 0);
	const unique: string[] = [];
	for (const label of labels) {
		if (!unique.includes(label)) {
			unique.push(label);
		}
	}
	if (unique.length === 0) {
		return "";
	}
	const shown = unique.slice(0, 3).join(", ");
	if (unique.length <= 3) {
		return shown;
	}
	return `${shown} +${unique.length - 3} more`;
}

function uniqueValues(values: string[]): string[] {
	const result: string[] = [];
	for (const value of values) {
		if (value && !result.includes(value)) {
			result.push(value);
		}
	}
	return result;
}

function extractFilePath(tool: ToolOverviewItem): string | undefined {
	const summary = tool.callSummary.trim();
	if (!summary) {
		return undefined;
	}

	if (tool.name === "read") {
		const rangeMatch = summary.match(/^(.*?)(:\d+(?:[-+]\d+)?)$/);
		return rangeMatch?.[1] ?? summary;
	}

	if (tool.name === "write" || tool.name === "edit") {
		return summary;
	}

	return undefined;
}

function longestCommonDirectory(paths: string[]): string | undefined {
	if (paths.length === 0) {
		return undefined;
	}

	const directoryParts = paths.map((path) => dirname(path).split("/").filter(Boolean));
	const first = directoryParts[0] ?? [];
	const common: string[] = [];

	for (let index = 0; index < first.length; index++) {
		const segment = first[index];
		if (directoryParts.every((parts) => parts[index] === segment)) {
			common.push(segment);
			continue;
		}
		break;
	}

	if (common.length === 0) {
		return undefined;
	}

	const source = paths[0] ?? "";
	const prefix = source.startsWith("~/") ? "~/" : source.startsWith("/") ? "/" : "";
	return `${prefix}${common.join("/")}`;
}

function summarizeCollapsedFileCalls(tools: ToolOverviewItem[]): string | undefined {
	const paths = uniqueValues(
		tools
			.map((tool) => extractFilePath(tool))
			.filter((path): path is string => typeof path === "string" && path.length > 0),
	);

	if (paths.length === 0) {
		return undefined;
	}

	if (paths.length <= 2) {
		return paths.map((path) => basename(path)).join(", ");
	}

	const commonDirectory = longestCommonDirectory(paths);
	if (commonDirectory) {
		return `${commonDirectory} (${paths.length} files)`;
	}

	return `${paths.length} files`;
}

function extractBashLabel(summary: string): string {
	const normalized = summary.replace(/\s+/g, " ").trim();
	if (!normalized) {
		return "command";
	}

	const parts = normalized.split(" ");
	const cmd = parts[0] ?? "command";

	if (cmd === "find") {
		const nameIndex = parts.findIndex((part) => part === "-name" || part === "-iname");
		if (nameIndex >= 0 && parts[nameIndex + 1]) {
			return shorten(`find ${parts[nameIndex + 1]}`, 20);
		}
		return "find";
	}

	if (cmd === "grep" || cmd === "rg") {
		const pattern = parts.find((part, index) => index > 0 && !part.startsWith("-"));
		return pattern ? shorten(`${cmd} ${pattern}`, 20) : cmd;
	}

	if (cmd === "git" && parts[1]) {
		return shorten(`git ${parts[1]}`, 20);
	}

	if ((cmd === "npm" || cmd === "pnpm" || cmd === "yarn" || cmd === "bun" || cmd === "cargo") && parts[1]) {
		return shorten(`${cmd} ${parts[1]}`, 20);
	}

	if (cmd === "python" || cmd === "python3") {
		return cmd;
	}

	return shorten(cmd, 20);
}

function summarizeCollapsedBashCalls(tools: ToolOverviewItem[]): string {
	const counts = new Map<string, number>();
	for (const tool of tools) {
		const label = extractBashLabel(tool.callSummary);
		counts.set(label, (counts.get(label) ?? 0) + 1);
	}

	const parts = [...counts.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.map(([label, count]) => (count > 1 ? `${label} ×${count}` : label));

	if (parts.length === 0) {
		return `${tools.length} commands`;
	}

	const shown = parts.slice(0, 3).join(" · ");
	if (parts.length <= 3) {
		return shown;
	}
	return `${shown} +${parts.length - 3} more`;
}

function summarizeCollapsedRunDetail(tools: ToolOverviewItem[]): string {
	const first = tools[0];
	if (first?.name === "bash") {
		return summarizeCollapsedBashCalls(tools);
	}
	if (first?.name === "grep") {
		const metas = tools.map((tool) => tool.summaryMeta).filter((meta): meta is ToolSummaryMeta & { kind: "grep" } => meta?.kind === "grep");
		const matches = metas.reduce((sum, meta) => sum + (meta.matches ?? 0), 0);
		const files = metas.reduce((sum, meta) => sum + (meta.files ?? 0), 0);
		if (matches > 0 || files > 0) {
			return files > 0 ? `${matches} matches across ${files} files` : `${matches} matches`;
		}
	}
	if (first?.name === "find") {
		const metas = tools.map((tool) => tool.summaryMeta).filter((meta): meta is ToolSummaryMeta & { kind: "find" } => meta?.kind === "find");
		const files = metas.reduce((sum, meta) => sum + (meta.files ?? 0), 0);
		if (files >= 0 && metas.length > 0) {
			return files > 0 ? `${files} files` : "no files";
		}
	}
	if (first?.name === "ls") {
		const metas = tools.map((tool) => tool.summaryMeta).filter((meta): meta is ToolSummaryMeta & { kind: "ls" } => meta?.kind === "ls");
		const entries = metas.reduce((sum, meta) => sum + (meta.entries ?? 0), 0);
		const dirs = metas.reduce((sum, meta) => sum + (meta.dirs ?? 0), 0);
		if (entries >= 0 && metas.length > 0) {
			return dirs > 0 ? `${entries} entries · ${dirs} dirs` : entries > 0 ? `${entries} entries` : "empty directory";
		}
	}
	if (first && (first.name === "read" || first.name === "write" || first.name === "edit")) {
		const fileSummary = summarizeCollapsedFileCalls(tools);
		if (fileSummary) {
			return fileSummary;
		}
	}

	return summarizeCollapsedCalls(tools);
}

function formatToolLine(
	run: DisplayRun,
	showGroup: boolean,
	now: number,
	theme: Theme,
): string {
	const tool = run.tools[0];
	const prefix = groupPrefix(run.group, showGroup, theme);
	let line = `${prefix}${formatTurnLabel(run.turnIndexes, theme)} ${statusIcon(tool.status, theme)} ${theme.bold(tool.name)} ${theme.fg("dim", tool.callSummary)}`;
	let detail = tool.resultSummary ?? tool.liveSummary;
	if (tool.status === "running") {
		const elapsed =
			tool.startedAt && tool.startedAt > 0 ? formatElapsed(Math.max(0, now - tool.startedAt)) : undefined;
		const liveBase = detail || defaultLiveSummary(tool.name);
		detail = elapsed ? `${liveBase} · ${elapsed}` : liveBase;
	}
	if (detail) {
		line += ` ${theme.fg("muted", `→ ${detail}`)}`;
	}
	return line;
}

function formatCollapsedRun(
	run: DisplayRun,
	showGroup: boolean,
	now: number,
	theme: Theme,
): string {
	const first = run.tools[0];
	const prefix = groupPrefix(run.group, showGroup, theme);
	const status = aggregateStatus(run.tools);
	let line = `${prefix}${formatTurnLabel(run.turnIndexes, theme)} ${statusIcon(status, theme)} ${theme.bold(first.name)} ${theme.fg("dim", `×${run.tools.length}`)}`;

	let detail = summarizeCollapsedRunDetail(run.tools);
	if (status === "running") {
		const runningTools = run.tools.filter((tool) => tool.status === "running");
		const oldestStartedAt = runningTools
			.map((tool) => tool.startedAt)
			.filter((value): value is number => typeof value === "number" && value > 0)
			.reduce<number | undefined>((min, value) => (min === undefined || value < min ? value : min), undefined);
		if (oldestStartedAt) {
			detail = detail ? `${detail} · running · ${formatElapsed(Math.max(0, now - oldestStartedAt))}` : `running · ${formatElapsed(Math.max(0, now - oldestStartedAt))}`;
		} else if (!detail) {
			detail = "running";
		}
	} else if (status === "failed") {
		const failedCount = run.tools.filter((tool) => tool.status === "failed").length;
		detail = detail ? `${detail} · ${failedCount} failed` : `${failedCount} failed`;
	}

	if (detail) {
		line += ` ${theme.fg("muted", `→ ${detail}`)}`;
	}
	return line;
}

function collapseToolRuns(tools: ToolOverviewItem[]): ToolOverviewItem[][] {
	const runs: ToolOverviewItem[][] = [];
	let currentRun: ToolOverviewItem[] = [];

	for (const tool of tools) {
		if (currentRun.length === 0 || currentRun[currentRun.length - 1]?.name === tool.name) {
			currentRun.push(tool);
			continue;
		}
		runs.push(currentRun);
		currentRun = [tool];
	}

	if (currentRun.length > 0) {
		runs.push(currentRun);
	}

	return runs;
}

function buildTurnRuns(state: TurnOverviewState): DisplayRun[] {
	const runs: DisplayRun[] = [];
	const groupedRuns = collapseToolRuns(state.tools);
	groupedRuns.forEach((run) => {
		runs.push({
			group: toolGroup(run[0]?.name ?? "tool"),
			toolName: run[0]?.name ?? "tool",
			tools: run,
			turnIndexes: [state.turnIndex],
		});
	});
	return runs;
}

function collapseAdjacentRuns(runs: DisplayRun[]): DisplayRun[] {
	const collapsed: DisplayRun[] = [];
	for (const run of runs) {
		const previous = collapsed[collapsed.length - 1];
		if (previous && previous.group === run.group && previous.toolName === run.toolName) {
			previous.tools.push(...run.tools);
			previous.turnIndexes.push(...run.turnIndexes);
			continue;
		}
		collapsed.push({
			group: run.group,
			toolName: run.toolName,
			tools: [...run.tools],
			turnIndexes: [...run.turnIndexes],
		});
	}
	return collapsed;
}

function formatRunsWithBudget(
	runs: DisplayRun[],
	budget: number,
	now: number,
	theme: Theme,
): string[] {
	if (runs.length === 0) {
		return [];
	}

	const visibleRuns = runs.slice(Math.max(0, runs.length - budget));
	const omittedRuns = runs.slice(0, Math.max(0, runs.length - budget));
	const omittedTurns = new Set(omittedRuns.flatMap((run) => run.turnIndexes)).size;
	const lines: string[] = [];

	if (omittedTurns > 0) {
		lines.push(theme.fg("muted", `... ${omittedTurns} older turn${omittedTurns > 1 ? "s" : ""}`));
	}

	let previousGroup: string | undefined;
	for (const run of visibleRuns) {
		const showGroup = run.group !== previousGroup;
		if (run.tools.length > 1) {
			lines.push(formatCollapsedRun(run, showGroup, now, theme));
		} else {
			lines.push(formatToolLine(run, showGroup, now, theme));
		}
		previousGroup = run.group;
	}

	return lines;
}

export function renderWidgetLines(
	history: TurnOverviewState[],
	currentTurn: TurnOverviewState | undefined,
	ctx: ExtensionContext,
): string[] {
	const theme = ctx.ui.theme;
	const now = Date.now();
	const lines: string[] = [widgetTitle(theme)];

	const turns = [...history];
	if (currentTurn && currentTurn.tools.length > 0) {
		turns.push(currentTurn);
	}

	if (turns.length === 0) {
		lines.push(theme.fg("dim", "Waiting for tool actions..."));
		return lines;
	}

	const runs = collapseAdjacentRuns(turns.flatMap((turn) => buildTurnRuns(turn)));
	const bodyBudget = 9;
	lines.push(...formatRunsWithBudget(runs, bodyBudget, now, theme));
	return lines;
}
