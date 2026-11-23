import type { ReactNode } from "react";
import type { KnownAsk } from "./asks.ts";
import { DismissButton, Dock } from "./dock.tsx";
import { useWide } from "./hooks.ts";
import { useMoves } from "./people.tsx";
import { useSend } from "./send.ts";

/** What the dock says while an ask's agent isn't connected, beside the Dismiss it points to. */
const NOT_CONNECTED =
	"The agent isn't connected. It can still answer when it's back, or you can dismiss this.";

/**
 * The dock of an ask that is the agent's move, for every kind: Dismiss, where the person may dismiss
 * it, so an ask whose agent has gone can be cleared, and while no agent waits on it, the line saying
 * so. It is the same Dismiss every dock draws and sends the same reply. `undefined` where there is
 * no dock: the ask isn't the agent's move, or the person can't dismiss it, and then they see no line
 * either, as "or you can dismiss this" would not be true for them.
 */
export const useWaitingDock = (ask: KnownAsk, onReplied: () => void): ReactNode => {
	const { dismiss } = useMoves(ask);
	const wide = useWide();
	const { sending, error, send } = useSend(ask, onReplied);

	if (ask.status !== "awaiting_agent" || !dismiss) {
		return undefined;
	}

	return (
		<Dock phone={!wide} error={error} aside={ask.waiting ? undefined : NOT_CONNECTED}>
			<DismissButton
				loading={sending === "dismiss"}
				disabled={sending !== null}
				onClick={() => void send("dismiss", { outcome: "dismissed" })}
			/>
		</Dock>
	);
};
