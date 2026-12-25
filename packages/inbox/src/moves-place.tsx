import { createContext, use, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import type { KnownAsk } from "./asks.ts";
import { ShareButton } from "./share.tsx";
import { SnoozeButton } from "./snooze.tsx";

/** Marks what has the focus while it is carried from one place to the other. */
const FOCUSED = "data-carried-focus";

/** What the open ask's Snooze and Share are drawn into, wherever the page then puts it. */
const MovesContext = createContext<HTMLElement | null>(null);

/**
 * An open ask's Snooze and Share, made once for as long as the ask is on screen. They are in the bar at
 * the top on a phone and in the card's header on a wide screen (`MovesPlace`): made anew in each, an open
 * menu would close, with the words typed in it, as the window becomes the other's.
 */
export function AskMoves({
	ask,
	children,
}: {
	readonly ask: KnownAsk;
	readonly children: ReactNode;
}) {
	const [box] = useState(() => {
		const element = document.createElement("div");
		element.className = "contents";

		return element;
	});

	return (
		<MovesContext value={box}>
			{children}
			{ask.status === "closed"
				? null
				: createPortal(
						<>
							<SnoozeButton ask={ask} />
							<ShareButton ask={ask} />
						</>,
						box,
					)}
		</MovesContext>
	);
}

const focusedIn = (box: HTMLElement): HTMLElement | null => {
	const at = document.activeElement;

	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	return at instanceof HTMLElement && box.contains(at) ? at : null;
};

/** Where the open ask's Snooze and Share stand in this layout. One of them is on the page at a time. */
export function MovesPlace() {
	const box = use(MovesContext);
	const place = useRef<HTMLDivElement>(null);

	useLayoutEffect(() => {
		if (box === null) {
			return undefined;
		}

		// What has the focus in it, or had, as the place before this one left the page: moved, it loses it.
		const focused = focusedIn(box) ?? box.querySelector<HTMLElement>(`[${FOCUSED}]`);

		place.current?.append(box);
		focused?.removeAttribute(FOCUSED);
		focused?.focus({ preventScroll: true });

		return () => focusedIn(box)?.setAttribute(FOCUSED, "");
	}, [box]);

	return <div ref={place} className="contents" />;
}
