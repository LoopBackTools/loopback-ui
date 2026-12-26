import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { BlockView, Prose } from "../src/content.tsx";
import {
	BIDI,
	CODE,
	CODE_COPIED,
	CODE_SHOWN,
	COMMAND,
	COMMAND_COPIED,
	COMMAND_SHOWN,
	LEFT_OUT,
} from "./unseen.ts";

afterEach(() => {
	cleanup();
});

const NO_TICKS = { ticked: new Set<number>(), toggle: () => {} };

/** What the person copied last. */
const clipboard = () => navigator.clipboard.readText();

describe("code an agent wrote, holding characters that draw nothing", () => {
	it("draws each in an action's command as its code point, and copies the command without them", async () => {
		const user = userEvent.setup();
		render(<Prose text={`1. Run this:\n\n   \`\`\`\n   ${COMMAND}\n   \`\`\``} ticks={NO_TICKS} />);
		const command = screen.getByRole("figure", { name: "Command" });
		expect(command.querySelector("code")?.textContent).toBe(COMMAND_SHOWN);
		expect(within(command).getByText("U+2067")).toBeVisible();
		expect(command.textContent).not.toMatch(BIDI);
		await user.click(within(command).getByRole("button", { name: "Copy" }));
		expect(await clipboard()).toBe(COMMAND_COPIED);
		expect(within(command).getByText(LEFT_OUT)).toBeVisible();
	});

	it("draws each in an action's message as its code point, and copies the message without them", async () => {
		const user = userEvent.setup();
		render(<Prose text={`1. Tell Sam:\n\n   > Run ${COMMAND} now.`} ticks={NO_TICKS} />);
		const message = screen.getByRole("figure", { name: "Message" });
		expect(message.querySelector("p")?.textContent).toBe(`Run ${COMMAND_SHOWN} now.`);
		expect(message.textContent).not.toMatch(BIDI);
		await user.click(within(message).getByRole("button", { name: "Copy" }));
		expect(await clipboard()).toBe(`Run ${COMMAND_COPIED} now.`);
		expect(within(message).getByText(LEFT_OUT)).toBeVisible();
	});

	it.each([
		["a review's", undefined],
		["a plan's", { title: "Ship it" }],
	])(
		"draws each in %s fenced code as its code point, and copies the code without them",
		async (_, plan) => {
			const user = userEvent.setup();

			const { container } = render(
				<Prose text={`Run this:\n\n\`\`\`sh\n${COMMAND}\n\`\`\``} plan={plan} />,
			);

			expect(container.querySelector("pre code")?.textContent).toBe(COMMAND_SHOWN);
			expect(container.textContent).not.toMatch(BIDI);
			await user.click(screen.getByRole("button", { name: "Copy" }));
			expect(await clipboard()).toBe(COMMAND_COPIED);
			expect(screen.getByText(LEFT_OUT)).toBeVisible();
		},
	);

	it("draws each in a code block's line as its code point, and copies the code without them", async () => {
		const user = userEvent.setup();
		render(<BlockView block={{ type: "code", code: `${CODE}\n`, filename: "src/a.ts" }} />);
		const block = screen.getByRole("figure", { name: "src/a.ts" });
		expect(block.querySelector("code")?.textContent).toBe(CODE_SHOWN);
		expect(block.textContent).not.toMatch(BIDI);
		await user.click(within(block).getByRole("button", { name: "Copy" }));
		expect(await clipboard()).toBe(`${CODE_COPIED}\n`);
		expect(within(block).getByText(LEFT_OUT)).toBeVisible();
	});

	it("copies code that hides nothing as it came, an emoji's joiner in it, and says nothing of it", async () => {
		const user = userEvent.setup();
		const plain = "\techo '👩‍💻 ❤️'\r\n\techo ok";
		render(<BlockView block={{ type: "code", code: plain, filename: "a.sh" }} />);
		await user.click(screen.getByRole("button", { name: "Copy" }));
		expect(await clipboard()).toBe(plain);
		expect(screen.queryByText(LEFT_OUT)).toBeNull();
	});
});

describe("an image in an agent's markdown", () => {
	it("draws a path on the inbox's own origin as its alt text, never as an image", () => {
		const { container } = render(<Prose text="![x](/api/auth/magic-link/verify?token=t)" />);
		expect(container.querySelector("img")).toBeNull();
		expect(container.querySelector("a")).toBeNull();
		expect(container.textContent).toContain("x");
	});

	it("draws an image from another origin as its alt text, never as an image", () => {
		const { container } = render(<Prose text="![x](https://e.example/a.png)" />);
		expect(container.querySelector("img")).toBeNull();
		expect(container.querySelector("a")).toBeNull();
		expect(container.textContent).toContain("x");
	});

	it("draws the alt text's unseen characters as their code points", () => {
		const { container } = render(<Prose text={`![a\u2067b](/x)`} />);
		expect(container.querySelector("img")).toBeNull();
		expect(container.textContent).toContain("U+2067");
		expect(container.textContent).not.toMatch(BIDI);
	});

	it("still draws an upload's blob image", () => {
		const { container } = render(<Prose text="![x](blob:https://inbox.example/1b2c)" />);
		expect(container.querySelector("img")?.getAttribute("src")).toBe(
			"blob:https://inbox.example/1b2c",
		);
	});

	it("still draws a data image", () => {
		const { container } = render(<Prose text="![x](data:image/png;base64,AAAA)" />);
		expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
	});

	it.each(["image/jpeg", "image/webp", "image/gif", "image/avif", "IMAGE/PNG"])(
		"draws a picture of type %s written into the words",
		(type) => {
			const { container } = render(<Prose text={`![x](data:${type};base64,AAAA)`} />);
			expect(container.querySelector("img")?.getAttribute("src")).toBe(`data:${type};base64,AAAA`);
		},
	);

	it.each([
		"data:image/svg+xml;base64,PHN2Zy8+",
		"data:image/svg+xml,%3Csvg/%3E",
		"data:image/png,AAAA",
		"data:image/pngx;base64,AAAA",
		"data:text/html;base64,AAAA",
		"data:,x",
	])("draws %s as its alt text, never as an image", (url) => {
		const { container } = render(<Prose text={`![The new page](${url})`} />);
		expect(container.querySelector("img")).toBeNull();
		expect(container.textContent?.trim()).toBe("The new page");
	});

	it.each([
		["![The new page](data:image/png;base64,AAAA)", "This image could not be loaded. The new page"],
		["![](data:image/png;base64,AAAA)", "This image could not be loaded."],
	])("says so in place of an image that can't be drawn: %s", (text, said) => {
		const { container } = render(<Prose text={text} />);
		const image = container.querySelector("img");
		expect(image).not.toBeNull();
		fireEvent.error(image ?? container);
		expect(container.querySelector("img")).toBeNull();
		expect(container.textContent?.trim()).toBe(said);
	});

	// The wrapper keeps a `blob:` or `data:` URL only on an image's `src`: a link to one stays blank.
	const MODES = {
		default: {},
		plan: { plan: { title: "A plan" } },
		live: { live: true },
		marked: { marks: [], under: () => null },
		steps: { ticks: NO_TICKS },
	} as const;

	describe.each(Object.entries(MODES))("in %s mode", (_mode, props) => {
		it.each(["data:text/html,hi", "blob:https://e.example/1"])(
			"blanks a link's href to %s",
			(url) => {
				const { container } = render(<Prose text={`- [x](${url})`} {...props} />);
				const link = container.querySelector("a");
				expect(link?.getAttribute("href")).toBe("");
			},
		);

		it("keeps an image's data source and blanks the href of the link around it", () => {
			const { container } = render(
				<Prose text="- see [![x](data:image/png;base64,AA)](data:text/html,hi)" {...props} />,
			);

			expect(container.querySelector("a")?.getAttribute("href")).toBe("");
			expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AA");
		});
	});
});
