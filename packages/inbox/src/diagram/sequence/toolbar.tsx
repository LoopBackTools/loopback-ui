import { Tooltip } from "@cloudflare/kumo";
import { ChatCircle } from "@phosphor-icons/react";
import type { Icon } from "@phosphor-icons/react";
import { useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { markedText } from "../../unseen.tsx";
import { LAID_OVER, OURS } from "../../sight.ts";

/**
 * A sequence's toolbars and its editor of words in place (spec §7.4, board d2): a part's actions on
 * the surface the dock is drawn on, and a field with Done over the words it edits.
 */

/** One of a toolbar's buttons: its name in its tooltip, its icon on it. */
function ToolButton({
	name,
	icon: ToolIcon,
	onClick,
}: {
	readonly name: string;
	readonly icon: Icon;
	readonly onClick: () => void;
}) {
	return (
		<Tooltip
			side="top"
			delay={150}
			content={<span className="text-[14px] leading-5 font-semibold">{name}</span>}
			render={
				<button
					type="button"
					aria-label={name}
					onClick={onClick}
					className="flex size-8 shrink-0 items-center justify-center rounded-lg text-(--loopback-body) transition-colors hover:bg-(--loopback-row-on,#ffffff17) hover:text-kumo-strong"
				/>
			}
		>
			<ToolIcon size={16} />
		</Tooltip>
	);
}

export interface Action {
	readonly name: string;
	readonly icon: Icon;
	readonly run: () => void;
}

/**
 * A part's toolbar (d2): its actions, then, where notes can be made on the diagram, a divider and
 * Comment. Drawn on the surface the dock is drawn on, 40 high, radius 10, where `place` puts it.
 */
export function Toolbar({
	name,
	actions,
	onComment,
	place,
	style,
}: {
	readonly name: string;
	readonly actions: ReadonlyArray<Action>;
	readonly onComment: (() => void) | undefined;
	/** How it is positioned: by `style` in what holds it, or kept in view as the stage scrolls. */
	readonly place: "absolute" | "sticky";
	readonly style: CSSProperties;
}) {
	return (
		<div
			// Kept in view it is pinned, and what is pinned covers nothing by itself (`coveredIn`).
			{...{ [OURS]: "", [LAID_OVER]: "" }}
			role="toolbar"
			aria-label={markedText(name)}
			className={`${place} pointer-events-auto z-[4] flex h-10 shrink-0 items-center gap-0.5 rounded-[10px] border border-(--loopback-dock-edge,#ffffff1f) bg-(--loopback-dock,#26272deb) p-1 shadow-[0_8px_24px_#00000066]`}
			style={style}
			onDoubleClick={(event) => event.stopPropagation()}
		>
			{actions.map((action) => (
				<ToolButton key={action.name} name={action.name} icon={action.icon} onClick={action.run} />
			))}
			{onComment === undefined ? null : (
				<>
					{actions.length === 0 ? null : (
						<div
							role="separator"
							aria-orientation="vertical"
							className="mx-1 h-5 w-px bg-[#ffffff1f]"
						/>
					)}
					<button
						type="button"
						onClick={onComment}
						className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[14px] leading-5 font-medium text-(--loopback-body) transition-colors hover:bg-(--loopback-row-on,#ffffff17) hover:text-kumo-strong"
					>
						<ChatCircle size={16} />
						Comment
					</button>
				</>
			)}
		</div>
	);
}

/**
 * Words edited in place: a field holding them, and Done. Enter is Done, Escape leaves them as they
 * were, and so does leaving the field unchanged. Words a statement can't be written without are
 * never empty: Done stays disabled, and Enter does nothing, until there are some. Every key typed
 * here is the field's own: none reaches the row, the stage or the page.
 */
export function Editor({
	label,
	initial,
	required,
	style,
	onDone,
	onCancel,
}: {
	readonly label: string;
	readonly initial: string;
	readonly required: boolean;
	readonly style: CSSProperties;
	/** Whether the words were taken: refused, the editor stays open with them, to try again. */
	readonly onDone: (text: string) => boolean;
	readonly onCancel: () => void;
}) {
	const [text, setText] = useState(initial);
	const field = useRef<HTMLInputElement>(null);
	const closed = useRef(false);
	const ready = !required || text.trim() !== "";

	useLayoutEffect(() => {
		field.current?.focus();
		field.current?.select();
	}, []);

	const done = () => {
		if (!ready || closed.current) {
			return;
		}

		closed.current = true;

		if (text === initial) {
			onCancel();
		} else if (!onDone(text)) {
			closed.current = false;
		}
	};

	const cancel = () => {
		if (!closed.current) {
			closed.current = true;
			onCancel();
		}
	};

	return (
		<div
			{...{ [OURS]: "", [LAID_OVER]: "" }}
			role="group"
			aria-label={`Edit ${label.toLowerCase()}`}
			className="absolute z-[5] flex h-11 items-center gap-1 rounded-[10px] border border-(--loopback-dock-edge,#ffffff1f) bg-(--loopback-dock,#26272deb) p-1.5 shadow-[0_8px_24px_#00000066]"
			style={style}
			onKeyDown={(event) => event.stopPropagation()}
			onPointerDown={(event) => event.stopPropagation()}
			onClick={(event) => event.stopPropagation()}
			onDoubleClick={(event) => event.stopPropagation()}
			onBlur={(event) => {
				// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
				const next = event.relatedTarget instanceof Node ? event.relatedTarget : null;

				if (next === null || !event.currentTarget.contains(next)) {
					if (ready && text !== initial) {
						done();
					} else {
						cancel();
					}
				}
			}}
		>
			<input
				ref={field}
				aria-label={label}
				value={text}
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter") {
						event.preventDefault();
						done();
					} else if (event.key === "Escape") {
						event.preventDefault();
						cancel();
					}
				}}
				className="h-8 min-w-0 flex-1 rounded-md border border-[#ffffff1f] bg-[#0b0b0d] px-2 text-[14px] leading-5 text-kumo-strong outline-none focus:border-[#ffffff66]"
			/>
			<button
				type="button"
				disabled={!ready}
				onClick={done}
				className="flex h-8 shrink-0 items-center rounded-md bg-kumo-brand px-3 text-[14px] leading-5 font-semibold text-kumo-inverse enabled:hover:bg-kumo-brand-hover disabled:cursor-not-allowed disabled:opacity-35"
			>
				Done
			</button>
		</div>
	);
}
