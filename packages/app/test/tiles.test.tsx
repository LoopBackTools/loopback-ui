import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Avatar, CardPage, WorkspaceTile } from "../src/index.ts";

afterEach(cleanup);

/** The one picture a tile draws, which a test then makes load or fail. */
const imgIn = (container: HTMLElement): HTMLImageElement => {
	const img = container.querySelector("img");

	if (img === null) {
		throw new Error("no picture drawn");
	}

	return img;
};

const PICTURE = "/api/cloud/pictures/ws_1/workspace/abc.webp";

/** Everything in a tile that paints a fill: behind a loaded picture, it shows round its corners. */
const fillsIn = (container: HTMLElement): Array<Element> => [
	...container.querySelectorAll('[class*="bg-"]'),
];

describe("a workspace tile", () => {
	it("shows the first letter of its name with no picture", () => {
		const { container } = render(<WorkspaceTile name="bison labs" />);
		expect(container).toHaveTextContent("B");
		expect(container.querySelector("img")).toBeNull();
	});

	it("draws its picture over the letter, which shows until it has loaded", () => {
		const { container } = render(<WorkspaceTile name="Bison Labs" picture={PICTURE} />);
		const img = container.querySelector("img");
		expect(img).toHaveAttribute("src", PICTURE);
		expect(img).toHaveAttribute("alt", "");
		expect(container).toHaveTextContent("B");

		fireEvent.load(imgIn(container));
		expect(container).not.toHaveTextContent("B");
		expect(container.querySelector("img")).toHaveAttribute("src", PICTURE);
		expect(fillsIn(container)).toEqual([]);
	});

	it("shows the letter again, and no broken image, when the picture fails", () => {
		const { container } = render(<WorkspaceTile name="Bison Labs" size="lg" picture={PICTURE} />);
		fireEvent.error(imgIn(container));
		expect(container.querySelector("img")).toBeNull();
		expect(container).toHaveTextContent("B");
	});

	it("tries a new address after one failed", () => {
		const { container, rerender } = render(<WorkspaceTile name="Bison Labs" picture={PICTURE} />);
		fireEvent.error(imgIn(container));
		rerender(<WorkspaceTile name="Bison Labs" picture="/other.webp" />);
		expect(container.querySelector("img")).toHaveAttribute("src", "/other.webp");
	});
});

describe("a workspace tile's sizes", () => {
	it("is 72px, its corners 18px and its letter 32px, heading the workspace's settings", () => {
		const { container } = render(<WorkspaceTile name="Bison Labs" size="xl" />);
		const tile = container.firstElementChild;
		expect(tile).toHaveClass("size-[72px]", "rounded-[18px]", "text-[32px]", "leading-[38px]");
		expect(tile).not.toHaveClass("size-[52px]");
		expect(container).toHaveTextContent("B");
	});

	it("draws its picture filling it at that size too", () => {
		const { container } = render(<WorkspaceTile name="Bison Labs" size="xl" picture={PICTURE} />);
		expect(container.firstElementChild).toHaveClass("size-[72px]");
		expect(imgIn(container)).toHaveClass("size-full", "rounded-[inherit]");
	});

	it("keeps 52px for an invitation and 30px in the switcher", () => {
		expect(
			render(<WorkspaceTile name="Bison Labs" size="lg" />).container.firstElementChild,
		).toHaveClass("size-[52px]");
		cleanup();
		expect(render(<WorkspaceTile name="Bison Labs" />).container.firstElementChild).toHaveClass(
			"size-[30px]",
		);
	});
});

describe("an avatar's sizes", () => {
	it("is 56px with its initials at 20px, heading a person's account", () => {
		const { container } = render(<Avatar name="Priya Shah" size="lg" />);
		const avatar = container.firstElementChild;
		expect(avatar).toHaveClass("size-14", "rounded-full", "text-[20px]");
		expect(avatar).not.toHaveClass("text-[14px]");
		expect(container).toHaveTextContent("PS");
	});

	it("draws its picture filling it at that size too", () => {
		const { container } = render(<Avatar name="Priya Shah" size="lg" picture={PICTURE} />);
		expect(container.firstElementChild).toHaveClass("size-14");
		expect(imgIn(container)).toHaveClass("size-full", "rounded-[inherit]");
	});

	it("draws the figure at 56px where it has no name", () => {
		const { container } = render(<Avatar name={undefined} size="lg" />);
		const figure = container.querySelector("svg");
		expect(figure).toHaveAttribute("width", "56");
		expect(figure).toHaveAttribute("height", "56");
	});

	it("keeps a 32px circle with its initials at 14px picking people", () => {
		const { container } = render(<Avatar name="Priya Shah" />);
		expect(container.firstElementChild).toHaveClass("size-8", "rounded-full", "text-[14px]");
	});
});

describe("an avatar", () => {
	it("shows the initials with no picture", () => {
		const { container } = render(<Avatar name="Priya Shah" />);
		expect(container).toHaveTextContent("PS");
		expect(container.querySelector("img")).toBeNull();
	});

	it("draws its picture, the initials showing until it has loaded", () => {
		const { container } = render(<Avatar name="Priya Shah" picture={PICTURE} />);
		const img = container.querySelector("img");
		expect(img).toHaveAttribute("src", PICTURE);
		expect(container).toHaveTextContent("PS");

		fireEvent.load(imgIn(container));
		expect(container).not.toHaveTextContent("PS");
		expect(fillsIn(container)).toEqual([]);
	});

	it("shows the initials again when the picture fails", () => {
		const { container } = render(<Avatar name="Priya Shah" picture={PICTURE} />);
		fireEvent.error(imgIn(container));
		expect(container.querySelector("img")).toBeNull();
		expect(container).toHaveTextContent("PS");
	});
});

describe("a card page with its mark in line", () => {
	it("sets the mark and the title in one row", () => {
		render(
			<CardPage mark={<span data-testid="mark">B</span>} markInline title="Join Bison Labs" />,
		);
		const row = screen.getByRole("heading", { level: 1 }).parentElement;
		expect(row).toContainElement(screen.getByTestId("mark"));
		expect(row).toHaveClass("flex", "items-center");
	});

	it("keeps a mark above the title unless told to set it in line", () => {
		render(<CardPage mark={<span data-testid="mark">B</span>} title="Pick a workspace" />);
		const heading = screen.getByRole("heading", { level: 1 });
		expect(heading.parentElement).not.toHaveClass("items-center");
		expect(screen.getByTestId("mark").nextElementSibling).toBe(heading);
	});
});
