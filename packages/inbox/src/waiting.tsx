import { use } from "react";
import type { Ask } from "@loopbacktools/client";
import { waitingOf } from "./asks.ts";
import { WalledContext, wallOver } from "./context.tsx";

/**
 * That an agent is blocked on the person's answer (`waitingOf`), as everything that says so reads it:
 * `null` while the ask is walled (`wallOver`), when no agent could collect one.
 */
export const useWaiting = (ask: Ask): ReturnType<typeof waitingOf> => {
	const walled = wallOver(use(WalledContext), ask) !== null;

	return walled ? null : waitingOf(ask);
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
