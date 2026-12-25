import type { ReviewAsk } from "@loopbacktools/client";
import { Stream } from "effect";
import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { AskDetail } from "../../../inbox/src/detail.tsx";
import { useWorkings } from "../../../inbox/src/diagram/working.ts";
import type { WorkingDocument } from "../../../inbox/src/diagram/working.ts";
import { Host, stamped } from "../../../inbox/test/host.tsx";
import "../../src/styles.css";

/** What the person finds of the chart. */
interface Chart {
	/** The source's tasks, a line each. */
	readonly tasks: ReadonlyArray<string>;
	/** What a screen reader reads of what has the focus, or "" where nothing in the chart has it. */
	readonly focused: string;
	/** Whether the row that has the focus is in the window, all of its height. */
	readonly inSight: boolean;
}

declare global {
	interface Window {
		/** Opens a review of a chart, once it is drawn. */
		gantt: (source: string) => Promise<boolean>;
		chart: () => Chart;
	}
}

const ADA = { id: "ada", name: "Ada Lovelace" };
const READER = { space: "acme", actor: ADA, credential: "person" } as const;

let root: Root | undefined;
let working: WorkingDocument | undefined;
let made = 0;

/** The review, and the working document its chart is edited in. */
function Review({ ask }: { readonly ask: ReviewAsk }) {
	const held = useWorkings(ask).get(1);

	useEffect(() => {
		working = held;
	}, [held]);

	return <AskDetail ask={ask} />;
}

window.gantt = async (source) => {
	root?.unmount();
	const box = document.querySelector("#root");

	if (box === null) {
		throw new Error("No page to draw in.");
	}

	made += 1;
	const at = new Date().toISOString();

	const ask: ReviewAsk = {
		id: `gantt-${made}`,
		kind: "review",
		plan: false,
		version: 1,
		status: "awaiting_human",
		waiting: true,
		project: "billing-api",
		client: "claude-code",
		owner: ADA.id,
		...stamped(ADA.id),
		raisedBy: ADA,
		thread: [],
		createdAt: at,
		updatedAt: at,
		prompt: {
			title: "The rollout",
			summary: "",
			content: [{ type: "diagram", syntax: "mermaid", source }],
		},
	};

	root = createRoot(box);
	root.render(
		<div style={{ width: "100vw", height: "100vh", display: "flex" }}>
			<Host reader={READER} inbox={Stream.never}>
				<Review ask={ask} />
			</Host>
		</div>,
	);

	while (box.querySelector("[data-task], [data-row][role=group]") === null) {
		await new Promise((done) => {
			setTimeout(done, 20);
		});
	}

	return true;
};

window.chart = () => {
	const focused = document.activeElement?.closest("[data-task]") ?? null;
	const { top, bottom } = focused?.getBoundingClientRect() ?? { top: -1, bottom: -1 };

	return {
		tasks: (working?.source() ?? "")
			.split("\n")
			.filter((line) => line.includes(" :"))
			.map((line) => line.trim()),
		focused: focused?.getAttribute("aria-label") ?? "",
		inSight: top >= 0 && bottom <= window.innerHeight,
	};
};
