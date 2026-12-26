import type { ReviewAsk } from "@loopbacktools/client";
import { Schema, Stream } from "effect";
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
		/** The source as it is now, with what the person did to it. */
		source: () => string;
		/** What the person sent, by its outcome. */
		sent: () => ReadonlyArray<string>;
	}
}

/** What a reply that is sent says of itself. */
const Replied = Schema.Struct({ outcome: Schema.String });

const ADA = { id: "ada", name: "Ada Lovelace" };
const READER = { space: "acme", actor: ADA, credential: "person" } as const;

let root: Root | undefined;
let working: WorkingDocument | undefined;
let made = 0;
let sent: ReadonlyArray<string> = [];
let shown: ReviewAsk | undefined;

const browsers = window.fetch.bind(window);

// Loopback takes every reply, and has nothing else to say.
window.fetch = async (input, init) => {
	const asked = new Request(input, init);

	if (!asked.url.startsWith("http://loopback.test/")) {
		return browsers(input, init);
	}

	if (!new URL(asked.url).pathname.endsWith("/reply")) {
		return new Response(null, { status: 404 });
	}

	const { outcome } = Schema.decodeUnknownSync(Replied)(await asked.json());
	sent = [...sent, outcome];

	return Response.json({ ...shown, status: "closed" });
};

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

	shown = ask;
	sent = [];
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

window.sent = () => sent;

window.source = () => working?.source() ?? "";

window.chart = () => {
	const focused = document.activeElement?.closest("[data-task]") ?? null;
	const { top = -1, bottom = -1 } = focused?.getBoundingClientRect() ?? {};
	const names = (document.querySelector("[role=figure]")?.getBoundingClientRect().left ?? 0) + 24;

	// Whether its name is on screen from top to bottom, under nothing else.
	const inSight = [top + 2, bottom - 2].every(
		(y) =>
			focused !== null && focused === document.elementFromPoint(names, y)?.closest("[data-task]"),
	);

	return {
		tasks: (working?.source() ?? "")
			.split("\n")
			.filter((line) => line.includes(" :"))
			.map((line) => line.trim()),
		focused: focused?.getAttribute("aria-label") ?? "",
		inSight,
	};
};
