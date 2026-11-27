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
