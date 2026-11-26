import type { Ask } from "@loopbacktools/client";
import { agentWaits, waitingOf } from "./asks.ts";
import { useWallOver } from "./context.tsx";
import { useNow } from "./hooks.ts";

/**
 * Whether an agent waits on the ask now (`agentWaits`), drawn again the moment its waiting ends, at
 * the time the ask gives (`waitingUntil`), on the page's clock.
 */
export const useAgentWaits = (ask: Ask): boolean =>
	agentWaits(ask, useNow([], ask.waitingUntil === undefined ? [] : [ask.waitingUntil]));

/**
 * That an agent is blocked on the person's answer (`waitingOf`), as everything that says so reads it:
 * `null` while the ask is paused (`useWallOver`), when no agent could collect one, and from the
 * moment its waiting ends (`useAgentWaits`).
 */
export const useWaiting = (ask: Ask): ReturnType<typeof waitingOf> => {
	const walled = useWallOver(ask) !== null;
	const now = useNow([], ask.waitingUntil === undefined ? [] : [ask.waitingUntil]);

	return walled ? null : waitingOf(ask, now);
};

/** The dot that means an agent is blocked on the person: the one place orange is used. */
export function WaitingDot({ tone = "waiting" }: { readonly tone?: "waiting" | "quiet" }) {
	return (
		<span
			aria-hidden
			className={`size-2 shrink-0 rounded-full ${
				tone === "waiting"
					? "bg-(--loopback-waiting) shadow-[0_0_0_3px_color-mix(in_oklch,var(--loopback-waiting)_20%,transparent)]"
					: "bg-(--text-color-kumo-inactive)"
			}`}
		/>
	);
}
