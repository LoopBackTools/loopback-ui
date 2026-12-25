import {
	Action,
	ActionLink,
	Actions,
	Avatar,
	CardPage,
	Options,
	Row,
	Rows,
	Select,
} from "@loopbacktools/app";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import "../../src/styles.css";

/**
 * For their test to measure: wide buttons, on a card and off one, with short words and with an address in
 * full; at `#choices`, a card with two buttons side by side and such an address over them; and at `#picks`,
 * one with long names to pick from, and a select in a row.
 */

/** As long an address as anybody has shown us, and then some. */
const ADDRESS = "maximiliana.featherstonehaugh@correspondence.example.com";

const nothing = () => {};

const box = document.querySelector("#root");

if (box === null) {
	throw new Error("The page has no root.");
}

const choices = (
	<CardPage
		title={`Join ${ADDRESS.split("@")[0]}`}
		description={
			<>
				Open the link we sent to <strong>{ADDRESS}</strong> to sign in.
			</>
		}
	>
		<Actions>
			<Action tone="secondary" onClick={nothing}>
				Send it again
			</Action>
			<Action tone="ghost" onClick={nothing}>
				Use another email
			</Action>
		</Actions>
	</CardPage>
);

const picks = (
	<CardPage title="Pick a workspace">
		<Options
			legend="Workspaces"
			name="workspace"
			value="1"
			options={[
				{ value: "1", label: "Cartographers and Hydrographers", description: ADDRESS },
				{ value: "2", label: ADDRESS, description: "2 people" },
			]}
			onChange={nothing}
		/>
		<Rows label="People">
			<Row title="Maximiliana Featherstonehaugh" detail={ADDRESS}>
				<Select
					label="Role"
					value="1"
					options={[{ value: "1", label: "Answers everything, and invites others" }]}
					onChange={nothing}
				/>
			</Row>
		</Rows>
		<Action tone="primary" wide onClick={nothing}>
			Continue
		</Action>
	</CardPage>
);

const wide = (
	<>
		<CardPage title="What should we call you?">
			<Action tone="primary" wide onClick={nothing}>
				Continue
			</Action>
			<Action
				tone="secondary"
				wide
				icon={<Avatar name={undefined} you size="sm" />}
				onClick={nothing}
			>
				{`Switch to ${ADDRESS}`}
			</Action>
			<ActionLink tone="secondary" wide to="/">
				{`Write to ${ADDRESS}`}
			</ActionLink>
		</CardPage>
		{/* As the page for a workspace of another account has it, beside the list. */}
		<div className="flex flex-col items-center px-6">
			<div className="max-w-full">
				<Action tone="primary" wide onClick={nothing}>
					{`Switch to ${ADDRESS}`}
				</Action>
			</div>
		</div>
	</>
);

const drawn: Readonly<Record<string, ReactNode>> = { "#choices": choices, "#picks": picks };

createRoot(box).render(<MemoryRouter>{drawn[location.hash] ?? wide}</MemoryRouter>);
