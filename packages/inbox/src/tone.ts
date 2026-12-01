/**
 * How a button looks, by what pressing it does: the main move filled, the others outlined, a quiet
 * one plain, and one that destroys something red. The dock's moves and the app's pages draw their
 * buttons with these, so their colours match wherever they are.
 */
export const buttonTone = {
	primary: "bg-kumo-brand font-semibold text-kumo-inverse enabled:hover:bg-kumo-brand-hover",
	secondary:
		"border border-(--loopback-button-edge) bg-(--loopback-button) font-medium text-kumo-default enabled:hover:bg-(--loopback-row-on)",
	ghost: "font-medium text-(--loopback-ghost) enabled:hover:bg-(--loopback-row-hover)",
	danger:
		"bg-(--loopback-danger,var(--color-kumo-danger)) font-semibold text-(--loopback-danger-text,var(--text-color-kumo-inverse)) enabled:hover:brightness-110",
} as const;

export type ButtonTone = keyof typeof buttonTone;

/**
 * A count beside the words it counts, plainer than them: how many asks a list's section heading holds,
 * and how many that need the person each half of the list's My agents | Team agents has.
 */
export const countTone = "text-kumo-subtle tabular-nums";
