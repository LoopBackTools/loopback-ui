import { PICTURE_LIMIT_WORDS, PICTURE_TYPE_NAMES } from "@loopbacktools/client";
import { useId, useRef, useState } from "react";
import type { ChangeEvent, DragEvent } from "react";
import { Action } from "./controls.tsx";
import { Avatar, WorkspaceTile } from "./tiles.tsx";

/** What a picture may be, under the buttons: at a desk, and on a phone. */
const HINT = `${PICTURE_TYPE_NAMES}, up to ${PICTURE_LIMIT_WORDS}.`;
const HINT_PHONE = `Take a photo or choose one: ${HINT}`;

/** What the control says where a refusal has no words of its own. */
const UNSAID = {
	upload: "The picture was not uploaded.",
	remove: "The picture was not removed.",
} as const;

/** Whether what is dragged carries files, as a picture dragged from the desktop or a folder does. */
const carriesFiles = (event: DragEvent<HTMLElement>) =>
	Array.from(event.dataTransfer?.types ?? []).includes("Files");

/**
 * Makes an element a place to drop a picture on: `zone` goes on it, `over` says whether a file is
 * held over it, and the first file dropped is handed to `take`, any others ignored. Text or a link
 * dragged over it is left to the browser. While `disabled`, a drop takes nothing.
 */
export const useFileDrop = (take: (file: File) => void, disabled = false) => {
	const [over, setOver] = useState(false);
	// Entering a child of the element leaves the element itself: it is left only once every element
	// entered has been.
	const entered = useRef(0);

	const zone = {
		onDragEnter: (event: DragEvent<HTMLElement>) => {
			if (carriesFiles(event)) {
				event.preventDefault();
				entered.current += 1;
				setOver(true);
			}
		},
		onDragOver: (event: DragEvent<HTMLElement>) => {
			if (carriesFiles(event)) {
				event.preventDefault();
				event.dataTransfer.dropEffect = disabled ? "none" : "copy";
			}
		},
		onDragLeave: (event: DragEvent<HTMLElement>) => {
			if (carriesFiles(event)) {
				entered.current = Math.max(0, entered.current - 1);
				setOver(entered.current > 0);
			}
		},
		onDrop: (event: DragEvent<HTMLElement>) => {
			if (carriesFiles(event)) {
				event.preventDefault();
				entered.current = 0;
				setOver(false);
				const file = event.dataTransfer.files[0];

				if (file !== undefined && !disabled) {
					take(file);
				}
			}
		},
	};

	return { over, zone };
};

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
 * How far the buttons stand from each face, as the boards draw them: 20px from a workspace's tile at
 * a desk (boards 1 and 3) and 16px on a phone (board 6), 16px from a person's circle at both (board 5).
 */
const BESIDE = { workspace: "gap-x-4 sm:gap-x-5", person: "gap-x-4" } as const;

/**
 * Changing a workspace's or a person's picture (boards 1, 3, 5 and 6): its face as everyone sees it,
 * at the size that heads the workspace's settings or the person's account, Upload picture while it
 * has none, else Change picture and Remove, and under them what a picture may be, or in its place
 * what the last change of it was refused with. A picture dropped on it is uploaded as one chosen is,
 * its face ringed while a file is held over it. The buttons open the system's picker, which on a
 * phone offers the camera too, so the line says so there: below 640px, Tailwind's `sm`, where the
 * app's pages change for a phone. At a desk the line goes under the buttons, and the face stands
 * beside the two, centred on them together. On a phone the face is centred on the buttons alone, and
 * the line goes under both. There's no cropper.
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
	// The line under the buttons, what a picture may be or why it was refused, which they are described by.
	const line = useId();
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

	const drop = useFileDrop(
		(file) => void change("upload", () => upload(file)),
		disabled || busy !== null,
	);

	return (
		// One row at a desk: the face, and the buttons with the line under them as one column, centred
		// on each other. On a phone the column gives way to the grid's two rows: the face centred on
		// the buttons, and the line across both.
		<div
			{...drop.zone}
			className={`grid grid-cols-[auto_minmax(0,1fr)] items-center gap-y-3 sm:flex ${BESIDE[props.kind]}`}
		>
			<span
				className={`flex shrink-0 ${props.kind === "workspace" ? "rounded-[18px]" : "rounded-[14px]"} ${
					drop.over ? "ring-2 ring-[#FFFFFF52]" : ""
				}`}
			>
				{props.kind === "workspace" ? (
					<WorkspaceTile name={props.name} size="xl" picture={picture} />
				) : (
					<Avatar name={props.name} size="lg" picture={picture} />
				)}
			</span>
			<div className="contents sm:flex sm:min-w-0 sm:flex-1 sm:flex-col sm:gap-2">
				<div className="flex flex-wrap items-center gap-2">
					<Action
						tone="secondary"
						size="md"
						aria-describedby={line}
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
							aria-describedby={line}
							loading={busy === "remove"}
							disabled={disabled || busy !== null}
							onClick={() => void change("remove", remove)}
						>
							Remove
						</Action>
					)}
				</div>
				<div className="col-span-2">
					{refused === undefined ? (
						<p id={line} className="text-[15px] leading-[22px] text-kumo-subtle">
							<span className="max-sm:hidden">{HINT}</span>
							<span className="sm:hidden">{HINT_PHONE}</span>
						</p>
					) : (
						<p id={line} role="alert" className="text-[15px] leading-[22px] text-kumo-danger">
							{refused}
						</p>
					)}
				</div>
			</div>
			{/* Hidden, so it takes no place in the row: the buttons open it. */}
			<input ref={picker} type="file" accept="image/*" hidden onChange={chosen} />
		</div>
	);
}
