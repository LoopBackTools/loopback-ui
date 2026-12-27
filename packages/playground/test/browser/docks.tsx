import { foldNotes, UNSHARED } from "@loopbacktools/client";
import { Check } from "@phosphor-icons/react";
import { Stream } from "effect";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { AskDetail } from "../../../inbox/src/detail.tsx";
import {
	AskBackButton,
	DismissButton,
	Dock,
	DockButton,
	DockField,
	DockRow,
	SplitButton,
} from "../../../inbox/src/dock.tsx";
import { Frame } from "../../../inbox/src/frame.tsx";
import { dockAside } from "../../../inbox/src/review/commenting.tsx";
import { Host, READER, stamped } from "../../../inbox/test/host.tsx";
import { common, KINDS } from "../../../inbox/test/kinds.ts";
import "../../src/styles.css";

/**
 * Each kind of ask as the inbox draws it, for the dock's test to measure: where the dock's moves and
 * words stand once a browser has laid them out.
 */

/** A button of the dock: what it says, on how many lines, and how far it or its words stick out. */
interface Move {
	readonly words: string;
	readonly lines: number;
	/** How far it runs past the dock's own room, in CSS pixels, or 0. */
	readonly beyond: number;
	/** How far its words run past the button itself, or 0. */
	readonly spilt: number;
}

interface Laid {
	readonly moves: ReadonlyArray<Move>;
	/** The dock's words that run past its room, those of no button among them. */
	readonly outside: ReadonlyArray<string>;
	/** The moves drawn over one another, two by two. */
	readonly over: ReadonlyArray<string>;
	/** How far the whole page can be moved sideways, its bar at the top among it, or 0. */
	readonly sideways: number;
}

/** A yes that waits, and what is said beside it. */
interface Beside {
	/** On how many lines that is said. */
	readonly lines: number;
	/** Whether it stands beside the yes, and not over it on lines of its own. */
	readonly level: boolean;
	/** Whether the dock rests at the end of the ask, in place of floating at the window's foot. */
	readonly rests: boolean;
	/** The yes's upper edge in the window, in CSS pixels. */
	readonly top: number;
}

declare global {
	interface Window {
		/** The docks there are to draw, by name. */
		docks: ReadonlyArray<string>;
		/** One of them drawn by itself, and measured. */
		dock: (name: string) => Promise<Laid>;
		/** Where the yes of a wide dock stands with each of `HINTS` beside it, one after the other. */
		beside: () => Promise<ReadonlyArray<Beside>>;
	}
}

const nothing = () => {};

const field = (
	<DockField
		label="Comment"
		placeholder="Add a comment, or ask a question back"
		value=""
		disabled={false}
		onChange={nothing}
	/>
);

/** A review's dock with edits to its diagrams and comments, its moves two to a row (`DockRow`). */
const edited = (
	<Frame
		dock={
			<Dock
				phone
				error={null}
				field={field}
				{...dockAside({
					mode: "phone",
					tree: foldNotes([]),
					comments: 12,
					onComments: nothing,
					count: 2,
					edits: 14,
				})}
			>
				<DockRow>
					<DockButton tone="secondary" onClick={nothing}>
						Request changes
					</DockButton>
					<DockButton tone="primary" icon={<Check size={16} weight="bold" />} onClick={nothing}>
						Approve
					</DockButton>
				</DockRow>
				<DockRow>
					<AskBackButton loading={false} disabled={false} onClick={nothing} />
					<DismissButton loading={false} disabled={false} onClick={nothing} />
				</DockRow>
			</Dock>
		}
	>
		<p>Two diagrams.</p>
	</Frame>
);

/** An update's dock as it asks whether a note that was begun may go: the longest words of any move. */
const discarding = (
	<Frame
		dock={
			<Dock phone error={null} field={field}>
				<DockButton tone="danger" onClick={nothing}>
					Discard your note
				</DockButton>
				<DockButton tone="secondary" onClick={nothing}>
					Cancel
				</DockButton>
			</Dock>
		}
	>
		<p>Deployed.</p>
	</Frame>
);

/** What the dock says beside a yes that waits, with its way to a diagram's text. */
const held = {
	id: "held",
	says: "There's more to see in the diagram.",
	asText: { before: "You can also", show: nothing },
};

/** A review whose yes waits for what hasn't been seen: an eye stands in it in place of its check. */
const waiting = (
	<Frame
		dock={
			<Dock phone error={null} field={field} held={held}>
				<DockButton
					tone="primary"
					held={held.id}
					icon={<Check size={16} weight="bold" />}
					onClick={nothing}
				>
					Approve
				</DockButton>
				<DockButton tone="secondary" onClick={nothing}>
					Request changes
				</DockButton>
			</Dock>
		}
	>
		<p>One diagram.</p>
	</Frame>
);

/** A plan whose yes waits, in two halves with what comes after it. */
const waitingPlan = (
	<Frame
		dock={
			<Dock phone error={null} field={field} held={held}>
				<SplitButton
					label="Approve"
					held={held.id}
					icon={<Check size={16} weight="bold" />}
					loading={false}
					disabled={false}
					onClick={nothing}
					menu={[
						{ value: "ask", label: "Ask before edits" },
						{ value: "edits", label: "Accept edits" },
					]}
					value="ask"
					onChange={nothing}
				/>
				<DockButton tone="secondary" onClick={nothing}>
					Request changes
				</DockButton>
			</Dock>
		}
	>
		<p>One diagram.</p>
	</Frame>
);

/** What a wide dock says beside a yes that waits, from the shortest to longer than it ever is. */
const HINTS = [
	{ ...held, says: "There's more to read.", asText: undefined },
	{ ...held, asText: undefined },
	held,
	{
		...held,
		says: "There's more to see in the diagram, and in the two tables that come after it.",
	},
];

/** A diagram's dock on a wide screen, as wide as it gets. */
const wide = (hint: (typeof HINTS)[number]) => (
	<Frame
		dock={
			<Dock error={null} field={field} held={hint}>
				<DockButton
					tone="primary"
					held={hint.id}
					keys
					icon={<Check size={16} weight="bold" />}
					onClick={nothing}
				>
					Approve
				</DockButton>
				<DockButton tone="secondary" onClick={nothing}>
					Request changes
				</DockButton>
				<AskBackButton loading={false} disabled={false} onClick={nothing} />
				<DismissButton loading={false} disabled={false} onClick={nothing} />
			</Dock>
		}
	>
		<p>One diagram.</p>
	</Frame>
);

/** A question that everyone sees: the bar at the top says so, beside its other buttons. */
const shared = (
	<AskDetail
		ask={{
			...common,
			id: "k",
			kind: "question",
			waiting: true,
			status: "awaiting_human",
			...stamped("person-1", { ...UNSHARED, workspace: true }),
			prompt: { questions: [{ question: "Which region?" }] },
		}}
	/>
);

const DRAWN: ReadonlyMap<string, () => ReactNode> = new Map([
	...KINDS.map(
		([name, ask]) =>
			[name, () => <AskDetail ask={{ ...ask(true), status: "awaiting_human" }} />] as const,
	),
	["shared question", () => shared] as const,
	["review with edits", () => edited] as const,
	["update being let go", () => discarding] as const,
	["review with more to see", () => waiting] as const,
	["plan with more to see", () => waitingPlan] as const,
]);

/** The boxes an element's words take, line by line, but for what is there for a screen reader alone. */
const wordsIn = (element: Element): ReadonlyArray<{ words: string; box: DOMRect }> => {
	const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	const found: Array<{ words: string; box: DOMRect }> = [];

	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		if (node.parentElement?.closest(".sr-only") === null) {
			const range = document.createRange();
			range.selectNodeContents(node);

			for (const box of range.getClientRects()) {
				if (box.width > 0) {
					found.push({ words: node.textContent ?? "", box });
				}
			}
		}
	}

	return found;
};

/** How far a box runs past another at its sides, or 0. */
const past = (box: DOMRect, left: number, right: number): number =>
	Math.max(0, Math.round(Math.max(left - box.left, box.right - right) * 10) / 10);

const measured = (dock: Element): Laid => {
	const box = dock.getBoundingClientRect();
	const style = getComputedStyle(dock);

	const left =
		box.left + Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.paddingLeft);

	const right =
		box.right - Number.parseFloat(style.borderRightWidth) - Number.parseFloat(style.paddingRight);

	const buttons = Array.from(dock.querySelectorAll("button"));

	const moves = buttons.map((button) => {
		const own = button.getBoundingClientRect();
		const words = wordsIn(button);

		return {
			words: button.textContent.trim(),
			lines: new Set(words.map((each) => Math.round(each.box.top))).size,
			beyond: past(own, left, right),
			spilt: Math.max(
				0,
				...words.map((each) => past(each.box, own.left, own.right)),
				...words.map((each) =>
					Math.round(Math.max(own.top - each.box.top, each.box.bottom - own.bottom)),
				),
			),
		};
	});

	const over = buttons.flatMap((one, index) =>
		buttons.slice(index + 1).flatMap((other) => {
			const a = one.getBoundingClientRect();
			const b = other.getBoundingClientRect();
			const wide = Math.min(a.right, b.right) - Math.max(a.left, b.left);
			const high = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);

			return wide > 0.5 && high > 0.5 ? [`${one.textContent} / ${other.textContent}`] : [];
		}),
	);

	return {
		moves,
		outside: wordsIn(dock)
			.filter((each) => past(each.box, left, right) > 0.5)
			.map((each) => each.words),
		over,
		sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
	};
};

const box = document.querySelector("#root");

if (box === null) {
	throw new Error("The page has no root.");
}

const root = createRoot(box);

window.docks = [...DRAWN.keys()];

/** Waits for two frames: one to lay the page out, one for what measures itself as it is laid out. */
const laidOut = () =>
	new Promise<void>((done) => {
		requestAnimationFrame(() => requestAnimationFrame(() => done()));
	});

/** How much room what is said beside the yes is given, in CSS pixels: two lines of what a diagram's says. */
const ROOM = 200;

window.beside = async () => {
	const key = crypto.randomUUID();
	const found: Array<Beside> = [];
	await document.fonts.ready;

	// The same page each time, so its dock is the one that was there, saying something else.
	const drawnWith = async (hint: (typeof HINTS)[number], width: number) => {
		root.render(
			<Host key={key} reader={READER} inbox={Stream.never}>
				<div className="flex min-h-dvh flex-col bg-kumo-canvas" style={{ width }}>
					{wide(hint)}
				</div>
			</Host>,
		);

		for (let tries = 0; tries < 10; tries += 1) {
			await laidOut();
		}

		const said = document.querySelector(`.surface-dock p[id="${hint.id}"]`);
		const yes = document.querySelector('.surface-dock button[data-tone="primary"]');

		if (said === null || yes === null) {
			throw new Error(`No yes that waits: ${hint.says}`);
		}

		return { said, yes };
	};

	// As wide as its moves are with that room beside them, whatever the letters: so it is one case on every machine.
	const most = 960;
	const { said: first } = await drawnWith(held, most);
	const width = most - (first.parentElement ?? first).getBoundingClientRect().width + ROOM;

	for (const hint of HINTS) {
		const { said, yes } = await drawnWith(hint, width);

		const words = said.getBoundingClientRect();
		const button = yes.getBoundingClientRect();

		found.push({
			lines: Math.round(words.height / Number.parseFloat(getComputedStyle(said).lineHeight)),
			level: words.right <= button.left && words.bottom > button.top,
			rests: getComputedStyle(yes.closest('[class~="group/place"]') ?? yes).position === "static",
			top: button.top,
		});
	}

	return found;
};

window.dock = async (name) => {
	root.render(
		<Host key={crypto.randomUUID()} reader={READER} inbox={Stream.never}>
			<div className="flex min-h-dvh flex-col bg-kumo-canvas">{DRAWN.get(name)?.()}</div>
		</Host>,
	);

	await document.fonts.ready;

	for (let tries = 0; tries < 200; tries += 1) {
		await laidOut();

		const dock = document.querySelector(".surface-dock");

		if (tries > 1 && dock !== null && dock.querySelector("button") !== null) {
			return measured(dock);
		}
	}

	throw new Error(`No dock: ${name}`);
};
