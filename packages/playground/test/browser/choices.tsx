import { Avatar, CardPage, Options } from "@loopbacktools/app";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { NewWorkspaceDialog } from "../../../app/src/new-workspace.tsx";
import "../../src/styles.css";

/**
 * The choices on a card, for their test to measure: with a tile before a long name, and with a line under
 * it. With `?dialog`, those of the box a workspace is made in.
 */

const nothing = () => {};

const box = document.querySelector("#root");

if (box === null) {
	throw new Error("The page has no root.");
}

const sharing = [
	{
		value: "off",
		label: "Don't share",
		description: "Nothing that's asked or answered here leaves the workspace.",
	},
	{
		value: "on",
		label: "Share to help improve Loopback",
		description: "Scrubbed of secrets and encrypted.",
	},
];

const dialog = (
	<NewWorkspaceDialog
		open
		onOpenChange={nothing}
		onMade={nothing}
		create={{
			make: async () => "w3",
			choices: [
				{
					key: "sharing",
					label: "Share its questions and answers?",
					initial: "off",
					options: sharing,
				},
			],
		}}
	/>
);

const card = (
	<MemoryRouter>
		<CardPage title="Pick a workspace" description="The agent asks its questions there.">
			<Options
				legend="Workspaces"
				legendHidden
				name="workspace"
				value="w1"
				options={[
					{
						value: "w1",
						label: "Cartographers and Hydrographers of the Northern Archipelago",
						description: "4 people",
						mark: <Avatar name="Cartographers" size="sm" />,
					},
					{
						value: "w2",
						label: "Lab",
						description: "Just you",
						mark: <Avatar name="Lab" size="sm" />,
					},
				]}
				onChange={nothing}
			/>
			<Options
				legend="Share its questions and answers?"
				name="sharing"
				value="off"
				options={sharing}
				onChange={nothing}
			/>
		</CardPage>
	</MemoryRouter>
);

createRoot(box).render(location.search === "?dialog" ? dialog : card);
