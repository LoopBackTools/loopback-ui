import { RegistryProvider } from "@effect/atom-react";
import { createLoopbackApp, followSystemTheme } from "@loopbacktools/app";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ME, playgroundClient } from "./client.ts";
import "./styles.css";

const { client, raise } = playgroundClient();

/**
 * From the browser's console: `loopbackPlayground.raise(10)` has an agent ask something in ten
 * seconds, time to switch to another tab or app and see the notification and the tab's badge.
 */
Object.assign(window, { loopbackPlayground: { raise } });

/**
 * The app as a deployment composes it, on the in-memory client: one workspace, one person signed in.
 * `?mode=dark` or `?mode=light` pins the theme; otherwise it follows the system's.
 */
const App = createLoopbackApp({
	session: {
		useSignedIn: () => ({ name: ME.name, signOut: () => {} }),
		SignIn: () => null,
	},
	workspaces: {
		useList: () => [{ id: "playground", name: "Playground" }],
		useClient: () => client,
	},
});

const mode = new URLSearchParams(location.search).get("mode");
if (mode === "dark" || mode === "light") document.documentElement.setAttribute("data-mode", mode);
else followSystemTheme();

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element.");

createRoot(root).render(
	<StrictMode>
		<RegistryProvider>
			<App />
		</RegistryProvider>
	</StrictMode>,
);
