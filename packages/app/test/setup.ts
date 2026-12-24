import "@testing-library/jest-dom/vitest";

// Kumo's tabs measure where their indicator goes; jsdom has no layout to observe.
globalThis.ResizeObserver ??= class {
	observe() {}
	unobserve() {}
	disconnect() {}
};

// Nor a screen: the inbox watches what of an ask has been on it, and is told of nothing here.
globalThis.IntersectionObserver ??= class {
	readonly root = null;
	readonly rootMargin = "";
	readonly scrollMargin = "";
	readonly thresholds = [];
	observe() {}
	unobserve() {}
	disconnect() {}
	takeRecords() {
		return [];
	}
};

// Nor can it scroll, which Kumo's tabs do to bring the picked one into view.
if (!("scrollIntoView" in Element.prototype)) {
	Object.defineProperty(Element.prototype, "scrollIntoView", { value: () => {} });
}
