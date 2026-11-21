import { expect, it } from "vitest";
import { preambleFromItsModule } from "../vite.ts";

const PREAMBLE = 'import { injectIntoGlobalHook } from "__BASE__@react-refresh";';

it("loads React's refresh preamble from its module in dev, as no inline script runs under the policy", () => {
	const plugin = preambleFromItsModule(PREAMBLE);
	const page = `<head><script type="module">${PREAMBLE.replace("__BASE__", "/")}</script></head>`;
	expect(plugin.apply).toBe("serve");
	expect(plugin.transformIndexHtml.handler(page)).toBe(
		'<head><script type="module" src="/@id/@vitejs/plugin-react/preamble"></script></head>',
	);
	expect(() => plugin.transformIndexHtml.handler("<head></head>")).toThrow(
		/no inline React refresh preamble/,
	);
});
