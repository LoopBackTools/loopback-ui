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
