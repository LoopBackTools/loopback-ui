import { useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { Action } from "./controls.tsx";
import { Avatar, WorkspaceTile } from "./tiles.tsx";

/** What a picture may be, under the buttons: at a desk, and on a phone. */
const HINT = "JPEG, PNG, WebP, GIF or HEIC, up to 10 MB.";
const HINT_PHONE = "Take a photo or choose one: JPEG, PNG, WebP, GIF or HEIC, up to 10 MB.";

/** What the control says where a refusal has no words of its own. */
const UNSAID = {
	upload: "The picture was not uploaded.",
	remove: "The picture was not removed.",
} as const;

/** The message a change was refused with, where it has one. */
const refusal = (cause: unknown, change: keyof typeof UNSAID): string =>
	cause instanceof Error && cause.message !== "" ? cause.message : UNSAID[change];

/**
 * Whose picture it is: a workspace's, drawn as its tile with its letter, or a person's, drawn as
 * their circle with their initials, or the figure where the deployment has no name for them.
 */
type Whose =
	| { readonly kind: "workspace"; readonly name: string }
	| { readonly kind: "person"; readonly name: string | undefined };

/**
 * Changing a workspace's or a person's picture (boards 1, 3, 5 and 6): its face as everyone sees it,
 * at the size that heads the workspace's settings or the person's account, Upload picture while it
 * has none, else Change picture and Remove, and under them what a picture may be, or in its place
 * what the last change of it was refused with. The buttons open the system's picker, which on a
 * phone offers the camera too, so the line says so there: below 640px, Tailwind's `sm`, where the
 * app's pages change for a phone. The line goes under the face and the buttons alike there, and under
 * the buttons alone at a desk. There's no cropper.
 *
 * It is the control alone: the host heads it, with a workspace's `Section` or a person's row, and
 * makes each change through its own routes, as `upload` and `remove`. Each resolves once the change
 * has gone through, when the host has the new `picture` to draw, or rejects with an `Error` whose
 * message the control says as it is.
 */
export function PictureControl(
	props: Whose & {
		/** The address of its picture, where it has one. */
		readonly picture?: string | undefined;
		/** Makes the file chosen its picture. */
		readonly upload: (file: File) => Promise<void>;
		/** Takes its picture away. */
		readonly remove: () => Promise<void>;
		/**
		 * Whether something else on the page is under way, as a rename, so neither button can be
		 * pressed.
		 */
		readonly disabled?: boolean;
	},
) {
	const { picture, upload, remove, disabled = false } = props;
	const picker = useRef<HTMLInputElement>(null);
	const [busy, setBusy] = useState<keyof typeof UNSAID | null>(null);
	const [refused, setRefused] = useState<string>();

	const change = async (which: keyof typeof UNSAID, changing: () => Promise<void>) => {
		setBusy(which);
		setRefused(undefined);

		try {
			await changing();
		} catch (error) {
			setRefused(refusal(error, which));
		} finally {
			setBusy(null);
		}
	};

	const chosen = (event: ChangeEvent<HTMLInputElement>) => {
		const file = event.target.files?.[0];
		// Emptied, so choosing the same file again is a choice too.
		event.target.value = "";

		if (file !== undefined) {
			void change("upload", () => upload(file));
		}
	};

	return (
		<div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-5 gap-y-3 sm:gap-y-2">
			<div className="sm:row-span-2 sm:self-start">
				{props.kind === "workspace" ? (
					<WorkspaceTile name={props.name} size="xl" picture={picture} />
				) : (
					<Avatar name={props.name} size="lg" picture={picture} />
				)}
			</div>
			<div className="flex flex-wrap items-center gap-2">
				<Action
					tone="secondary"
					size="md"
					loading={busy === "upload"}
					disabled={disabled || busy !== null}
					onClick={() => picker.current?.click()}
				>
					{picture === undefined ? "Upload picture" : "Change picture"}
				</Action>
				{picture === undefined ? null : (
					<Action
						tone="ghost"
						size="md"
						loading={busy === "remove"}
						disabled={disabled || busy !== null}
						onClick={() => void change("remove", remove)}
					>
						Remove
					</Action>
				)}
			</div>
			<div className="col-span-2 sm:col-span-1 sm:col-start-2">
				{refused === undefined ? (
					<p className="text-[15px] leading-[22px] text-kumo-subtle">
						<span className="max-sm:hidden">{HINT}</span>
						<span className="sm:hidden">{HINT_PHONE}</span>
					</p>
				) : (
					<p role="alert" className="text-[15px] leading-[22px] text-kumo-danger">
						{refused}
					</p>
				)}
			</div>
			{/* Hidden, so it takes no place in the grid: the buttons open it. */}
			<input ref={picker} type="file" accept="image/*" hidden onChange={chosen} />
		</div>
	);
}
