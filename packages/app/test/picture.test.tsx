import { PICTURE_TYPES } from "@loopbacktools/client";
import { buttonTone } from "@loopbacktools/inbox";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PictureControl } from "../src/index.ts";

/**
 * Changing a workspace's or a person's picture (boards 1, 3, 5 and 6): the face, the buttons that
 * upload, change or remove it, and the line under them, with the host's upload and removal stubbed.
 */

afterEach(cleanup);

/** The line under the buttons, at a desk and on a phone, in the boards' words. */
const HINT = "JPEG, PNG, WebP, GIF, HEIC or AVIF, up to 10 MB.";
const PHONE_HINT = "Take a photo or choose one: JPEG, PNG, WebP, GIF, HEIC or AVIF, up to 10 MB.";

/** The edge's refusal of a 14 MB photo, as it words it. */
const TOO_LARGE = "That photo is 14 MB. Pictures can be up to 10 MB.";

const PICTURE = "/api/cloud/pictures/w1/workspace/AAAAAAAAAAAAAAAAAAAAAA.webp";

/** The classes of a tone, each one, so a test can say a button wears all of them. */
const classesOf = (tone: keyof typeof buttonTone) => buttonTone[tone].split(" ");

const png = () => new File([new Uint8Array([137, 80, 78, 71])], "acme.png", { type: "image/png" });

/** The host's upload and removal: each goes through, unless a test says otherwise. */
const host = () => ({
	upload: vi.fn<(file: File) => Promise<void>>(async () => {}),
	remove: vi.fn<() => Promise<void>>(async () => {}),
});

/** The file input the buttons open. */
const fileInput = (container: HTMLElement) => {
	const input = container.querySelector<HTMLInputElement>('input[type="file"]');

	if (input === null) {
		throw new Error("The control has no file input.");
	}

	return input;
};

/**
 * The row the face stands in, the part of it that holds the face (its ring while a file is held
 * over the control), and the one other part: the column of the buttons and the line under them. The
 * picker, hidden, takes no part.
 */
/**
 * The tile or circle whose letters these are: the letters sit on a fill of their own inside it, so
 * that nothing is filled behind a picture.
 */
const faceWith = (letters: string): HTMLElement => {
	const face = screen.getByText(letters).parentElement;

	if (face === null) {
		throw new Error(`"${letters}" stands in no face.`);
	}

	return face;
};

const besideFace = (face: Element) => {
	const row = face.closest(".grid");

	if (row === null) {
		throw new Error("The face stands in no row.");
	}

	const slot = [...row.children].find((part) => part.contains(face));
	const others = [...row.children].filter((part) => part !== slot && part.tagName !== "INPUT");

	expect(slot).toBeDefined();
	expect(others).toHaveLength(1);

	return { row, slot, column: others[0] };
};

describe("a workspace's picture control, with no picture", () => {
	it("names each type the core takes, in the core's order, so the hint and the core's list can't differ", () => {
		render(<PictureControl kind="workspace" name="Acme" {...host()} />);

		const hint = screen.getByText(HINT).textContent ?? "";
		const names = PICTURE_TYPES.map(({ name }) => name);
		const order = names.map((name) => hint.indexOf(name));

		expect(names.length).toBeGreaterThan(0);
		expect(order.every((at) => at >= 0)).toBe(true);
		expect(order).toEqual([...order].sort((a, b) => a - b));
	});

	it("draws the letter at 72px, Upload picture, and what a picture may be at a desk and on a phone", () => {
		const { upload, remove } = host();

		const { container } = render(
			<PictureControl kind="workspace" name="Acme" upload={upload} remove={remove} />,
		);

		const button = screen.getByRole("button", { name: "Upload picture" });
		expect(button).toHaveClass(...classesOf("secondary"), "h-[46px]");
		expect(screen.queryByRole("button", { name: "Change picture" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();

		// The tile at the boards' size: 72px, its corners 18px and its letter 32px.
		expect(container.querySelector("img")).toBeNull();
		expect(faceWith("A")).toHaveClass("size-[72px]", "rounded-[18px]", "text-[32px]");

		// The desk's line, and the phone's below 640px (Tailwind's sm), the other hidden at each.
		expect(screen.getByText(HINT).className).toBe("max-sm:hidden");
		expect(screen.getByText(PHONE_HINT).className).toBe("sm:hidden");
		expect(screen.queryByRole("alert")).toBeNull();

		// The system's picker, for images, opened by the button rather than shown.
		const input = fileInput(container);
		expect(input.accept).toBe("image/*");
		expect(input.hidden).toBe(true);
	});

	it("opens the system's picker from Upload picture, and gives the file chosen there to upload", async () => {
		const user = userEvent.setup();
		const { upload, remove } = host();

		const { container } = render(
			<PictureControl kind="workspace" name="Acme" upload={upload} remove={remove} />,
		);

		const input = fileInput(container);
		const opened = vi.spyOn(input, "click");

		await user.click(screen.getByRole("button", { name: "Upload picture" }));
		expect(opened).toHaveBeenCalledOnce();

		const file = png();
		await user.upload(input, file);

		expect(upload).toHaveBeenCalledExactlyOnceWith(file);
		expect(remove).not.toHaveBeenCalled();
	});

	it("empties the picker after each choice, so the same file can be chosen again", async () => {
		const user = userEvent.setup();
		const { upload, remove } = host();

		const { container } = render(
			<PictureControl kind="workspace" name="Acme" upload={upload} remove={remove} />,
		);

		const input = fileInput(container);
		const file = png();

		await user.upload(input, file);
		expect(input.value).toBe("");
		expect(input.files).toHaveLength(0);

		// A picker still holding the file would see no change in the same choice, and say nothing.
		await user.upload(input, file);
		expect(upload).toHaveBeenCalledTimes(2);
		expect(upload).toHaveBeenLastCalledWith(file);
	});

	it("says a refusal's message in red, in place of what a picture may be", async () => {
		const user = userEvent.setup();
		const { upload, remove } = host();
		upload.mockRejectedValueOnce(new Error(TOO_LARGE));

		const { container } = render(
			<PictureControl kind="workspace" name="Acme" upload={upload} remove={remove} />,
		);

		await user.upload(fileInput(container), png());

		const said = await screen.findByRole("alert");
		expect(said.textContent).toBe(TOO_LARGE);
		expect(said).toHaveClass("text-kumo-danger");
		expect(screen.queryByText(HINT)).toBeNull();
		expect(screen.queryByText(PHONE_HINT)).toBeNull();
		// It keeps the letter, and the button to try again.
		expect(container.querySelector("img")).toBeNull();
		expect(screen.getByRole("button", { name: "Upload picture" })).toBeEnabled();
	});

	it("takes the refusal away once another choice goes through, and says what a picture may be again", async () => {
		const user = userEvent.setup();
		const { upload, remove } = host();
		upload.mockRejectedValueOnce(new Error(TOO_LARGE));

		const { container } = render(
			<PictureControl kind="workspace" name="Acme" upload={upload} remove={remove} />,
		);

		const input = fileInput(container);

		await user.upload(input, png());
		expect(await screen.findByRole("alert")).toHaveTextContent(TOO_LARGE);

		await user.upload(input, png());
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.getByText(HINT)).toBeInTheDocument();
		expect(upload).toHaveBeenCalledTimes(2);
	});

	it("says its own words where a refusal has none", async () => {
		const user = userEvent.setup();
		const { upload, remove } = host();
		upload.mockRejectedValueOnce(new Error());

		const { container } = render(
			<PictureControl kind="workspace" name="Acme" upload={upload} remove={remove} />,
		);

		await user.upload(fileInput(container), png());

		expect((await screen.findByRole("alert")).textContent).toBe("The picture was not uploaded.");
		expect(screen.queryByText(HINT)).toBeNull();
	});
});

describe("a workspace's picture control, with a picture", () => {
	it("draws the picture in the tile, with Change picture and Remove", () => {
		const { upload, remove } = host();

		const { container } = render(
			<PictureControl
				kind="workspace"
				name="Acme"
				picture={PICTURE}
				upload={upload}
				remove={remove}
			/>,
		);

		expect(container.querySelector("img")).toHaveAttribute("src", PICTURE);
		expect(screen.queryByRole("button", { name: "Upload picture" })).toBeNull();
		expect(screen.getByRole("button", { name: "Change picture" })).toHaveClass(
			...classesOf("secondary"),
			"h-[46px]",
		);
		expect(screen.getByRole("button", { name: "Remove" })).toHaveClass(
			...classesOf("ghost"),
			"h-[46px]",
		);
		expect(screen.getByText(HINT)).toBeInTheDocument();
	});

	it("takes the picture away with Remove, through remove alone", async () => {
		const user = userEvent.setup();
		const { upload, remove } = host();

		const { container } = render(
			<PictureControl
				kind="workspace"
				name="Acme"
				picture={PICTURE}
				upload={upload}
				remove={remove}
			/>,
		);

		const opened = vi.spyOn(fileInput(container), "click");

		await user.click(screen.getByRole("button", { name: "Remove" }));

		expect(remove).toHaveBeenCalledOnce();
		expect(upload).not.toHaveBeenCalled();
		expect(opened).not.toHaveBeenCalled();
	});

	it("says a refused removal's message in place of the line, and its own words where it has none", async () => {
		const user = userEvent.setup();
		const { upload, remove } = host();

		const message =
			"Loopback couldn't remove the workspace's picture just now. Try again in a moment.";

		remove.mockRejectedValueOnce(new Error(message)).mockRejectedValueOnce(new Error());
		render(
			<PictureControl
				kind="workspace"
				name="Acme"
				picture={PICTURE}
				upload={upload}
				remove={remove}
			/>,
		);

		await user.click(screen.getByRole("button", { name: "Remove" }));
		expect((await screen.findByRole("alert")).textContent).toBe(message);
		expect(screen.queryByText(HINT)).toBeNull();

		await user.click(screen.getByRole("button", { name: "Remove" }));
		expect((await screen.findByRole("alert")).textContent).toBe("The picture was not removed.");
	});

	it("spins the button of a change under way, and lets neither be pressed until it is done", async () => {
		const user = userEvent.setup();
		const { upload, remove } = host();
		// The host's upload, started and not finished until the test says.
		const change = Promise.withResolvers<void>();
		upload.mockReturnValueOnce(change.promise);

		const { container } = render(
			<PictureControl
				kind="workspace"
				name="Acme"
				picture={PICTURE}
				upload={upload}
				remove={remove}
			/>,
		);

		await user.upload(fileInput(container), png());

		const changing = screen.getByRole("button", { name: "Change picture" });
		const removing = screen.getByRole("button", { name: "Remove" });
		expect(changing).toHaveAttribute("aria-busy", "true");
		expect(changing).toHaveAttribute("aria-disabled", "true");
		expect(removing).toBeDisabled();
		expect(removing).not.toHaveAttribute("aria-busy");

		await user.click(removing);
		expect(remove).not.toHaveBeenCalled();

		change.resolve();
		await vi.waitFor(() => expect(changing).not.toHaveAttribute("aria-busy"));
		expect(changing).toBeEnabled();
		expect(removing).toBeEnabled();
	});

	it("lets neither button be pressed while something else on the page is under way", async () => {
		const user = userEvent.setup();
		const { upload, remove } = host();

		const { container } = render(
			<PictureControl
				kind="workspace"
				name="Acme"
				picture={PICTURE}
				upload={upload}
				remove={remove}
				disabled
			/>,
		);

		const opened = vi.spyOn(fileInput(container), "click");

		expect(screen.getByRole("button", { name: "Change picture" })).toBeDisabled();
		expect(screen.getByRole("button", { name: "Remove" })).toBeDisabled();

		await user.click(screen.getByRole("button", { name: "Change picture" }));
		await user.click(screen.getByRole("button", { name: "Remove" }));
		expect(opened).not.toHaveBeenCalled();
		expect(remove).not.toHaveBeenCalled();
	});
});

describe("the picture control's layout, as the boards draw it", () => {
	it("centres a workspace's tile on its buttons and the line under them at a desk, and on its buttons on a phone", () => {
		const { upload, remove } = host();

		const { container } = render(
			<PictureControl
				kind="workspace"
				name="Acme"
				picture={PICTURE}
				upload={upload}
				remove={remove}
			/>,
		);

		const tile = container.querySelector<HTMLElement>(String.raw`.size-\[72px\]`);

		if (tile === null) {
			throw new Error("The control draws no 72px tile.");
		}

		const { row, slot, column } = besideFace(tile);

		// At a desk: one row, the tile and the column centred on each other (boards 1 and 3).
		expect(row).toHaveClass("sm:flex", "items-center");
		expect(row.className).not.toMatch(/sm:items-(?!center)/);
		expect(tile.className).not.toMatch(/(^|\s)(sm:)?self-/);
		expect(slot?.className).not.toMatch(/(^|\s)(sm:)?self-/);
		expect(column).toHaveClass("sm:flex", "sm:flex-col");
		expect(column).toContainElement(screen.getByRole("button", { name: "Change picture" }));
		expect(column).toContainElement(screen.getByRole("button", { name: "Remove" }));
		expect(column).toContainElement(screen.getByText(HINT));

		// On a phone the column gives way, so the buttons sit centred beside the tile and the line
		// runs under both (board 6).
		expect(row).toHaveClass("grid", "grid-cols-[auto_minmax(0,1fr)]");
		expect(column).toHaveClass("contents");
		expect(screen.getByText(HINT).closest("p")?.parentElement).toHaveClass("col-span-2");

		// 20px from the tile to its buttons at a desk, 16px on a phone.
		expect(row).toHaveClass("gap-x-4", "sm:gap-x-5");
	});

	it("centres a person's circle on their buttons and the line under them at a desk, 16px from the buttons", () => {
		const { upload, remove } = host();

		render(<PictureControl kind="person" name="Sam Rivera" upload={upload} remove={remove} />);

		const circle = faceWith("SR");
		const { row, slot, column } = besideFace(circle);

		// Board 5: the circle level with the middle of the button and the line, not their top.
		expect(row).toHaveClass("sm:flex", "items-center");
		expect(circle.className).not.toMatch(/(^|\s)(sm:)?self-/);
		expect(slot?.className).not.toMatch(/(^|\s)(sm:)?self-/);
		expect(column).toHaveClass("contents", "sm:flex", "sm:flex-col");
		expect(column).toContainElement(screen.getByRole("button", { name: "Upload picture" }));
		expect(column).toContainElement(screen.getByText(HINT));

		// 16px from the circle to its buttons, at a desk and on a phone alike.
		expect(row).toHaveClass("gap-x-4");
		expect(row).not.toHaveClass("sm:gap-x-5");
	});

	it("keeps a refusal where the line was, in the column beside the face", async () => {
		const user = userEvent.setup();
		const { upload, remove } = host();
		upload.mockRejectedValueOnce(new Error(TOO_LARGE));

		const { container } = render(
			<PictureControl kind="person" name="Sam Rivera" upload={upload} remove={remove} />,
		);

		await user.upload(fileInput(container), png());

		const said = await screen.findByRole("alert");
		const { column } = besideFace(faceWith("SR"));
		expect(column).toContainElement(said);
		expect(said.parentElement).toHaveClass("col-span-2");
	});
});

describe("a person's picture control", () => {
	it("draws their initials in the 56px circle, with Upload picture and the line", () => {
		const { upload, remove } = host();

		const { container } = render(
			<PictureControl kind="person" name="Sam Rivera" upload={upload} remove={remove} />,
		);

		expect(faceWith("SR")).toHaveClass("size-14", "rounded-[14px]", "text-[20px]");
		expect(container.querySelector(String.raw`.size-\[72px\]`)).toBeNull();
		expect(screen.getByRole("button", { name: "Upload picture" })).toHaveClass("h-[46px]");
		expect(screen.getByText(HINT).className).toBe("max-sm:hidden");
		expect(screen.getByText(PHONE_HINT).className).toBe("sm:hidden");
	});

	it("draws their picture filling the circle, with Change picture and Remove", async () => {
		const user = userEvent.setup();
		const { upload, remove } = host();

		const { container } = render(
			<PictureControl
				kind="person"
				name="Sam Rivera"
				picture="/api/cloud/pictures/w1/people/u1/BBBBBBBBBBBBBBBBBBBBBB.webp"
				upload={upload}
				remove={remove}
			/>,
		);

		const img = container.querySelector("img");
		expect(img).toHaveAttribute(
			"src",
			"/api/cloud/pictures/w1/people/u1/BBBBBBBBBBBBBBBBBBBBBB.webp",
		);
		expect(img?.parentElement).toHaveClass("size-14", "rounded-[14px]");

		const file = png();
		await user.upload(fileInput(container), file);
		expect(upload).toHaveBeenCalledExactlyOnceWith(file);

		await user.click(screen.getByRole("button", { name: "Remove" }));
		expect(remove).toHaveBeenCalledOnce();
	});

	it("draws the figure at 56px for someone with no name", () => {
		const { upload, remove } = host();

		const { container } = render(
			<PictureControl kind="person" name={undefined} upload={upload} remove={remove} />,
		);

		const figure = container.querySelector("svg");
		expect(figure).toHaveAttribute("width", "56");
		expect(screen.getByRole("button", { name: "Upload picture" })).toBeInTheDocument();
	});
});

describe("a picture control's edges", () => {
	it("does nothing where the picker closes with no file chosen", () => {
		const { upload, remove } = host();

		const { container } = render(
			<PictureControl kind="workspace" name="Acme" upload={upload} remove={remove} />,
		);

		fireEvent.change(fileInput(container), { target: { files: [] } });

		expect(upload).not.toHaveBeenCalled();
		expect(screen.getByRole("button", { name: "Upload picture" })).not.toHaveAttribute("aria-busy");
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.getByText(HINT)).toBeInTheDocument();
	});

	it.each([
		["a string", "nope"],
		["undefined", undefined],
		["a plain object with a message", { message: "x" }],
		["an Error with no message", new Error("")],
	])("says its own words where an upload is refused with %s", async (_what, cause) => {
		const user = userEvent.setup();
		const { upload, remove } = host();
		upload.mockRejectedValueOnce(cause);

		const { container } = render(
			<PictureControl kind="workspace" name="Acme" upload={upload} remove={remove} />,
		);

		await user.upload(fileInput(container), png());

		expect((await screen.findByRole("alert")).textContent).toBe("The picture was not uploaded.");
	});

	it.each([
		["a string", "nope"],
		["undefined", undefined],
		["a plain object with a message", { message: "x" }],
		["an Error with no message", new Error("")],
	])("says its own words where a removal is refused with %s", async (_what, cause) => {
		const user = userEvent.setup();
		const { upload, remove } = host();
		remove.mockRejectedValueOnce(cause);

		render(
			<PictureControl
				kind="workspace"
				name="Acme"
				picture={PICTURE}
				upload={upload}
				remove={remove}
			/>,
		);

		await user.click(screen.getByRole("button", { name: "Remove" }));

		expect((await screen.findByRole("alert")).textContent).toBe("The picture was not removed.");
	});

	it("describes each button by what a picture may be, and by the refusal in its place", async () => {
		const user = userEvent.setup();
		const { upload, remove } = host();
		upload.mockRejectedValueOnce(new Error(TOO_LARGE));

		const { container } = render(
			<PictureControl kind="person" name="Ada" picture={PICTURE} upload={upload} remove={remove} />,
		);

		const changing = screen.getByRole("button", { name: "Change picture" });
		const removing = screen.getByRole("button", { name: "Remove" });

		// Both spans of the line are in the page here, as no stylesheet hides either.
		for (const button of [changing, removing]) {
			expect(button).toHaveAccessibleDescription(`${HINT}${PHONE_HINT}`);
		}

		await user.upload(fileInput(container), png());
		await screen.findByRole("alert");

		for (const button of [changing, removing]) {
			expect(button).toHaveAccessibleDescription(TOO_LARGE);
		}
	});

	it("describes Upload picture by what a picture may be", () => {
		const { upload, remove } = host();

		render(<PictureControl kind="workspace" name="Acme" upload={upload} remove={remove} />);

		expect(screen.getByRole("button", { name: "Upload picture" })).toHaveAccessibleDescription(
			`${HINT}${PHONE_HINT}`,
		);
	});
});
