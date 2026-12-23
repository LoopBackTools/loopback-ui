import { vi } from "vitest";

/**
 * Stands in for the browser's word on what is on screen, which jsdom doesn't have: it says nothing until
 * a test has it `tell`, by where that test lays things out. `asked` is how often one was asked to watch.
 */
export const watching = () => {
	const watchers = new Map<IntersectionObserver, IntersectionObserverCallback>();
	const targets = new WeakMap<IntersectionObserver, Set<Element>>();
	let asked = 0;

	class Watcher implements IntersectionObserver {
		readonly root = null;
		readonly rootMargin = "0px";
		readonly scrollMargin = "0px";
		readonly thresholds = [0];

		constructor(told: IntersectionObserverCallback) {
			watchers.set(this, told);
			targets.set(this, new Set());
		}

		observe(target: Element) {
			asked += 1;
			targets.get(this)?.add(target);
		}

		unobserve(target: Element) {
			targets.get(this)?.delete(target);
		}

		disconnect() {
			watchers.delete(this);
		}

		takeRecords() {
			return [];
		}
	}

	vi.stubGlobal("IntersectionObserver", Watcher);

	return {
		asked: () => asked,
		tell: (isOnScreen: (element: Element) => boolean) => {
			for (const [watcher, told] of watchers) {
				const entries = [...(targets.get(watcher) ?? [])].map(
					(target): IntersectionObserverEntry => ({
						target,
						isIntersecting: isOnScreen(target),
						boundingClientRect: target.getBoundingClientRect(),
						intersectionRect: target.getBoundingClientRect(),
						intersectionRatio: 1,
						rootBounds: null,
						time: performance.now(),
					}),
				);

				if (entries.length > 0) {
					told(entries, watcher);
				}
			}
		},
	};
};
