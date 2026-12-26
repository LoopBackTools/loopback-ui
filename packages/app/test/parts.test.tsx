import { buttonTone } from "@loopbacktools/inbox";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	Action,
	ActionLink,
	Actions,
	CardPage,
	Field,
	Line,
	Notice,
	Options,
	Page,
	Row,
	Rows,
	Section,
	Select,
	Switch,
	WorkspaceTile,
} from "../src/index.ts";
import { CopyBox } from "../src/page.tsx";

afterEach(cleanup);

/** The classes of a tone, each one, so a test can say an element wears all of them. */
const classesOf = (tone: keyof typeof buttonTone) => buttonTone[tone].split(" ");

/** An inbox: its list's heading, a notice above the ask, and the ask that is open. `then` runs once it was answered. */
function Answered({ gone = false, then }: { readonly gone?: boolean; readonly then?: () => void }) {
	const [isGone, setGone] = useState(false);

	useEffect(() => {
		if (isGone) {
			then?.();
		}
	}, [isGone, then]);

	return (
		<>
			<h1>Inbox</h1>
			{gone || isGone ? null : (
				<Notice title="Sign in with a passkey next time">
					<Action tone="ghost" size="sm" onClick={() => setGone(true)}>
						Not now
					</Action>
				</Notice>
			)}
			<h2>Which database?</h2>
			<button type="button">Postgres</button>
		</>
	);
}

/** Until the page has been drawn once more. */
const drawnAgain = () =>
	new Promise<void>((done) => {
		requestAnimationFrame(() => done());
	});

describe("a card page", () => {
	it("heads the page with its title, under the loop's mark unless it has its own", () => {
		const { container } = render(
			<CardPage
				title="Check your email"
				description={
					<>
						Open the link we sent to <strong>sam@bisonlabs.dev</strong>.
					</>
				}
			>
				<Action tone="primary" wide>
					Send it again
				</Action>
			</CardPage>,
		);

		expect(screen.getByRole("main")).toBeInTheDocument();
		expect(screen.getByRole("heading", { level: 1, name: "Check your email" })).toBeInTheDocument();
		expect(screen.getByText("sam@bisonlabs.dev").tagName).toBe("STRONG");
		expect(container.querySelector("svg[viewBox='2 4 86 72']")).not.toBeNull();
	});

	it("takes the page's own mark in place of the loop's", () => {
		const { container } = render(<CardPage mark={<span>B</span>} title="Join Bison Labs" />);
		expect(screen.getByText("B")).toBeInTheDocument();
		expect(container.querySelector("svg[viewBox='2 4 86 72']")).toBeNull();
	});
});

describe("buttons", () => {
	it("draw a page's button in the colours the dock draws its move of the same kind", () => {
		render(
			<>
				<Action tone="primary">Connect</Action>
				<Action tone="secondary">Cancel</Action>
				<Action tone="ghost">Not now</Action>
				<Action tone="danger">Delete workspace</Action>
			</>,
		);
		expect(screen.getByRole("button", { name: "Connect" })).toHaveClass(...classesOf("primary"));
		expect(screen.getByRole("button", { name: "Cancel" })).toHaveClass(...classesOf("secondary"));
		expect(screen.getByRole("button", { name: "Not now" })).toHaveClass(...classesOf("ghost"));
		expect(screen.getByRole("button", { name: "Delete workspace" })).toHaveClass(
			...classesOf("danger"),
		);
	});

	it("can't be pressed again while what it started is under way, and keeps the focus", async () => {
		const pressed = vi.fn<() => void>();
		const submitted = vi.fn<() => void>();
		const user = userEvent.setup();
		render(
			<form onSubmit={submitted}>
				<Field label="Email" />
				<Action tone="primary" type="submit" loading onClick={pressed}>
					Email me a sign-in link
				</Action>
			</form>,
		);
		const button = screen.getByRole("button", { name: "Email me a sign-in link" });
		expect(button).toBeEnabled();
		expect(button).toHaveAttribute("aria-disabled", "true");
		expect(button).toHaveAttribute("aria-busy", "true");
		await user.click(button);
		expect(button).toHaveFocus();
		await user.keyboard("{Enter}");
		await user.type(screen.getByRole("textbox", { name: "Email" }), "sam{Enter}");
		expect(pressed).not.toHaveBeenCalled();
		expect(submitted).not.toHaveBeenCalled();
	});

	it("submit the form they're in when they say so, and only then", async () => {
		const submitted = vi.fn<() => void>();
		render(
			<form
				onSubmit={(event) => {
					event.preventDefault();
					submitted();
				}}
			>
				<Action tone="secondary">Use another email</Action>
				<Action tone="primary" type="submit">
					Email me a sign-in link
				</Action>
			</form>,
		);
		const user = userEvent.setup();
		await user.click(screen.getByRole("button", { name: "Use another email" }));
		expect(submitted).not.toHaveBeenCalled();
		await user.click(screen.getByRole("button", { name: "Email me a sign-in link" }));
		expect(submitted).toHaveBeenCalledOnce();
	});

	it("share a card's width between them, and a link can look like one", () => {
		render(
			<MemoryRouter>
				<Actions>
					<ActionLink tone="primary" to="/">
						Go to your inbox
					</ActionLink>
					<Action tone="ghost">Decline</Action>
				</Actions>
			</MemoryRouter>,
		);
		const link = screen.getByRole("link", { name: "Go to your inbox" });
		expect(link).toHaveAttribute("href", "/");
		expect(link).toHaveClass(...classesOf("primary"));
		expect(link.parentElement).toHaveClass("*:flex-1", "*:basis-0");
	});
});

describe("fields", () => {
	it("are named by their label, above them or beside them", () => {
		render(
			<>
				<Field label="Email" type="email" />
				<Line>
					<Field label="Name" labelAt="beside" defaultValue="Sam Rivera" />
				</Line>
			</>,
		);
		expect(screen.getByRole("textbox", { name: "Email" })).toHaveAttribute("type", "email");
		expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Sam Rivera");
	});

	it("are named for assistive technology where the section's heading says what goes in them", () => {
		render(<Field label="Invite by email" labelAt="hidden" placeholder="name@company.com" />);
		expect(screen.getByRole("textbox", { name: "Invite by email" })).toBeInTheDocument();
		expect(screen.queryByText("Invite by email")).not.toBeInTheDocument();
	});

	it("say what's wrong with what was written, under it, tied to it", () => {
		render(<Field label="Email" error="That isn't an email address." />);
		const field = screen.getByRole("textbox", { name: "Email" });
		expect(field).toHaveAttribute("aria-invalid", "true");
		expect(field).toHaveAccessibleDescription("That isn't an email address.");
		expect(screen.getByRole("alert")).toHaveTextContent("That isn't an email address.");
	});
});

function Sharing() {
	const [on, setOn] = useState(false);

	return <Switch label="Share questions and answers" checked={on} onChange={setOn} />;
}

describe("a select and a switch", () => {
	it("picks one of a few things, saying which", async () => {
		const picked = vi.fn<(value: string) => void>();
		render(
			<Select
				label="Their role"
				value="member"
				options={[
					{ value: "admin", label: "Admin" },
					{ value: "member", label: "Member" },
				]}
				onChange={picked}
			/>,
		);
		const select = screen.getByRole("combobox", { name: "Their role" });
		expect(select).toHaveValue("member");
		await userEvent.setup().selectOptions(select, "Admin");
		expect(picked).toHaveBeenCalledWith("admin");
	});

	it("turns on and off, and says which it is", async () => {
		render(<Sharing />);
		const toggle = screen.getByRole("switch", { name: "Share questions and answers" });
		expect(toggle).not.toBeChecked();
		await userEvent.setup().click(toggle);
		expect(toggle).toBeChecked();
	});

	it("passes over a press on a switch whose last change is still being kept", async () => {
		const changed = vi.fn<(checked: boolean) => void>();
		render(<Switch label="Share questions and answers" checked busy onChange={changed} />);
		const toggle = screen.getByRole("switch", { name: "Share questions and answers" });
		await userEvent.setup().click(toggle);
		expect(toggle).toHaveFocus();
		expect(toggle).toHaveAttribute("aria-disabled", "true");
		expect(toggle).toHaveAttribute("aria-busy", "true");
		expect(changed).not.toHaveBeenCalled();
	});

	it("is described by what stands beside a switch", () => {
		render(
			<>
				<Switch
					label="Share questions and answers"
					checked={false}
					onChange={() => {}}
					aria-describedby="sharing"
				/>
				<p id="sharing">Off by default.</p>
			</>,
		);
		const toggle = screen.getByRole("switch", { name: "Share questions and answers" });
		expect(toggle).toHaveAccessibleDescription("Off by default.");
	});
});

describe("a section", () => {
	it("stands a switch at the end of its heading, its line running under both", () => {
		render(
			<Section
				title="Share questions and answers"
				description="Off by default."
				action={<Switch label="Share questions and answers" checked={false} onChange={() => {}} />}
				actionAt="heading"
			/>,
		);
		const heading = screen.getByRole("heading", { name: "Share questions and answers" });
		expect(heading.nextElementSibling).toBe(screen.getByRole("switch"));
		expect(heading.parentElement?.nextElementSibling).toBe(screen.getByText("Off by default."));
	});

	it("stands a button beside its heading and line, at their top over what's under it", () => {
		render(
			<Section
				title="Passkeys"
				description="Sign in with your password manager instead of an email link."
				action={<Action tone="secondary">Add a passkey</Action>}
			>
				<p>iCloud Keychain</p>
			</Section>,
		);
		const words = screen.getByRole("heading", { name: "Passkeys" }).parentElement;
		expect(words).toContainElement(screen.getByText(/password manager/));
		expect(words?.parentElement).toHaveClass("items-start");
		expect(words?.nextElementSibling).toContainElement(
			screen.getByRole("button", { name: "Add a passkey" }),
		);
	});

	it("levels a button with its heading and line where nothing is under them", () => {
		render(
			<Section
				title="Leave this workspace"
				description="You stop seeing its inbox."
				action={<Action tone="secondary">Leave</Action>}
			/>,
		);
		const words = screen.getByRole("heading", { name: "Leave this workspace" }).parentElement;
		expect(words?.parentElement).toHaveClass("items-center");
	});
});

describe("rows and a notice", () => {
	it("list things one to a row, each with its note, its line and what can be done to it", () => {
		render(
			<Rows label="Members">
				<Row title="Sam Rivera" note="(you)" detail="sam@bisonlabs.dev" />
				<Row title="Priya Shah" detail="priya@bisonlabs.dev">
					<Action tone="ghost" size="sm">
						Remove
					</Action>
				</Row>
			</Rows>,
		);
		const rows = within(screen.getByRole("list", { name: "Members" })).getAllByRole("listitem");
		expect(rows).toHaveLength(2);
		expect(rows[0]).toHaveTextContent("Sam Rivera (you)sam@bisonlabs.dev");
		expect(rows[0]?.querySelector("button")).toBeNull();
		expect(within(rows[1]!).getByRole("button", { name: "Remove" })).toBeVisible();
	});

	it("lets what can be done go under a row's name where the row is too narrow, by default", () => {
		render(
			<Rows>
				<Row title="Priya Shah">
					<Action tone="ghost" size="sm">
						Remove
					</Action>
				</Row>
			</Rows>,
		);
		expect(screen.getByRole("listitem")).toHaveClass("flex-wrap");
		expect(screen.getByText("Priya Shah")).not.toHaveClass("truncate");
	});

	it("keeps what can be done on a one-line row's line, its name cut short and named whole", () => {
		const name = "Maximilian Alexander Featherstonehaugh-Worthington";

		render(
			<Rows>
				<Row oneLine title={name}>
					<Action tone="ghost" size="sm">
						Remove
					</Action>
				</Row>
			</Rows>,
		);
		const row = screen.getByRole("listitem");
		expect(row).toHaveClass("flex-nowrap");
		expect(row).not.toHaveClass("flex-wrap");
		expect(screen.getByText(name)).toHaveClass("truncate");
		expect(screen.getByText(name)).toHaveAttribute("title", name);
	});

	it("asks something of the person in a card named for what it asks", () => {
		render(
			<Notice
				title="Sign in with a passkey next time"
				description="Save one to your password manager or this device."
			>
				<Action tone="primary" size="sm">
					Add a passkey
				</Action>
			</Notice>,
		);
		const notice = screen.getByRole("region", { name: "Sign in with a passkey next time" });
		expect(within(notice).getByRole("button", { name: "Add a passkey" })).toBeInTheDocument();
	});

	it("gives its buttons a row of their own, shared between them, when the card is narrow", () => {
		render(
			<Notice title="Your agents are out of free asks until Monday">
				<Action tone="primary" size="sm">
					Subscribe
				</Action>
			</Notice>,
		);

		const notice = screen.getByRole("region", {
			name: "Your agents are out of free asks until Monday",
		});

		// Sized by the card, not the window: a card beside the list on a wide screen can be narrow.
		expect(notice).toHaveClass("@container");
		const buttons = screen.getByRole("button", { name: "Subscribe" }).parentElement;
		expect(buttons).toHaveClass("w-full", "*:flex-1", "@[34rem]:w-auto", "@[34rem]:*:flex-none");
	});
});

describe("options", () => {
	it("picks one card of a few, each with its line, which can link to more", async () => {
		const picked = vi.fn<(value: string) => void>();
		render(
			<Options
				legend="Share its questions and answers?"
				name="sharing"
				value="off"
				options={[
					{ value: "off", label: "Don't share" },
					{
						value: "on",
						label: "Share to help improve Loopback",
						description: (
							<>
								Scrubbed of secrets. <a href="/privacy">How it&apos;s used</a>
							</>
						),
					},
				]}
				onChange={picked}
			/>,
		);
		const group = screen.getByRole("group", { name: "Share its questions and answers?" });
		expect(within(group).getByRole("radio", { name: "Don't share" })).toBeChecked();
		expect(within(group).getByRole("link", { name: "How it's used" })).toHaveAttribute(
			"href",
			"/privacy",
		);
		await userEvent.setup().click(within(group).getByRole("radio", { name: /Share to help/ }));
		expect(picked).toHaveBeenCalledWith("on");
	});

	it("names the group for assistive technology alone where the page's heading says it", () => {
		render(
			<Options
				legend="Workspaces"
				legendHidden
				name="workspace"
				value={null}
				options={[{ value: "bison", label: "Bison Labs", description: "6 people" }]}
				onChange={() => {}}
			/>,
		);
		expect(screen.getByRole("group", { name: "Workspaces" })).toBeInTheDocument();
		expect(screen.getByText("Workspaces")).toHaveClass("sr-only");
		expect(screen.getByRole("radio", { name: /Bison Labs/ })).not.toBeChecked();
	});

	it("draws an option's mark in its card, before its name, and no part of the radio's name", () => {
		render(
			<Options
				legend="Workspaces"
				name="workspace"
				value={null}
				options={[
					{ value: "w1", label: "Acme", mark: <WorkspaceTile name="Zed" /> },
					{ value: "w2", label: "Bolt" },
				]}
				onChange={() => {}}
			/>,
		);

		const marked = screen.getByRole("radio", { name: "Acme" }).closest("label");
		const plain = screen.getByRole("radio", { name: "Bolt" }).closest("label");

		expect([marked?.textContent, plain?.textContent]).toEqual(["ZAcme", "Bolt"]);
		expect([marked?.children.length, plain?.children.length]).toEqual([3, 2]);
	});
});

describe("a page's body", () => {
	it("is drawn for whatever a caller passes, null too, as hosted's unreadable workspace does", () => {
		render(
			<MemoryRouter>
				<Page back={{ to: "/", label: "Back" }} title="This workspace couldn't be read">
					{null}
				</Page>
			</MemoryRouter>,
		);

		// The body under the heading is there, empty: the card keeps its room below the heading.
		const body = screen.getByRole("heading", {
			level: 1,
			name: "This workspace couldn't be read",
		}).nextElementSibling;

		expect(body).toBeInstanceOf(HTMLDivElement);
		expect(body).toBeEmptyDOMElement();
	});

	it("is not drawn where a caller gives it no body at all", () => {
		render(
			<MemoryRouter>
				<Page back={{ to: "/", label: "Back" }} title="Groups" description="Nothing to list." />
			</MemoryRouter>,
		);

		expect(screen.getByText("Nothing to list.").nextElementSibling).toBeNull();
	});
});

describe("a box to copy from", () => {
	it("copies nothing, and breaks nothing, where the browser has no clipboard", async () => {
		const user = userEvent.setup();
		// Outside a secure context, as a self-hosted inbox on plain http is, the browser has none.
		const had = Object.getOwnPropertyDescriptor(navigator, "clipboard");
		Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
		const failures: Array<unknown> = [];
		const failed = (cause: unknown) => failures.push(cause);
		process.on("unhandledRejection", failed);

		try {
			render(<CopyBox text="claude mcp add loopback" command />);
			await user.click(screen.getByRole("button", { name: "Copy" }));
			await new Promise((done) => {
				setTimeout(done, 20);
			});
			expect(failures).toEqual([]);
			expect(screen.getByRole("button", { name: "Copy" })).toBeVisible();
		} finally {
			process.off("unhandledRejection", failed);

			if (had === undefined) {
				Reflect.deleteProperty(navigator, "clipboard");
			} else {
				Object.defineProperty(navigator, "clipboard", had);
			}
		}
	});

	describe("answered and gone", () => {
		it("takes the focus on to the heading of what stands under it", async () => {
			render(<Answered />);
			await userEvent.tab();
			expect(screen.getByRole("button", { name: "Not now" })).toHaveFocus();
			await userEvent.keyboard("{Enter}");

			await waitFor(() =>
				expect(screen.getByRole("heading", { name: "Which database?" })).toHaveFocus(),
			);

			await userEvent.tab();
			expect(screen.getByRole("button", { name: "Postgres" })).toHaveFocus();
		});

		it("leaves the focus where somebody has put it, as the notice goes by itself", async () => {
			const { rerender } = render(<Answered />);
			await userEvent.click(screen.getByRole("button", { name: "Postgres" }));
			rerender(<Answered gone />);
			await drawnAgain();
			await drawnAgain();

			expect(screen.queryByRole("region")).toBeNull();
			expect(screen.getByRole("button", { name: "Postgres" })).toHaveFocus();
		});

		it("takes no focus where nothing had it, as the notice goes by itself", async () => {
			const { rerender } = render(<Answered />);
			rerender(<Answered gone />);
			await drawnAgain();
			await drawnAgain();

			expect(screen.queryByRole("region")).toBeNull();
			expect(document.body).toHaveFocus();
		});

		it("leaves the focus to what takes it once the notice has gone", async () => {
			render(<Answered then={() => screen.getByRole("button", { name: "Postgres" }).focus()} />);
			await userEvent.click(screen.getByRole("button", { name: "Not now" }));
			await drawnAgain();
			await drawnAgain();

			expect(screen.queryByRole("region")).toBeNull();
			expect(screen.getByRole("button", { name: "Postgres" })).toHaveFocus();
		});
	});
});
