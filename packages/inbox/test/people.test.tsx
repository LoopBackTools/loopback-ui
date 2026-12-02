import { make } from "@loopbacktools/client";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { InboxProvider } from "../src/context.tsx";
import type { PictureOf } from "../src/context.tsx";
import { Avatar } from "../src/people.tsx";

afterEach(cleanup);

const SAM = { id: "sam", name: "Sam Rivera" };

/** Sam's avatar beside what they wrote, where the host knows their picture or doesn't. */
const avatar = (pictureOf: PictureOf): HTMLElement => {
	const { container } = render(
		<InboxProvider
			client={make({ baseUrl: "http://loopback.test", token: "token" })}
			pictureOf={pictureOf}
		>
			<Avatar actor={SAM} me="ada" />
		</InboxProvider>,
	);

	const drawn = container.firstElementChild;

	// oxlint-disable-next-line @nkzw/no-instanceof -- the avatar is an element of this page's own
	if (!(drawn instanceof HTMLElement)) {
		throw new Error("No avatar was drawn.");
	}

	return drawn;
};

/** Everything in an avatar that paints a fill. */
const fills = (drawn: HTMLElement) => drawn.querySelectorAll('[class*="bg-"]').length;

describe("a person beside what they wrote", () => {
	it("is square, with the line inside its edge over their initials", () => {
		const drawn = avatar(() => undefined);
		expect(drawn).toHaveClass("rounded-lg");
		expect(drawn).not.toHaveClass("rounded-full");
		expect(drawn).toHaveTextContent("SR");
		expect(fills(drawn)).toBe(1);
		expect(drawn.lastElementChild).toHaveClass("absolute", "inset-0", "pointer-events-none");
	});

	it("has their picture with its corners, the line over it and no fill behind it", () => {
		const drawn = avatar(() => "https://pictures.test/sam.webp");
		const picture = drawn.querySelector("img");
		expect(picture).toHaveClass("size-full", "rounded-[inherit]");
		expect([drawn.className.includes("bg-"), fills(drawn)]).toEqual([false, 0]);
		expect(drawn.lastElementChild).toHaveClass("absolute", "inset-0", "pointer-events-none");
	});

	it("gives way to their initials where the picture fails to load", () => {
		const drawn = avatar(() => "https://pictures.test/sam.webp");
		const picture = drawn.querySelector("img");

		if (picture === null) {
			throw new Error("No picture was drawn.");
		}

		fireEvent.error(picture);
		expect(drawn).toHaveTextContent("SR");
		expect(fills(drawn)).toBe(1);
	});
});
