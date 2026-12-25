import type { MouseEvent } from "react";

/**
 * How a button stands that can't be used (`disabled`), or whose own press is still running (`busy`).
 *
 * A disabled button loses the keyboard's focus, and a screen reader's place on the page with it, so
 * one that is busy keeps the focus where the person left it: it is said to be busy and unavailable,
 * and a press on it is passed over, a form's submit too. One that can't be used otherwise is disabled.
 */
export const busyButton = ({
	busy,
	disabled,
	onClick,
}: {
	readonly busy: boolean;
	readonly disabled: boolean;
	readonly onClick: (() => void) | undefined;
}) =>
	busy
		? ({
				"aria-busy": true,
				"aria-disabled": true,
				onClick: (event: MouseEvent) => event.preventDefault(),
			} as const)
		: { disabled, onClick };
