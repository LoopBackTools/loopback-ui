import { Action, ActionLink, Actions, Avatar, CardPage } from "@loopbacktools/app";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import "../../src/styles.css";

/**
 * For their test to measure: wide buttons, on a card and off one, with short words and with an address in
 * full; and at `#choices`, a card with two buttons side by side and such an address over them.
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

createRoot(box).render(<MemoryRouter>{location.hash === "#choices" ? choices : wide}</MemoryRouter>);
