import { RegistryProvider } from "@effect/atom-react";
import { createLoopbackApp, followSystemTheme, type WorkspaceSummary } from "@loopbacktools/app";
import type { LoopbackApi } from "@loopbacktools/client";
import { Gear, Person } from "@phosphor-icons/react";
import { StrictMode, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { ME, playgroundClient } from "./client.ts";
import { emptyFixtures, soloFixtures } from "./fixtures.ts";
import { Account, Settings } from "./pages.tsx";
import "./styles.css";

/** A workspace in the playground: what the switcher shows, and its client. */
interface Space {
	readonly summary: WorkspaceSummary;
	readonly playground: ReturnType<typeof playgroundClient>;
}

const spaces: Space[] = [
	{ summary: { id: "playground", name: "Bison Labs", people: 4 }, playground: playgroundClient() },
	{
		summary: { id: "solo", name: "Sam's workspace", people: 1 },
		playground: playgroundClient(soloFixtures),
	},
];

/** The workspaces as the switcher shows them, each with what waits in it now. */
const read = (): readonly WorkspaceSummary[] =>
	spaces.map(({ summary, playground }) => ({ ...summary, waiting: playground.waiting() }));

let snapshot = read();
const listeners = new Set<() => void>();
const changed = () => {
	snapshot = read();
	for (const listener of listeners) listener();
};
for (const space of spaces) space.playground.onChange(changed);

const useList = () =>
	useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => snapshot,
	);

const clientOf = (workspace: string): LoopbackApi => {
	const space = spaces.find((each) => each.summary.id === workspace) ?? spaces[0];
	if (space === undefined) throw new Error("The playground has no workspaces.");
	return space.playground.client;
};

/**
 * From the browser's console: `loopbackPlayground.raise(10)` has an agent ask something in ten
 * seconds, time to switch to another tab or app and see the notification and the tab's count.
 */
Object.assign(window, { loopbackPlayground: { raise: spaces[0]?.playground.raise } });

/** The passkey prompt hosted shows, as a banner above the ask until it is answered. */
function Passkey() {
	const [shown, setShown] = useState(true);
	if (!shown) return null;
	return (
		<div className="surface-card flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl! py-3.5 pr-3.5 pl-5">
			<span className="flex min-w-60 flex-1 flex-col">
				<span className="text-[16px] font-semibold text-kumo-default">
					Sign in with a passkey next time
				</span>
				<span className="text-[15px] text-kumo-subtle">
					Save one to your password manager or this device, and skip the email link.
				</span>
			</span>
			<button
				type="button"
				onClick={() => setShown(false)}
				className="h-[38px] rounded-lg bg-kumo-brand px-3.5 text-[15px] font-semibold text-kumo-inverse"
			>
				Add a passkey
			</button>
			<button
				type="button"
				onClick={() => setShown(false)}
				className="h-[38px] rounded-lg px-3 text-[15px] font-medium text-(--loopback-ghost)"
			>
				Not now
			</button>
		</div>
	);
}

/**
 * The app as a deployment composes it, on in-memory clients: two workspaces and a way to make more,
 * hosted's settings and account pages in outline, and its passkey prompt. `?mode=dark` or
 * `?mode=light` pins the theme; otherwise it follows the system's.
 */
const App = createLoopbackApp({
	session: {
		useSignedIn: () => ({ name: ME.name, signOut: () => {} }),
		SignIn: () => null,
	},
	workspaces: {
		useList,
		useClient: clientOf,
		create: {
			make: async ({ name }) => {
				const made: Space = {
					summary: { id: `ws-${spaces.length}`, name, people: 1 },
					playground: playgroundClient(emptyFixtures),
				};
				spaces.push(made);
				made.playground.onChange(changed);
				changed();
				return made.summary.id;
			},
			choices: [
				{
					key: "sharing",
					label: "Share its questions and answers?",
					initial: "off",
					options: [
						{
							value: "off",
							label: "Don't share",
							description: "Nothing that's asked or answered here leaves the workspace.",
						},
						{
							value: "on",
							label: "Share to help improve Loopback",
							description:
								"Scrubbed of secrets and encrypted. Owners can turn it off in settings at any time.",
						},
					],
				},
			],
		},
	},
	extensions: {
		pages: [
			{ path: "/w/:workspace/settings", Page: Settings, signedIn: true, inApp: true },
			{ path: "/account", Page: Account, signedIn: true, inApp: true },
		],
		workspaceMenu: (workspace) => [
			{ label: "Members and settings", icon: Gear, to: `/w/${workspace}/settings` },
		],
		accountMenu: [{ label: "Your account", icon: Person, to: "/account" }],
		Banner: Passkey,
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
