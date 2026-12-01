import type { Peer } from "@loopbacktools/client";
import { createContext, use, useEffect, useMemo, useSyncExternalStore } from "react";
import { useRoom } from "./provider.tsx";
import type { Room, RoomPart } from "./room.ts";

/**
 * Who is in a thread's room, as the tab last heard: everyone in it, the person and a waiting agent
 * among them, and whom the room admitted the tab as. No one while the room hasn't admitted the tab, or
 * while it reconnects.
 */
export interface Here {
	readonly peers: ReadonlyArray<Peer>;
	readonly you: string | undefined;
}

/** No one in the room: what the tab knows of it before an admission and after it drops. */
export const NO_ONE: Here = { peers: [], you: undefined };

/** The thread's presence as it changes, and the part it registers on the room while it is drawn. */
interface Presence {
	readonly snapshot: () => Here;
	readonly subscribe: (listener: () => void) => () => void;
	/** Registers on the room, which opens it if nothing else has, until the function it answers is called. */
	readonly join: () => () => void;
}

/**
 * The thread's presence in `room`: a part with no document, which the room hands no frame to, so a
 * thread with nothing else in the room still has a connection, and hears who comes and goes on it.
 */
const presenceIn = (room: Room): Presence => {
	const listeners = new Set<() => void>();
	let here = NO_ONE;
	/** Whom the room admitted the tab as on the connection open now, until it drops. */
	let admittedAs: string | undefined;

	const tell = () => {
		here = admittedAs === undefined ? NO_ONE : { peers: room.peers(), you: admittedAs };

		for (const listener of listeners) {
			listener();
		}
	};

	const part: RoomPart = {
		admitted: (_client, you) => {
			admittedAs = you;
			tell();
		},
		receive: () => {},
	};

	return {
		snapshot: () => here,
		subscribe: (listener) => {
			listeners.add(listener);

			return () => {
				listeners.delete(listener);
			};
		},
		join: () => {
			const stops = [
				room.onState((state) => {
					if (state.status !== "open") {
						admittedAs = undefined;
						tell();
					}
				}),
				room.on("peers", tell),
			];

			const leave = room.register(part);

			return () => {
				leave();

				for (const stop of stops) {
					stop();
				}

				admittedAs = undefined;
				tell();
			};
		},
	};
};

const unheard = () => () => {};

const noOne = () => NO_ONE;

/**
 * Who is in the room of the thread drawn around the caller (`ThreadRoom`), while `watched`: the
 * thread's presence is a part of its room from then until the caller is no longer drawn, or stops
 * watching, so the room opens for a thread no other part registers on, and closes, as it does, once
 * the last part has left. No one outside a thread's room, or while not watched.
 */
export const useThreadPresence = (watched: boolean): Here => {
	const room = useRoom();

	const presence = useMemo(
		() => (watched && room !== null ? presenceIn(room) : undefined),
		[watched, room],
	);

	useEffect(() => presence?.join(), [presence]);

	return useSyncExternalStore(presence?.subscribe ?? unheard, presence?.snapshot ?? noOne);
};

/**
 * Who is in the thread's room, as its header draws them: `null` where it draws no one, for a thread
 * only its owner sees, or a view that draws who is here itself, as a diagram's stage does.
 */
export const HereContext = createContext<Here | null>(null);

/** Who the thread's header draws as here (`HereContext`). */
export const useHere = (): Here | null => use(HereContext);
