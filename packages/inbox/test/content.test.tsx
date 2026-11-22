import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { BlockView, Prose } from "../src/content.tsx";
import { BIDI, CODE, CODE_SHOWN, COMMAND, COMMAND_SHOWN } from "./unseen.ts";

afterEach(() => {
	cleanup();
});

const NO_TICKS = { ticked: new Set<number>(), toggle: () => {} };

/** What the person copied last. */
const clipboard = () => navigator.clipboard.readText();

describe("code an agent wrote, holding characters that draw nothing", () => {
	it("draws each in an action's command as its code point, and copies the command as it came", async () => {
		const user = userEvent.setup();
		render(<Prose text={`1. Run this:\n\n   \`\`\`\n   ${COMMAND}\n   \`\`\``} ticks={NO_TICKS} />);
		const command = screen.getByRole("figure", { name: "Command" });
		expect(command.querySelector("code")?.textContent).toBe(COMMAND_SHOWN);
		expect(within(command).getByText("U+2067")).toBeVisible();
		expect(command.textContent).not.toMatch(BIDI);
		await user.click(within(command).getByRole("button", { name: "Copy" }));
		expect(await clipboard()).toBe(COMMAND);
	});

	it("draws each in an action's message as its code point, and copies the message as it came", async () => {
		const user = userEvent.setup();
		render(<Prose text={`1. Tell Sam:\n\n   > Run ${COMMAND} now.`} ticks={NO_TICKS} />);
		const message = screen.getByRole("figure", { name: "Message" });
		expect(message.querySelector("p")?.textContent).toBe(`Run ${COMMAND_SHOWN} now.`);
		expect(message.textContent).not.toMatch(BIDI);
		await user.click(within(message).getByRole("button", { name: "Copy" }));
		expect(await clipboard()).toBe(`Run ${COMMAND} now.`);
	});

	it.each([
		["a review's", undefined],
		["a plan's", { title: "Ship it" }],
	])(
		"draws each in %s fenced code as its code point, and copies the code as it came",
		async (_, plan) => {
			const user = userEvent.setup();

			const { container } = render(
				<Prose text={`Run this:\n\n\`\`\`sh\n${COMMAND}\n\`\`\``} plan={plan} />,
			);

			expect(container.querySelector("pre code")?.textContent).toBe(COMMAND_SHOWN);
			expect(container.textContent).not.toMatch(BIDI);
			await user.click(screen.getByRole("button", { name: "Copy" }));
			expect(await clipboard()).toBe(COMMAND);
		},
	);

	it("draws each in a code block's line as its code point, and copies the code as it came", async () => {
		const user = userEvent.setup();
		render(<BlockView block={{ type: "code", code: `${CODE}\n`, filename: "src/a.ts" }} />);
		const block = screen.getByRole("figure", { name: "src/a.ts" });
		expect(block.querySelector("code")?.textContent).toBe(CODE_SHOWN);
		expect(block.textContent).not.toMatch(BIDI);
		await user.click(within(block).getByRole("button", { name: "Copy" }));
		expect(await clipboard()).toBe(`${CODE}\n`);
	});
});
