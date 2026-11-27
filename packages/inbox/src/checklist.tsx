import type { ReactNode } from "react";
import type { Components } from "react-markdown";
import { isString } from "./guards.ts";
import { classesOf, elementOf, isTag } from "./hast.ts";
import type { HastElement, HastNode, HastRoot } from "./hast.ts";

/**
 * How far along an item of a live checklist is: done, as the agent ticked it; in progress, the first
 * it hasn't; or still to do. An item of a checklist that isn't a task has none.
 */
type Progress = "done" | "current" | "open" | "none";

/** Where `checking` writes an item's progress, and the detail set apart from its words. */
const PROGRESS = "dataProgress";
const DETAIL = "dataDetail";

/** What sets an item's detail apart from its words: "Copy the rows · 12 min". */
const APART = " · ";

/** What stands as a block in an item: its words end before the first of these. */
const BLOCKS = new Set(["p", "ul", "ol", "pre", "blockquote", "table", "div", "hr"]);

/** An element's first child that is an element. */
const firstElement = (element: HastElement): HastElement | undefined =>
	element.children.find((child): child is HastElement => child.type === "element");

/** The box GFM puts at the start of a task item: in the item itself, or in its first paragraph. */
const boxOf = (
	item: HastElement,
): { readonly holder: HastElement; readonly box: HastElement } | undefined => {
	const first = firstElement(item);

	if (first?.tagName === "input") {
		return { holder: item, box: first };
	}

	const inner = first?.tagName === "p" ? firstElement(first) : undefined;

	return first !== undefined && inner?.tagName === "input"
		? { holder: first, box: inner }
		: undefined;
};

/**
 * Takes GFM's box out of the words that hold it, with the space after it, and takes the item's
 * detail off the end of those words where they end in one ("· 12 min"), as plain text.
 */
const settle = (holder: HastElement, box: HastElement): string | undefined => {
	const at = holder.children.indexOf(box);
	holder.children.splice(at, 1);
	const after = holder.children[at];

	if (after?.type === "text") {
		after.value = after.value.replace(/^ +/, "");
	}

	const end = holder.children.findIndex(
		(child) => child.type === "element" && BLOCKS.has(child.tagName),
	);

	const last = holder.children[(end === -1 ? holder.children.length : end) - 1];

	if (last?.type !== "text") {
		return undefined;
	}

	const apart = last.value.lastIndexOf(APART);

	if (apart === -1) {
		return undefined;
	}

	const detail = last.value.slice(apart + APART.length).trim();

	if (detail === "") {
		return undefined;
	}

	last.value = last.value.slice(0, apart).trimEnd();

	return detail;
};

/**
 * Makes markdown's task lists live checklists, as CH3-0 draws an update's progress: each task item
 * done where the agent ticked it, the first it hasn't in progress, and the rest still to do, in the
 * order they are written, an item's own items after it. GFM's own box gives way to the item's mark,
 * and words after a " · " at the end of an item's words are its detail, set apart on the right.
 */
export const checking = () => (tree: HastRoot) => {
	let current = false;

	const visit = (node: HastNode) => {
		if (node.type !== "element") {
			return;
		}

		if (
			(isTag(node, "ul") || isTag(node, "ol")) &&
			classesOf(node).includes("contains-task-list")
		) {
			node.properties["className"] = ["loopback-checklist"];

			for (const item of node.children) {
				if (!isTag(item, "li")) {
					continue;
				}

				const found = classesOf(item).includes("task-list-item") ? boxOf(item) : undefined;
				let progress: Progress = "none";

				if (found !== undefined) {
					progress =
						found.box.properties["checked"] === true ? "done" : current ? "open" : "current";

					if (progress === "current") {
						current = true;
					}

					const detail = settle(found.holder, found.box);

					if (detail !== undefined) {
						item.properties[DETAIL] = detail;
					}
				}

				item.properties[PROGRESS] = progress;
			}
		}

		for (const child of node.children) {
			visit(child);
		}
	};

	for (const child of tree.children) {
		visit(child);
	}
};

/** The mark of an item's progress, as CH3-0 draws each: 22px across. */
function Mark({ progress }: { readonly progress: Progress }) {
	const shared = "shrink-0 md:mt-px";

	switch (progress) {
		case "done":
			// A success tick: green on a tint of itself.
			return (
				<svg
					role="img"
					aria-label="Done"
					width="22"
					height="22"
					viewBox="0 0 22 22"
					className={shared}
				>
					<circle cx="11" cy="11" r="11" className="fill-(--loopback-done-tint,#5fd49a26)" />
					<svg x="4.5" y="4.5" width="13" height="13" viewBox="0 0 24 24">
						<path
							d="M5 12.5l4.5 4.5L19 7.5"
							fill="none"
							strokeWidth="3"
							strokeLinecap="round"
							strokeLinejoin="round"
							className="stroke-(--loopback-done,#5fd49a)"
						/>
					</svg>
				</svg>
			);
		case "current":
			// A ring, bright but for its right quarter: work under way.
			return (
				<svg
					role="img"
					aria-label="In progress"
					width="22"
					height="22"
					viewBox="0 0 22 22"
					className={shared}
				>
					<circle
						cx="11"
						cy="11"
						r="10"
						fill="none"
						strokeWidth="2"
						className="stroke-(--loopback-progress-rest,#ffffff33)"
					/>
					<circle
						cx="11"
						cy="11"
						r="10"
						fill="none"
						strokeWidth="2"
						// Three quarters of the circle, from half past four round to half past one.
						strokeDasharray={`${(3 / 4) * 2 * Math.PI * 10} ${2 * Math.PI * 10}`}
						transform="rotate(45 11 11)"
						className="stroke-(--loopback-progress,#f5f5f5)"
					/>
				</svg>
			);
		case "open":
			return (
				<svg
					role="img"
					aria-label="To do"
					width="22"
					height="22"
					viewBox="0 0 22 22"
					className={shared}
				>
					<circle
						cx="11"
						cy="11"
						r="10.25"
						fill="none"
						strokeWidth="1.5"
						className="stroke-(--loopback-open-edge,#ffffff40)"
					/>
				</svg>
			);
		case "none":
			return <span aria-hidden className="size-[22px] shrink-0" />;
	}
}

const isProgress = (value: unknown): value is Progress =>
	value === "done" || value === "current" || value === "open" || value === "none";

/**
 * An item of a live checklist, as CH3-0 draws it: a row under a hairline, its mark, its words, and
 * its detail on the right, or under the words where it doesn't fit beside them; the item in progress
 * brighter, on a faint tint. Any other list item is as
 * markdown draws it.
 */
export function ChecklistItem({
	node,
	children,
}: {
	readonly node: HastElement | undefined;
	readonly children?: ReactNode;
}) {
	const properties = elementOf(node)?.properties ?? {};
	const progress = properties[PROGRESS];

	if (!isProgress(progress)) {
		return <li>{children}</li>;
	}

	const detail = properties[DETAIL];
	const current = progress === "current";

	return (
		<li
			data-progress={progress === "none" ? undefined : progress}
			className={`flex items-start gap-3.5 border-b border-(--loopback-row-rule,#ffffff0f) px-3.5 py-3 last:border-b-0 md:px-[18px] md:py-3.5 ${
				current ? "bg-(--loopback-row-current,#ffffff06)" : ""
			}`}
		>
			<Mark progress={progress} />
			{/* The words keep 10rem at least, and the detail sits on their right where it fits beside
			    them, and wraps under them where it doesn't: neither squeezes the other to nothing, nor
			    runs off the card. 10rem leaves a nested item on a phone room for a short
			    detail ("12 min") beside its words. */}
			<div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-3.5 gap-y-1">
				<div
					className={`min-w-0 flex-[1_1_10rem] text-[15px] leading-[22px] md:text-[16px] md:leading-6 ${
						current ? "text-kumo-strong" : "text-kumo-subtle"
					}`}
				>
					{children}
				</div>
				{isString(detail) ? (
					<span
						className={`min-w-0 pt-px text-[14px] leading-5 md:pt-0.5 ${
							current ? "text-(--loopback-body,#d4d4d8)" : "text-(--loopback-label,#8b8b93)"
						}`}
					>
						{detail}
					</span>
				) : null}
			</div>
		</li>
	);
}

/** Markdown's elements for live checklists: their items. */
export const checklistComponents: Components = {
	li: ({ node, children }) => <ChecklistItem node={node}>{children}</ChecklistItem>,
};
