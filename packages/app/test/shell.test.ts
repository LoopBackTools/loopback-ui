/// <reference types="node" />
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkHead, REQUIRED_HEAD } from "../src/shell.ts";

/** Hosted's page as it was (`apps/app/index.html`), copied as it was. */
const HOSTED = `<!doctype html>
<html lang="en" data-mode="dark">
	<head>
		<meta charset="UTF-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1.0" />
		<meta name="color-scheme" content="light dark" />
		<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
		<title>Loopback</title>
	</head>
	<body>
		<div id="root"></div>
		<script type="module" src="/src/web/main.tsx"></script>
	</body>
</html>
`;

describe("the page a deployment draws the app in", () => {
	it("needs a viewport that reaches under a phone's home indicator and resizes for its keyboard, and dark from the first paint", () => {
		expect(REQUIRED_HEAD).toEqual({
			viewport:
				"width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content",
			colorScheme: "dark",
			mode: "dark",
		});
	});

	it("says what a page's head lacks of it: hosted's, as it was", () => {
		expect(checkHead(HOSTED)).toEqual([
			"the viewport lacks viewport-fit=cover",
			"the viewport lacks interactive-widget=resizes-content",
			'color-scheme is "light dark", not "dark"',
		]);
	});

	it("finds nothing lacking in the playground's page", async () => {
		const html = await readFile(join(import.meta.dirname, "../../playground/index.html"), "utf8");
		expect(checkHead(html)).toEqual([]);
	});

	it("says so where a page has no viewport, no color-scheme, or isn't dark", () => {
		expect(checkHead('<html lang="en" data-mode="light"><head></head></html>')).toEqual([
			'<html> has data-mode="light", not "dark"',
			"there is no viewport",
			"there is no color-scheme",
		]);
	});
});
