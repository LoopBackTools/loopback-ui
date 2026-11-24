import type { ReactNode } from "react";
import type { KnownAsk } from "./asks.ts";
import { DismissButton, Dock } from "./dock.tsx";
import { useWide } from "./hooks.ts";
import { useMoves } from "./people.tsx";
import { useSend } from "./send.ts";

/**
 * The dock of an ask that is the agent's move, for every kind but the update, whose own dock adds Got
 * it: Dismiss, where the person may dismiss it, so an ask whose agent has gone can be cleared. It is
 * the same Dismiss every dock draws and sends the same reply, with no hint beside it: nothing on an
 * ask says whether its agent is there (`waiting` ends the moment the agent takes the person's
 * question). `undefined` where there is no dock: the ask isn't the agent's move, or the person can't
 * dismiss it.
 */
export const useWaitingDock = (ask: KnownAsk, onReplied: () => void): ReactNode => {
	const { dismiss } = useMoves(ask);
	const wide = useWide();
	const { sending, error, send } = useSend(ask, onReplied);

	if (ask.status !== "awaiting_agent" || !dismiss) {
		return undefined;
	}

	return (
		<Dock phone={!wide} error={error}>
			<DismissButton
				loading={sending === "dismiss"}
				disabled={sending !== null}
				onClick={() => void send("dismiss", { outcome: "dismissed" })}
			/>
		</Dock>
	);
};
