import { describe, expect, it } from "vitest";
import { splitPath } from "../src/path.ts";

describe("a file's path", () => {
	it("sets a file's name apart from its folder", () => {
		expect(splitPath("src/webhooks/retry.ts")).toEqual({
			folder: "src/webhooks/",
			name: "retry.ts",
		});
		expect(splitPath("README.md")).toEqual({ folder: "", name: "README.md" });
	});
});
