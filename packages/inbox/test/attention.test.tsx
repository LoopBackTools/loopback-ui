import type { Ask, InboxState } from "@loopbacktools/client";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markWithBadge, useAttention, useNotifications } from "../src/attention.ts";

const ask = (id: string, question: string): Ask => ({
	kind: "question",
	prompt: { question, options: [], multiple: false },
	id,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	thread: [],
	createdAt: "2026-11-15T10:00:00.000Z",
	updatedAt: "2026-11-15T10:00:00.000Z",
});

const live = (...open: Ask[]): InboxState => ({ status: "live", open, recent: [] });

/** Notifications as a browser makes them, kept so a test can read and click them. */
class Shown {
	static made: Shown[] = [];
	readonly title: string;
	readonly options: NotificationOptions;
	closed = false;
	readonly listeners: (() => void)[] = [];
	constructor(title: string, options: NotificationOptions) {
		this.title = title;
		this.options = options;
		Shown.made.push(this);
	}
	addEventListener(_type: string, listener: () => void) {
		this.listeners.push(listener);
	}
	close() {
		this.closed = true;
	}
	static permission: NotificationPermission = "granted";
	static requestPermission = vi.fn<() => Promise<NotificationPermission>>(async () => "granted");
}

const nowhere = () => {};

function Attention({
	inbox,
	notify = true,
	open = nowhere,
}: {
	readonly inbox: InboxState;
	readonly notify?: boolean;
	readonly open?: (askId: string) => void;
}) {
	useAttention(inbox, notify, open);
	return null;
}

/** Whether the person is looking at the page. */
const looking = (yes: boolean) => vi.spyOn(document, "hasFocus").mockReturnValue(yes);

const icon = () => document.querySelector<HTMLLinkElement>('link[rel~="icon"]');

beforeEach(() => {
	Shown.made = [];
	Shown.permission = "granted";
	vi.stubGlobal("Notification", Shown);
	// jsdom draws nothing on a canvas: the badge falls back to the loop mark in SVG, as it does
	// wherever the page's own icon can't be drawn.
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
	document.head.innerHTML = '<link rel="icon" type="image/svg+xml" href="/favicon.svg" />';
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	localStorage.clear();
	document.head.innerHTML = "";
});

describe("the tab", () => {
	it("counts what awaits the person in its title, and badges its icon with the count", async () => {
		const { rerender } = render(<Attention inbox={live()} />);
		expect(document.title).toBe("Loopback");
		expect(icon()?.getAttribute("href")).toBe("/favicon.svg");

		rerender(<Attention inbox={live(ask("q1", "First?"), ask("q2", "Second?"))} />);
		expect(document.title).toBe("(2) Loopback");
		await vi.waitFor(() => expect(icon()?.getAttribute("href")).toBe(markWithBadge(2)));
		expect(decodeURIComponent(icon()?.getAttribute("href") ?? "")).toContain(">2</text>");

		rerender(<Attention inbox={live()} />);
		expect(icon()?.getAttribute("href")).toBe("/favicon.svg");
		expect(icon()?.getAttribute("type")).toBe("image/svg+xml");
	});

	it("puts the page's own icon back once the inbox is gone", async () => {
		const { unmount } = render(<Attention inbox={live(ask("q1", "First?"))} />);
		await vi.waitFor(() => expect(icon()?.getAttribute("href")).toBe(markWithBadge(1)));
		unmount();
		expect(icon()?.getAttribute("href")).toBe("/favicon.svg");
	});

	it("gives a page with no icon of its own the loop mark", async () => {
		document.head.innerHTML = "";
		render(<Attention inbox={live(ask("q1", "First?"))} />);
		await vi.waitFor(() => expect(icon()?.getAttribute("href")).toBe(markWithBadge(1)));
	});
});

describe("notifications", () => {
	it("tells a person looking elsewhere of a new ask, and opens it when they click", () => {
		looking(false);
		const open = vi.fn<(askId: string) => void>();
		const { rerender } = render(<Attention inbox={live(ask("q1", "First?"))} open={open} />);
		expect(Shown.made).toEqual([]);

		rerender(<Attention inbox={live(ask("q1", "First?"), ask("q2", "Second?"))} open={open} />);
		expect(Shown.made).toHaveLength(1);
		const [note] = Shown.made;
		expect(note?.title).toBe("billing-api");
		expect(note?.options).toMatchObject({ body: "Second?", tag: "q2" });
		for (const listener of note?.listeners ?? []) listener();
		expect(open).toHaveBeenCalledWith("q2");
		expect(note?.closed).toBe(true);
	});

	it("leaves a person looking at the inbox alone", () => {
		looking(true);
		const { rerender } = render(<Attention inbox={live()} />);
		rerender(<Attention inbox={live(ask("q1", "First?"))} />);
		expect(Shown.made).toEqual([]);
	});

	it("takes a notification away once its ask no longer waits on the person", () => {
		looking(false);
		const { rerender } = render(<Attention inbox={live()} />);
		rerender(<Attention inbox={live(ask("q1", "First?"))} />);
		expect(Shown.made[0]?.closed).toBe(false);
		rerender(<Attention inbox={live()} />);
		expect(Shown.made[0]?.closed).toBe(true);
	});

	it("keeps the inbox up where the browser won't make one from the page, as Chrome on Android won't", () => {
		looking(false);
		vi.stubGlobal(
			"Notification",
			vi.fn(function refuse() {
				throw new TypeError(
					"Illegal constructor. Use ServiceWorkerRegistration.showNotification()",
				);
			}),
		);
		const { rerender } = render(<Attention inbox={live()} />);
		expect(() => rerender(<Attention inbox={live(ask("q1", "First?"))} />)).not.toThrow();
		expect(document.title).toBe("(1) Loopback");
	});
});

describe("the choice to be notified", () => {
	it("asks the browser once, and remembers the person's choice", async () => {
		Shown.permission = "default";
		const { result } = renderHook(() => useNotifications());
		expect(result.current).toMatchObject({ supported: true, enabled: false, blocked: false });
		await act(() => result.current.toggle());
		expect(Shown.requestPermission).toHaveBeenCalledOnce();
		expect(result.current.enabled).toBe(true);
		expect(localStorage.getItem("loopback.notify")).toBe("on");
		await act(() => result.current.toggle());
		expect(result.current.enabled).toBe(false);
		expect(localStorage.getItem("loopback.notify")).toBe("off");
	});

	it("says when the browser has blocked them, and doesn't ask again", async () => {
		Shown.permission = "denied";
		const { result } = renderHook(() => useNotifications());
		expect(result.current).toMatchObject({ enabled: false, blocked: true });
		await act(() => result.current.toggle());
		expect(Shown.requestPermission).not.toHaveBeenCalled();
		expect(result.current.enabled).toBe(false);
	});

	it("offers nothing where the browser has no notifications", () => {
		vi.stubGlobal("Notification", undefined);
		const { result } = renderHook(() => useNotifications());
		expect(result.current.supported).toBe(false);
	});
});
