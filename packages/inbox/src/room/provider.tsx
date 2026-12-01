import type { AskRef } from "@loopbacktools/client";
import { createContext, use, useEffect, useMemo } from "react";
import type { ReactNode } from "react";
import { useClient } from "../context.tsx";
import { threadRoom } from "./room.ts";
import type { Room } from "./room.ts";

const RoomContext = createContext<Room | null>(null);

/**
 * Holds the room of the thread `thread` names (`threadRoom`) for everything drawn inside it, each
 * part of which registers on it (`useRoom`). It is drawn above every view of the thread, keyed by the
 * thread and never by its turn, so a new turn, and each view the thread moves between, keep the one
 * connection; it is let go with the thread.
 */
export function ThreadRoom({
	thread,
	children,
}: {
	readonly thread: AskRef;
	readonly children: ReactNode;
}) {
	const client = useClient();
	const { id, owner } = thread;
	const room = useMemo(() => threadRoom(client, { id, owner }), [client, id, owner]);

	useEffect(() => {
		room.hold();

		return () => room.letGo();
	}, [room]);

	return <RoomContext value={room}>{children}</RoomContext>;
}

/** The room of the thread drawn around the caller (`ThreadRoom`), or `null` outside one. */
export const useRoom = (): Room | null => use(RoomContext);
