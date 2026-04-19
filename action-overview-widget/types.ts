export type ToolStatus = "running" | "done" | "failed";

export type ToolSummaryMeta =
	| { kind: "grep"; matches?: number; files?: number }
	| { kind: "find"; files?: number }
	| { kind: "ls"; entries?: number; dirs?: number };

export interface ToolOverviewItem {
	id: string;
	name: string;
	callSummary: string;
	status: ToolStatus;
	startedAt?: number;
	liveSummary?: string;
	resultSummary?: string;
	summaryMeta?: ToolSummaryMeta;
}

export interface TurnOverviewState {
	turnIndex: number;
	startedAt: number;
	completed: boolean;
	tools: ToolOverviewItem[];
}
