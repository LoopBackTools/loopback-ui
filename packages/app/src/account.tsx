import { Loader } from "@cloudflare/kumo";
import { useEffect, useId, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Action, Field, Line } from "./controls.tsx";
import { Page, Section } from "./page.tsx";
import { PictureControl } from "./picture.tsx";
import { Done, Failed } from "./said.tsx";

/** Who sees a person's name and picture, as "You" says it where a deployment doesn't say otherwise. */
const ABOUT = "Your name and picture show on what you answer, and to everyone in your workspaces.";

/** What a refused change says where it has no words of its own. */
const UNSAID = "That did not go through.";

/** The message a change was refused with, where it has one. */
const refusal = (cause: unknown): string =>
	cause instanceof Error && cause.message !== "" ? cause.message : UNSAID;

/** The person, as the page draws them. */
interface Person {
	/**
	 * Their name. Without it there's no Name row, whatever the ports, and where they have no picture
	 * their face is the figure, not initials, as the account menu draws someone the deployment shows
	 * no name for: self-host, whose people are only their keys in its tokens.
	 */
	readonly name?: string;
	/** Their email address: none where the deployment keeps none, as self-host doesn't. */
	readonly email?: string;
	/**
	 * The address of their picture, where they have one. `undefined` is the same as leaving it out,
	 * so a deployment can pass the address it worked out, whatever it came to.
	 */
	readonly picture?: string | undefined;
}

/** What the deployment lets the person change, and how: each port it leaves out is a row drawn as it is. */
interface Ports {
	/**
	 * Uploads and removes their picture, each resolving once the change has gone through. Without it,
	 * there's no Picture row: hosted leaves it out for someone in no workspace, which has no place to
	 * keep one. `undefined` is the same as leaving it out, so a deployment can pass what it worked out.
	 */
	readonly picture?:
		| { readonly upload: (file: File) => Promise<void>; readonly remove: () => Promise<void> }
		| undefined;
	/** Renames them. Without it, their name is drawn as it is, with no Save. */
	readonly rename?: (name: string) => Promise<void>;
	/**
	 * Starts changing their email address to `to`, resolving to what the page says after: what to do
	 * next. Without it, their address is drawn as it is, with no Change.
	 */
	readonly changeEmail?: (to: string) => Promise<string>;
	/**
	 * What to draw with a refused change of their name or address, from what it was refused with: a link
	 * to help with it, say. It stands under the refusal's own message for as long as the page says that.
	 * Without it, and where it gives back `null`, the message stands alone.
	 */
	readonly refused?: (cause: unknown) => ReactNode;
	/** The longest a name may be, for the Name field: no limit where it isn't given. */
	readonly nameMax?: number;
	/**
	 * Reads the person again after a change to their picture, so this row and the account menu draw
	 * it: nothing is read again where it isn't given.
	 */
	readonly reread?: () => Promise<void>;
}

/**
 * The person's account, as every deployment draws it (board 5): "Your account", who is signed in,
 * and "You", with their picture, name and email address in that order. What the deployment lets
 * them change, it says with a port; anything else is drawn as it is. A port's promise resolves once
 * its change has gone through, or rejects with an `Error` whose message the page says as it is.
 * While one change is under way, every row's buttons wait for it. After "You" come the deployment's
 * own sections, as hosted's passkeys, agents and deleting the account, then its `footer`, as
 * hosted's legal links. Until the person is known, it draws a loader in place of their sections.
 */
export function AccountPage({
	person,
	about = ABOUT,
	children,
	footer,
	...ports
}: Ports & {
	/** The person signed in: `undefined` until it is known. */
	readonly person: Person | undefined;
	/**
	 * Who sees their name and picture, under "You": hosted's words, about the person's workspaces,
	 * where it isn't given.
	 */
	readonly about?: string;
	/** The deployment's own sections, after "You": none where it isn't given. */
	readonly children?: ReactNode;
	/** What goes at the page's foot, after them: nothing where it isn't given. */
	readonly footer?: ReactNode;
}) {
	return (
		<Page
			back={{ to: "/", label: "Back to the inbox" }}
			title="Your account"
			description={person?.email === undefined ? undefined : `Signed in as ${person.email}.`}
		>
			{person === undefined ? (
				<div className="flex justify-center py-8">
					<Loader />
				</div>
			) : (
				<>
					<You person={person} about={about} {...ports} />
					{children}
				</>
			)}
			{footer === undefined ? null : <div className="pt-6">{footer}</div>}
		</Page>
	);
}

/** What the last change of Name's or Email's went through as, or what it was refused with. */
type Said = { readonly done: string } | { readonly refused: unknown };

/** You (board 5): the person's picture, their name and their email address, each row as its port lets it be. */
function You({
	person,
	about,
	picture,
	rename,
	changeEmail,
	refused,
	nameMax,
	reread,
}: Ports & { readonly person: Person; readonly about: string }) {
	const [draft, setDraft] = useState(person.name ?? "");
	const [busy, setBusy] = useState<"name" | "email" | "picture" | null>(null);
	const [said, setSaid] = useState<Said | null>(null);
	const [changing, setChanging] = useState(false);
	const [newEmail, setNewEmail] = useState("");
	// oxlint-disable-next-line react/set-state-in-effect -- the draft takes each new name from outside; taking it in render instead would change when the field redraws
	useEffect(() => setDraft(person.name ?? ""), [person.name]);

	/** Makes one change of Name's or Email's, saying after what it went through as, or what refused it. */
	const make = async (which: "name" | "email", change: () => Promise<string>) => {
		setBusy(which);
		setSaid(null);

		try {
			setSaid({ done: await change() });
		} catch (error) {
			setSaid({ refused: error });
		} finally {
			setBusy(null);
		}
	};

	const save = (event: FormEvent, to: (name: string) => Promise<void>) => {
		event.preventDefault();

		void make("name", async () => {
			await to(draft.trim());

			return "Saved.";
		});
	};

	const sendLink = (event: FormEvent, email: string, to: (address: string) => Promise<string>) => {
		event.preventDefault();
		const address = newEmail.trim();

		if (address === "" || address.toLowerCase() === email.toLowerCase()) {
			return;
		}

		void make("email", async () => {
			const next = await to(address);
			setChanging(false);
			setNewEmail("");

			return next;
		});
	};

	/**
	 * Makes a change to the picture, then reads the person again, so this row and the account menu
	 * draw it once it has gone through. Name and Email wait while it does, as they wait for each
	 * other; a refusal passes on, for the control to say.
	 */
	const changePicture = async (change: () => Promise<void>) => {
		setBusy("picture");
		setSaid(null);

		try {
			await change();
			await reread?.();
		} finally {
			setBusy(null);
		}
	};

	const { name, email } = person;

	return (
		<Section title="You" description={about}>
			{picture === undefined ? null : (
				<PictureRow
					name={name}
					picture={person.picture}
					disabled={busy !== null}
					upload={(file) => changePicture(() => picture.upload(file))}
					remove={() => changePicture(picture.remove)}
				/>
			)}
			{name === undefined ? null : rename === undefined ? (
				<Line>
					<Field label="Name" labelAt="beside" readOnly value={name} />
				</Line>
			) : (
				<form onSubmit={(event) => save(event, rename)}>
					<Line>
						<Field
							label="Name"
							labelAt="beside"
							placeholder="Your name"
							maxLength={nameMax}
							value={draft}
							onChange={(event) => setDraft(event.target.value)}
						/>
						<Action
							tone="secondary"
							size="md"
							type="submit"
							className="w-24"
							loading={busy === "name"}
							disabled={busy !== null || draft.trim() === "" || draft.trim() === name}
						>
							Save
						</Action>
					</Line>
				</form>
			)}
			{email === undefined ? null : changeEmail !== undefined && changing ? (
				<form onSubmit={(event) => sendLink(event, email, changeEmail)}>
					<Line>
						<Field
							label="Email"
							labelAt="beside"
							type="email"
							autoComplete="email"
							placeholder="Your new email address"
							// Change was pressed to write the new address: the field is where the person goes.
							autoFocus
							value={newEmail}
							onChange={(event) => setNewEmail(event.target.value)}
						/>
						<Action
							tone="primary"
							size="md"
							type="submit"
							loading={busy === "email"}
							disabled={busy !== null || newEmail.trim() === ""}
						>
							Send link
						</Action>
						<Action
							tone="ghost"
							size="md"
							disabled={busy !== null}
							onClick={() => {
								setSaid(null);
								setChanging(false);
								setNewEmail("");
							}}
						>
							Cancel
						</Action>
					</Line>
				</form>
			) : (
				<Line>
					<Field label="Email" labelAt="beside" readOnly value={email} />
					{changeEmail === undefined ? null : (
						<Action
							tone="secondary"
							size="md"
							className="w-24"
							disabled={busy !== null}
							onClick={() => {
								setSaid(null);
								setChanging(true);
							}}
						>
							Change
						</Action>
					)}
				</Line>
			)}
			{said === null ? null : "done" in said ? (
				<Done>{said.done}</Done>
			) : (
				<div className="flex flex-col items-start gap-3.5">
					<Failed>{refusal(said.refused)}</Failed>
					{refused?.(said.refused)}
				</div>
			)}
		</Section>
	);
}

/**
 * The person's picture, beside its label as Name's and Email's fields are beside theirs: the shared
 * control, which draws their avatar, its buttons, and what a picture may be or what the last change
 * of it was refused with. Its label sits level with the avatar at a desk, and above it all on a
 * phone, as a field's does.
 */
function PictureRow({
	name,
	picture,
	disabled,
	upload,
	remove,
}: {
	/** Their name, for their initials: the figure where there is none. */
	readonly name: string | undefined;
	readonly picture: string | undefined;
	/** Whether another change on the page is under way, so neither button can be pressed. */
	readonly disabled: boolean;
	readonly upload: (file: File) => Promise<void>;
	readonly remove: () => Promise<void>;
}) {
	const label = useId();

	return (
		<div role="group" aria-labelledby={label} className="flex flex-wrap items-start gap-2.5">
			<span
				id={label}
				className="w-full shrink-0 text-[15px] leading-[22px] font-semibold text-kumo-default md:w-[72px] md:self-center"
			>
				Picture
			</span>
			<div className="min-w-0 flex-1 basis-60">
				<PictureControl
					kind="person"
					name={name === undefined || name.trim() === "" ? undefined : name}
					picture={picture}
					upload={upload}
					remove={remove}
					disabled={disabled}
				/>
			</div>
		</div>
	);
}
