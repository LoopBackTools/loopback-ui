import { awaitingHuman, type Ask, type InboxState } from "@loopbacktools/client";
import { useEffect, useRef, useState } from "react";
import { headline } from "./hooks.ts";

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

/**
 * Whether this browser shows a notification when an agent asks something: the person's choice, and
 * the browser's permission, followed as it changes in the browser's settings while the page is open.
 * `blocked` is a browser that refused: only its settings can let notifications through again.
 */
export const useNotifications = () => {
	const [permission, setPermission] = useState<Permission>(permissionNow);
	const [wanted, setWanted] = useState(readNotify);
	useEffect(() => {
		if (permission === "unsupported" || navigator.permissions?.query === undefined)
			return undefined;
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
		if (permission === "unsupported") return;
		if (enabled) {
			storeNotify(false);
			setWanted(false);
			return;
		}
		const answer =
			Notification.permission === "default"
				? await Notification.requestPermission()
				: Notification.permission;
		setPermission(answer);
		if (answer !== "granted") return;
		storeNotify(true);
		setWanted(true);
	};
	return {
		supported: permission !== "unsupported",
		enabled,
		blocked: permission === "denied",
		toggle,
	};
};

/** Loopback's loop mark, drawn on a square 100 across. */
const MARK_PATHS = `<path d="M29.49 64.15A28.3 28.3 0 1 0 29.49 35.85" fill="none" stroke="#F6821F" stroke-width="15" stroke-linecap="round"/><path d="M45.08 44.85 13.9 26.85 20.49 51.44Z" fill="#F6821F" stroke="#F6821F" stroke-width="3" stroke-linejoin="round"/>`;

const svgUrl = (viewBox: number, body: string) =>
	`data:image/svg+xml,${encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewBox} ${viewBox}">${body}</svg>`,
	)}`;

/** The loop mark as an icon, for a page that has none of its own, and for notifications. */
const MARK_URL = svgUrl(100, MARK_PATHS);

/** How a count reads on the badge: the number, up to nine. */
export const badgeText = (count: number): string => (count > 9 ? "9+" : String(count));

/** The badge in SVG, over a 64-pixel icon: a black disc ringed in white, the count in it. */
const badgeSvg = (count: number) => {
	const text = badgeText(count);
	return `<circle cx="44" cy="20" r="18" fill="#0a0a0a" stroke="#ffffff" stroke-width="4"/><text x="44" y="20" text-anchor="middle" dominant-baseline="central" font-family="system-ui, -apple-system, sans-serif" font-weight="700" font-size="${text.length > 1 ? 20 : 26}" fill="#ffffff">${text}</text>`;
};

/** The loop mark with the badge, as SVG: where the page's own icon can't be drawn on. */
export const markWithBadge = (count: number): string =>
	svgUrl(64, `<g transform="scale(0.64)">${MARK_PATHS}</g>${badgeSvg(count)}`);

/**
 * The page's icon with the badge drawn on it, as a PNG every browser shows: Safari doesn't show an
 * SVG icon. `null` where the icon can't be drawn, as one from another origin can't.
 */
const drawn = async (base: string, count: number): Promise<string | null> => {
	try {
		const canvas = document.createElement("canvas");
		canvas.width = 64;
		canvas.height = 64;
		const context = canvas.getContext("2d");
		if (context === null) return null;
		const load = async (src: string) => {
			const image = new Image();
			image.src = src;
			await image.decode();
			return image;
		};
		context.drawImage(await load(base), 0, 0, 64, 64);
		context.drawImage(await load(svgUrl(64, badgeSvg(count))), 0, 0, 64, 64);
		return canvas.toDataURL("image/png");
	} catch {
		return null;
	}
};

/** The page's icon link, made if the page has none, as the deployment's own page may not. */
const iconLink = (): HTMLLinkElement => {
	const found = document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
	if (found !== null) return found;
	const made = document.createElement("link");
	made.rel = "icon";
	show(made, MARK_URL, "image/svg+xml");
	document.head.append(made);
	return made;
};

/**
 * Badges the tab's icon with how many asks await the person, and puts the page's own icon back once
 * none do, or once the inbox is gone. Changes that come quickly are drawn in order: the last wins.
 */
const useFavicon = (count: number) => {
	const base = useRef<{ readonly href: string; readonly type: string | null } | null>(null);
	const drawing = useRef(0);
	useEffect(() => {
		const link = iconLink();
		// As the page wrote it, so putting it back leaves the page as it was.
		base.current ??= {
			href: link.getAttribute("href") ?? MARK_URL,
			type: link.getAttribute("type"),
		};
		const { href, type } = base.current;
		const turn = ++drawing.current;
		if (count === 0) {
			show(link, href, type);
			return undefined;
		}
		void drawn(href, count).then((png) => {
			if (turn !== drawing.current) return;
			if (png === null) show(link, markWithBadge(count), "image/svg+xml");
			else show(link, png, "image/png");
		});
		return undefined;
	}, [count]);
	useEffect(
		() => () => {
			drawing.current++;
			const link = document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
			if (link !== null && base.current !== null) show(link, base.current.href, base.current.type);
		},
		[],
	);
};

/** Points the icon link at an image, of a type or of none. */
const show = (link: HTMLLinkElement, href: string, type: string | null) => {
	link.setAttribute("href", href);
	if (type === null) link.removeAttribute("type");
	else link.setAttribute("type", type);
};

/** Whether the person is looking elsewhere: another tab, another window, another app. */
const away = () => document.hidden || !document.hasFocus();

/**
 * A notification for an ask, or `null` where the browser won't make one from the page: Chrome on
 * Android only notifies through a service worker, and throws for any other way.
 */
const raise = (ask: Ask, open: (askId: string) => void): Notification | null => {
	try {
		const note = new Notification(ask.project ?? "Loopback", {
			body: headline(ask),
			tag: ask.id,
			icon: MARK_URL,
		});
		note.addEventListener("click", () => {
			window.focus();
			open(ask.id);
			note.close();
		});
		return note;
	} catch {
		return null;
	}
};

/**
 * Keeps the person's attention where it is needed. The tab's title counts what awaits them, and its
 * icon carries the count as a badge. A new ask raises a notification while they're looking
 * elsewhere, in another tab or another app, and clicking it opens the ask; once the ask no longer
 * waits on them, answered here or anywhere else, its notification goes.
 */
export const useAttention = (inbox: InboxState, notify: boolean, open: (askId: string) => void) => {
	const seen = useRef<Set<string> | null>(null);
	const shown = useRef(new Map<string, Notification>());
	const waiting = awaitingHuman(inbox);
	useEffect(() => {
		document.title = waiting.length === 0 ? "Loopback" : `(${waiting.length}) Loopback`;
	}, [waiting.length]);
	useFavicon(waiting.length);
	useEffect(() => {
		if (inbox.status !== "live") return;
		const ids = new Set(waiting.map((ask) => ask.id));
		for (const [id, note] of shown.current) {
			if (ids.has(id)) continue;
			note.close();
			shown.current.delete(id);
		}
		const previous = seen.current;
		seen.current = ids;
		if (previous === null || !notify || !away()) return;
		for (const ask of waiting) {
			if (previous.has(ask.id)) continue;
			const note = raise(ask, open);
			if (note !== null) shown.current.set(ask.id, note);
		}
	}, [inbox.status, waiting, notify, open]);
	useEffect(() => {
		const notes = shown.current;
		return () => {
			for (const note of notes.values()) note.close();
			notes.clear();
		};
	}, []);
};
