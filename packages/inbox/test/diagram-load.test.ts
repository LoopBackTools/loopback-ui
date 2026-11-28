import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
	vi.doUnmock("mermaid");
	vi.resetModules();
});

describe("loading Mermaid", () => {
	it("tries the import again after one fails, and a later call parses", async () => {
		let tries = 0;

		vi.resetModules();
		// oxlint-disable-next-line anti-slop/no-module-mocking -- the failure to stand in for is the dynamic `import("mermaid")` rejecting, which loadMermaid makes itself, so the only other way is a seam in the loader, a change to what production runs
		vi.doMock("mermaid", async (importOriginal) => {
			tries += 1;

			if (tries === 1) {
				throw new Error("Failed to fetch dynamically imported module");
			}

			return importOriginal();
		});

		const { loadMermaid, parsed } = await import("../src/diagram/mermaid.ts");

		await expect(loadMermaid()).rejects.toThrow();
		await expect(parsed("flowchart LR\n  a --> b", ({ type }) => type)).resolves.toEqual({
			ok: true,
			type: "flowchart-v2",
			value: "flowchart-v2",
		});
		expect(tries).toBe(2);
	});
});
