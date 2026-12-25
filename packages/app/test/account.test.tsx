import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountPage } from "../src/index.ts";

/**
 * The person's account page, as every deployment draws it (board 5): hosted's, with every port and
 * its own sections after; self-host's, with a picture and nothing else to change.
 */

afterEach(cleanup);

/** What "You" says on hosted, where a person's workspaces are who sees them. */
const HOSTED_ABOUT =
	"Your name and picture show on what you answer, and to everyone in your workspaces.";

/** What "You" says on self-host, where everyone using it sees them. */
const SELF_HOST_ABOUT =
	"Your name and picture show on what you answer, and to everyone who uses this Loopback.";

const ADA = { name: "Ada Lovelace", email: "ada@example.com" };

const png = () => new File([new Uint8Array([137, 80, 78, 71])], "ada.png", { type: "image/png" });

/** A deployment's ports: each goes through, unless a test says otherwise. */
const ports = () => ({
	picture: {
		upload: vi.fn<(file: File) => Promise<void>>(async () => {}),
		remove: vi.fn<() => Promise<void>>(async () => {}),
	},
	rename: vi.fn<(name: string) => Promise<void>>(async () => {}),
	changeEmail: vi.fn<(to: string) => Promise<string>>(
		async (to) =>
			`Approve the change from the email we sent to ada@example.com. Then confirm ${to}.`,
	),
	reread: vi.fn<() => Promise<void>>(async () => {}),
});

/** Asks for a change of address that is refused, and gives back what the deployment draws with it. */
const sendRefused = async () => {
	await userEvent.type(screen.getByLabelText("Email"), "ada@lovelace.dev");
	await userEvent.click(screen.getByRole("button", { name: "Send link" }));

	return screen.findByRole("link", { name: "Get help" });
};

/** What a deployment draws with a name that's too long, and with nothing else. */
const tooLong = (cause: unknown) =>
	cause instanceof Error && cause.message === "Too long." ? <span>At most 64.</span> : null;

const draw = (props: ComponentProps<typeof AccountPage>) =>
	render(
		<MemoryRouter>
			<AccountPage {...props} />
		</MemoryRouter>,
	);

/** The "You" section. */
const you = () => {
	const section = screen.getByRole("heading", { level: 2, name: "You" }).closest("section");

	if (section === null) {
		throw new Error("You has no section.");
	}

	return section;
};

/** The rows' labels in "You", in the order they're drawn. */
const rowsOf = (section: HTMLElement) =>
	[...section.querySelectorAll("label, [role=group] > span")].map((label) => label.textContent);

/** What the Picture row draws for a person with no picture: their initials, or the figure. */
const faceOf = () => {
	const group = screen.getByRole("group", { name: "Picture" });
	const figure = group.querySelector("svg[width='56']");

	return { figure, initials: within(group).queryByText(/^[A-Z]{1,2}$/)?.textContent };
};

/** The file input the picture's buttons open. */
const fileInput = (container: HTMLElement) => {
	const input = container.querySelector<HTMLInputElement>('input[type="file"]');

	if (input === null) {
		throw new Error("The page has no file input.");
	}

	return input;
};

describe("hosted's account page, every port given", () => {
	it("heads it with who is signed in, says who sees them, and draws Picture, Name and Email in that order", () => {
		const { container } = draw({
			person: ADA,
			...ports(),
			children: <section aria-label="Passkeys" />,
			footer: <p>Terms and privacy</p>,
		});

		expect(screen.getByRole("heading", { level: 1, name: "Your account" })).toBeInTheDocument();
		expect(screen.getByText("Signed in as ada@example.com.")).toBeInTheDocument();
		expect(within(you()).getByText(HOSTED_ABOUT)).toBeInTheDocument();
		expect(rowsOf(you())).toStrictEqual(["Picture", "Name", "Email"]);
		expect(faceOf()).toStrictEqual({ figure: null, initials: "AL" });
		expect(screen.getByRole("link", { name: "Back to the inbox" })).toHaveAttribute("href", "/");

		// Its own sections come after "You", and its footer after them.
		const passkeys = screen.getByRole("region", { name: "Passkeys" });
		const footer = screen.getByText("Terms and privacy");
		expect(you().compareDocumentPosition(passkeys) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(
			passkeys.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		expect(footer.parentElement).toHaveClass("pt-6");
		expect(container.querySelector("[role=status]")).toBeNull();
	});

	it("renames them with Save, up to the longest a name may be, and says it's saved", async () => {
		const port = ports();
		draw({ person: ADA, ...port, nameMax: 64 });
		const name = screen.getByLabelText("Name");
		const save = screen.getByRole("button", { name: "Save" });

		expect(name).toHaveAttribute("maxLength", "64");
		expect(name).not.toHaveAttribute("readOnly");
		expect(save).toBeDisabled();
		await userEvent.clear(name);
		await userEvent.type(name, "  Ada King ");
		await userEvent.click(save);

		expect(port.rename).toHaveBeenCalledExactlyOnceWith("Ada King");
		expect(await screen.findByText("Saved.")).toBeInTheDocument();
	});

	it("changes their email with Change, Send link and the words the port gives back, and Cancel goes back", async () => {
		const port = ports();
		draw({ person: ADA, ...port });

		await userEvent.click(screen.getByRole("button", { name: "Change" }));
		const field = screen.getByLabelText("Email");
		expect(field).toHaveFocus();
		expect(screen.getByRole("button", { name: "Send link" })).toBeDisabled();
		await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
		expect(screen.getByLabelText("Email")).toHaveValue("ada@example.com");
		expect(screen.getByLabelText("Email")).toHaveAttribute("readOnly");
		expect(port.changeEmail).not.toHaveBeenCalled();

		await userEvent.click(screen.getByRole("button", { name: "Change" }));
		await userEvent.type(screen.getByLabelText("Email"), " ada@lovelace.dev ");
		await userEvent.click(screen.getByRole("button", { name: "Send link" }));

		expect(port.changeEmail).toHaveBeenCalledExactlyOnceWith("ada@lovelace.dev");
		expect(
			await screen.findByText(
				"Approve the change from the email we sent to ada@example.com. Then confirm ada@lovelace.dev.",
			),
		).toBeInTheDocument();
		expect(screen.getByLabelText("Email")).toHaveValue("ada@example.com");
	});

	it("holds every row's buttons while a rename is under way", async () => {
		const port = ports();
		const renaming = Promise.withResolvers<void>();
		port.rename.mockReturnValueOnce(renaming.promise);
		draw({ person: ADA, ...port });

		await userEvent.type(screen.getByLabelText("Name"), " King");
		await userEvent.click(screen.getByRole("button", { name: "Save" }));

		expect(screen.getByRole("button", { name: "Upload picture" })).toBeDisabled();
		expect(screen.getByRole("button", { name: "Change" })).toBeDisabled();
		renaming.resolve();
		expect(await screen.findByText("Saved.")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Upload picture" })).toBeEnabled();
		expect(screen.getByRole("button", { name: "Change" })).toBeEnabled();
	});

	it("says what a refused rename was refused with, or that it didn't go through", async () => {
		const port = ports();
		port.rename.mockRejectedValueOnce(new Error("Names can be up to 64 characters."));
		port.rename.mockRejectedValueOnce({});
		draw({ person: ADA, ...port });

		await userEvent.type(screen.getByLabelText("Name"), " King");
		await userEvent.click(screen.getByRole("button", { name: "Save" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("Names can be up to 64 characters.");

		await userEvent.click(screen.getByRole("button", { name: "Save" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("That did not go through.");
		expect(screen.queryByText("Saved.")).toBeNull();
	});

	it("says that Loopback wasn't reached where a rename met no answer, not what the browser says", async () => {
		const port = ports();
		port.rename.mockRejectedValueOnce(new TypeError("Failed to fetch"));
		draw({ person: ADA, ...port });
		await userEvent.type(screen.getByLabelText("Name"), " King");
		await userEvent.click(screen.getByRole("button", { name: "Save" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			/^That did not go through\. Loopback couldn't be reached\.$/,
		);
	});

	it("says what a refused email change was refused with, or that it didn't go through, and never what to do next", async () => {
		const port = ports();
		port.changeEmail.mockRejectedValueOnce(new Error("That address is someone else's."));
		port.changeEmail.mockRejectedValueOnce({});
		draw({ person: ADA, ...port });

		await userEvent.click(screen.getByRole("button", { name: "Change" }));
		await userEvent.type(screen.getByLabelText("Email"), "ada@lovelace.dev");
		await userEvent.click(screen.getByRole("button", { name: "Send link" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("That address is someone else's.");

		await userEvent.click(screen.getByRole("button", { name: "Send link" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("That did not go through.");
		expect(port.changeEmail).toHaveBeenCalledTimes(2);
		expect(screen.queryByText(/Approve the change/)).toBeNull();
		expect(screen.getByLabelText("Email")).toHaveValue("ada@lovelace.dev");
	});

	it("draws what the deployment gives with a refused change, from the very error, for as long as it says it", async () => {
		const port = ports();
		const taken = new Error("That address is someone else's.");
		const refused = vi.fn<(cause: unknown) => ReactNode>(() => <a href="/help">Get help</a>);
		port.changeEmail.mockRejectedValue(taken);
		draw({ person: ADA, ...port, refused });
		expect(refused).not.toHaveBeenCalled();

		await userEvent.click(screen.getByRole("button", { name: "Change" }));
		const help = await sendRefused();
		expect(refused.mock.lastCall?.[0]).toBe(taken);
		expect(screen.getByRole("alert").nextElementSibling).toBe(help);

		// Cancel drops the change, and what was said of it.
		await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.queryByRole("link", { name: "Get help" })).toBeNull();

		// So does the next change, from the press on, and one that goes through brings neither back.
		await userEvent.click(screen.getByRole("button", { name: "Change" }));
		await sendRefused();
		const sending = Promise.withResolvers<string>();
		port.changeEmail.mockReturnValueOnce(sending.promise);
		await userEvent.click(screen.getByRole("button", { name: "Send link" }));
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.queryByRole("link", { name: "Get help" })).toBeNull();
		sending.resolve("Check your email.");
		expect(await screen.findByText("Check your email.")).toBeInTheDocument();
		expect(screen.queryByRole("link", { name: "Get help" })).toBeNull();
	});

	it("draws it with a refused rename too, and nothing where the deployment has nothing for that error", async () => {
		const port = ports();
		port.rename.mockRejectedValueOnce(new Error("Too long."));
		port.rename.mockRejectedValueOnce(new Error("Not now."));
		draw({ person: ADA, ...port, refused: tooLong });
		await userEvent.type(screen.getByLabelText("Name"), " King");
		await userEvent.click(screen.getByRole("button", { name: "Save" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("Too long.");
		expect(screen.getByText("At most 64.")).toBeInTheDocument();

		await userEvent.click(screen.getByRole("button", { name: "Save" }));
		expect(await screen.findByText("Not now.")).toBeInTheDocument();
		expect(screen.queryByText("At most 64.")).toBeNull();
	});

	it("reads the person again once a picture has gone through, so the page and the menu draw it", async () => {
		const port = ports();
		const uploading = Promise.withResolvers<void>();
		port.picture.upload.mockReturnValueOnce(uploading.promise);
		const { container } = draw({ person: ADA, ...port });
		const file = png();

		await userEvent.upload(fileInput(container), file);
		expect(port.picture.upload).toHaveBeenCalledExactlyOnceWith(file);
		expect(screen.getByRole("button", { name: "Change" })).toBeDisabled();
		expect(port.reread).not.toHaveBeenCalled();

		uploading.resolve();
		await vi.waitFor(() => expect(port.reread).toHaveBeenCalledOnce());
		await vi.waitFor(() => expect(screen.getByRole("button", { name: "Change" })).toBeEnabled());
	});
});

describe("self-host's account page, a picture its one change", () => {
	it("says who uses this Loopback sees them, and draws Picture alone, with the figure, for a person with no name", () => {
		const { picture } = ports();
		draw({ person: {}, picture, about: SELF_HOST_ABOUT });

		expect(screen.getByRole("heading", { level: 1, name: "Your account" })).toBeInTheDocument();
		expect(screen.queryByText(/Signed in as/)).toBeNull();
		expect(within(you()).getByText(SELF_HOST_ABOUT)).toBeInTheDocument();
		expect(screen.queryByText(HOSTED_ABOUT)).toBeNull();
		expect(rowsOf(you())).toStrictEqual(["Picture"]);
		expect(faceOf().figure).not.toBeNull();
		expect(faceOf().initials).toBeUndefined();
		expect(screen.queryByLabelText("Name")).toBeNull();
		expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
		expect(screen.queryByLabelText("Email")).toBeNull();
		expect(you().nextElementSibling).toBeNull();
	});

	it("draws no Name row, and the figure, for a person with no name, even with a port to rename them", () => {
		draw({ person: { email: "ada@example.com" }, ...ports() });

		expect(rowsOf(you())).toStrictEqual(["Picture", "Email"]);
		expect(faceOf().figure).not.toBeNull();
		expect(faceOf().initials).toBeUndefined();
		expect(screen.queryByLabelText("Name")).toBeNull();
		expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
	});

	it("lines the Picture label up with the face by alignment at a desk, with no hand-tuned padding (R13)", () => {
		draw({ person: ADA, ...ports() });

		const label = screen.getByRole("group", { name: "Picture" }).querySelector("span");
		const classes = (label?.className ?? "").split(/\s+/);

		expect(classes).toContain("md:self-center");
		expect(classes).toContain("w-full");
		expect(classes.filter((name) => /^(md:)?p[tby]?-/.test(name))).toStrictEqual([]);
	});

	it("draws a name and an email it can't change, with no Save or Change, where no port changes them", () => {
		draw({ person: ADA });

		expect(screen.getByText("Signed in as ada@example.com.")).toBeInTheDocument();
		expect(rowsOf(you())).toStrictEqual(["Name", "Email"]);
		expect(screen.getByLabelText("Name")).toHaveValue("Ada Lovelace");
		expect(screen.getByLabelText("Name")).toHaveAttribute("readOnly");
		expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
		expect(screen.getByLabelText("Email")).toHaveValue("ada@example.com");
		expect(screen.getByLabelText("Email")).toHaveAttribute("readOnly");
		expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
	});
});

describe("before and without a picture", () => {
	it("draws no Email row, and no Change, for a person with no email, even with a port to change it", () => {
		draw({ person: { name: "Ada Lovelace" }, ...ports() });

		expect(rowsOf(you())).toStrictEqual(["Picture", "Name"]);
		expect(screen.queryByLabelText("Email")).toBeNull();
		expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
	});

	it("draws no Picture row with no picture port", () => {
		const { rename } = ports();
		draw({ person: ADA, rename });

		expect(screen.queryByRole("group", { name: "Picture" })).toBeNull();
		expect(rowsOf(you())).toStrictEqual(["Name", "Email"]);
	});

	it("draws a loader, and no section, until it knows who the person is; the footer stays", () => {
		draw({
			person: undefined,
			...ports(),
			children: <section aria-label="Passkeys" />,
			footer: <p>Terms and privacy</p>,
		});

		expect(screen.getByRole("status")).toBeInTheDocument();
		expect(screen.queryByRole("heading", { level: 2, name: "You" })).toBeNull();
		expect(screen.queryByRole("region", { name: "Passkeys" })).toBeNull();
		expect(screen.queryByText(/Signed in as/)).toBeNull();
		expect(screen.getByText("Terms and privacy")).toBeInTheDocument();
	});
});
