/**
 * For a deployment's `vite.config.ts`: in dev, React's refresh preamble from a script of the page's
 * own origin, not inline, so `vite dev` serves the page under the inbox's content security policy
 * (`INBOX_POLICY`, from `@loopbacktools/inbox/policy`), which runs no inline script. The React plugin
 * writes the preamble into `index.html` as it is, and serves the same code as a module of its own.
 * Hand it the preamble of the React plugin the page is built with:
 *
 *     import react from "@vitejs/plugin-react";
 *     import { preambleFromItsModule } from "@loopbacktools/app/vite";
 *
 *     export default defineConfig({ plugins: [react(), preambleFromItsModule(react.preambleCode)] });
 *
 * A React plugin that writes the preamble otherwise stops `vite dev` here, rather than leave a blank
 * page.
 */
export const preambleFromItsModule = (preambleCode: string) => {
	const inline = `<script type="module">${preambleCode.replace("__BASE__", "/")}</script>`;

	return {
		name: "loopback:preamble-from-its-module",
		apply: "serve",
		transformIndexHtml: {
			order: "post",
			handler: (html: string): string => {
				if (!html.includes(inline)) {
					throw new Error(
						"@loopbacktools/app/vite: index.html has no inline React refresh preamble to load from its module, and the page's policy runs no inline script; see what @vitejs/plugin-react writes now.",
					);
				}

				return html.replace(
					inline,
					`<script type="module" src="/@id/@vitejs/plugin-react/preamble"></script>`,
				);
			},
		},
	} as const;
};
