import { Action, ActionLink, Avatar, CardPage } from "@loopbacktools/app";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import "../../src/styles.css";

/** Wide buttons, on a card and off one, for their test to measure: short words, and an address in full. */

/** As long an address as anybody has shown us, and then some. */
const ADDRESS = "maximiliana.featherstonehaugh@correspondence.example.com";

const nothing = () => {};

const box = document.querySelector("#root");

if (box === null) {
	throw new Error("The page has no root.");
}

createRoot(box).render(
	<MemoryRouter>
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
	</MemoryRouter>,
);
