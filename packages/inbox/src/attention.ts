import type { Ask, AskRef, InboxState } from "@loopbacktools/client";
import { useEffect, useRef, useState } from "react";
import { askKey, headline, needsMe, refOf } from "./asks.ts";
import { useNow } from "./hooks.ts";
import { markedText } from "./unseen.tsx";

const NOTIFY_KEY = "loopback.notify";

const readNotify = () => {
	try {
		return localStorage.getItem(NOTIFY_KEY) === "on";
	} catch {
		return false;
	}
};

const storeNotify = (on: boolean) => {
	try {
		localStorage.setItem(NOTIFY_KEY, on ? "on" : "off");
	} catch {
		// Remembered for this tab only.
	}
};

/** Where this browser stands on notifications: as it says, or that it has none to give. */
type Permission = NotificationPermission | "unsupported";

const permissionNow = (): Permission =>
	typeof Notification === "undefined" ? "unsupported" : Notification.permission;

/** Where the page stands on notifications: the browser's permission and the person's choice. */
interface Standing {
	readonly permission: Permission;
	readonly wanted: boolean;
}

/** Every caller of `useNotifications` on the page, each told of a choice any of them made. */
const callers = new Set<(standing: Standing) => void>();

/** Tells every caller where the page now stands. */
const tell = (standing: Standing) => {
	for (const caller of callers) {
		caller(standing);
	}
};

/**
 * Whether this browser shows a notification when an agent asks something: the person's choice, and
 * the browser's permission, followed as it changes in the browser's settings while the page is open.
 * `blocked` is a browser that refused: only its settings can let notifications through again. A
 * choice made through one caller, the header's bell or a host's own button, reaches every other on
 * the page at once, the bell and what it notifies with among them.
 */
export const useNotifications = () => {
	const [permission, setPermission] = useState<Permission>(permissionNow);
	const [wanted, setWanted] = useState(readNotify);
	useEffect(() => {
		const told = (standing: Standing) => {
			setPermission(standing.permission);
			setWanted(standing.wanted);
		};

		callers.add(told);

		return () => {
			callers.delete(told);
		};
	}, []);
	useEffect(() => {
		if (permission === "unsupported" || navigator.permissions?.query === undefined) {
			return undefined;
		}

		let status: PermissionStatus | undefined;
		const changed = () => setPermission(permissionNow());
		void navigator.permissions
			.query({ name: "notifications" })
			.then((found) => {
				status = found;
				found.addEventListener("change", changed);
			})
			.catch(() => {
				// A browser that can't be asked is read again on the next toggle.
			});

		return () => status?.removeEventListener("change", changed);
	}, [permission]);
	const enabled = wanted && permission === "granted";

	const toggle = async () => {
		if (permission === "unsupported") {
			return;
		}

		if (enabled) {
			storeNotify(false);
			tell({ permission, wanted: false });

			return;
		}

		const answer =
			Notification.permission === "default"
				? await Notification.requestPermission()
				: Notification.permission;

		if (answer !== "granted") {
			tell({ permission: answer, wanted });

			return;
		}

		storeNotify(true);
		tell({ permission: answer, wanted: true });
	};

	return {
		supported: permission !== "unsupported",
		enabled,
		blocked: permission === "denied",
		toggle,
	};
};

/** Loopback's loop mark, as a notification's icon. */
const MARK_URL = `data:image/svg+xml,${encodeURIComponent(
	`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M29.49 64.15A28.3 28.3 0 1 0 29.49 35.85" fill="none" stroke="#F6821F" stroke-width="15" stroke-linecap="round"/><path d="M45.08 44.85 13.9 26.85 20.49 51.44Z" fill="#F6821F" stroke="#F6821F" stroke-width="3" stroke-linejoin="round"/></svg>`,
)}`;

/** Whether the person is looking elsewhere: another tab, another window, another app. */
const away = () => document.hidden || !document.hasFocus();

/**
 * A notification for an ask, or `null` where the browser won't make one from the page: Chrome on
 * Android only notifies through a service worker, and throws for any other way. The system draws it
 * as plain text, so each character of its project or title that draws nothing is written as its code
 * point (`markedText`).
 */
const raise = (ask: Ask, open: (ask: AskRef) => void): Notification | null => {
	try {
		const note = new Notification(markedText(ask.project ?? "Loopback"), {
			body: markedText(headline(ask)),
			tag: askKey(ask),
			icon: MARK_URL,
		});

		note.addEventListener("click", () => {
			window.focus();
			open(refOf(ask));
			note.close();
		});

		return note;
	} catch {
		return null;
	}
};

/**
 * Keeps the person's attention where it is needed. The tab's title counts what needs them, as Your
 * turn lists it: no snoozed ask. The page's icon is the deployment's, left alone, as a count drawn on
 * a tab's icon is too small to read. A new ask raises a notification while they're looking
 * elsewhere, in another tab or another app, and clicking it opens the ask; once the ask no longer
 * needs them, answered here or anywhere else, its notification goes. A snoozed ask counts and
 * notifies the moment it wakes (`useNow`).
 */
export const useAttention = (inbox: InboxState, notify: boolean, open: (ask: AskRef) => void) => {
	const seen = useRef<Set<string> | null>(null);
	const shown = useRef(new Map<string, Notification>());
	// Ticking the moment a snoozed ask wakes, so the title counts it and its notification is raised
	// then, whatever the inbox drawn beside it watches: with its Mine filter, only the person's own.
	const now = useNow(inbox.open);
	const waiting = inbox.open.filter((ask) => needsMe(ask, now));
	useEffect(() => {
		document.title = waiting.length === 0 ? "Loopback" : `(${waiting.length}) Loopback`;
	}, [waiting.length]);
	useEffect(() => {
		if (inbox.status !== "live") {
			return;
		}

		const keys = new Set(waiting.map(askKey));

		for (const [key, note] of shown.current) {
			if (keys.has(key)) {
				continue;
			}

			note.close();
			shown.current.delete(key);
		}

		const previous = seen.current;
		seen.current = keys;

		if (previous === null || !notify || !away()) {
			return;
		}

		for (const ask of waiting) {
			if (previous.has(askKey(ask))) {
				continue;
			}

			const note = raise(ask, open);

			if (note !== null) {
				shown.current.set(askKey(ask), note);
			}
		}
	}, [inbox.status, waiting, notify, open]);
	useEffect(() => {
		const notes = shown.current;

		return () => {
			for (const note of notes.values()) {
				note.close();
			}

			notes.clear();
		};
	}, []);
};
