import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { BottomSheet } from "../../sheet.tsx";
import type { Field, Values } from "./edits.ts";
import { OutlineIcon } from "./outline-icon.tsx";
import type { Outline } from "./outlines.ts";
import { LAID_OVER, OURS } from "../../sight.ts";

/**
 * A part's words, to edit (spec §7.3): a box's name, its second line and its lines, a flowchart
 * box's outline, an arrow's label, a group's name. One component with a size flag: a popover under the part on a desktop, a
 * sheet from the foot of the screen on a phone. Enter saves (⌘↵ in a field of many lines), and
 * Escape leaves it as it was.
 */

export interface EditorProps {
	/** What it edits: "Edit box", "New box", "Edit label", "Edit group", "New group". */
	readonly title: string;
	readonly fields: ReadonlyArray<Field>;
	readonly phone: boolean;
	/**
	 * Whether a popover is drawn at the foot of the screen: opened on a desktop, in a window that has
	 * become a phone's since, as when the person zooms in to read what they write.
	 */
	readonly low?: boolean;
	/** Why the last save was refused, in the patch's words. */
	readonly refused?: string | undefined;
	readonly onSave: (values: Values) => void;
	readonly onCancel: () => void;
}

const FIELD =
	"w-full rounded-lg border border-[#FFFFFF1F] bg-[#0B0B0D] px-2.5 text-[15px] leading-[22px] text-kumo-strong outline-none placeholder:text-kumo-subtle focus:border-[#FFFFFF66]";

/** The fields and the two moves, the same in a popover and a sheet. */
function Form({ fields, refused, onSave, onCancel, phone }: Omit<EditorProps, "title">): ReactNode {
	const [values, setValues] = useState<Record<string, string>>(() =>
		Object.fromEntries(fields.map((field) => [field.key, field.value])),
	);

	const first = useRef<HTMLInputElement & HTMLTextAreaElement>(null);

	useEffect(() => {
		first.current?.focus();
		first.current?.select();
	}, []);

	// A box or a group needs a name; an arrow may lose its label.
	const ready = values.name === undefined || values.name.trim() !== "";

	const save = () => {
		if (ready) {
			onSave(values);
		}
	};

	const keys = (event: KeyboardEvent<HTMLElement>, many: boolean) => {
		// Every key typed here is the field's: none reaches the canvas or the rail.
		event.stopPropagation();

		if (event.key === "Escape") {
			event.preventDefault();
			onCancel();
		} else if (event.key === "Enter" && (!many || event.metaKey || event.ctrlKey)) {
			event.preventDefault();
			save();
		}
	};

	return (
		<form
			className="flex flex-col gap-3"
			onSubmit={(event) => {
				event.preventDefault();
				save();
			}}
		>
			{fields.map((field, index) => {
				if (field.choices !== undefined) {
					return (
						<OutlineChoice
							key={field.key}
							label={field.label}
							choices={field.choices}
							value={values[field.key] ?? field.value}
							onChange={(value) => setValues((was) => ({ ...was, [field.key]: value }))}
							onKeyDown={(event) => keys(event, true)}
						/>
					);
				}

				const shared = {
					ref: index === 0 ? first : undefined,
					"aria-label": field.label,
					value: values[field.key] ?? "",
					onChange: (event: { readonly target: { readonly value: string } }) =>
						setValues((was) => ({ ...was, [field.key]: event.target.value })),
					onKeyDown: (event: KeyboardEvent<HTMLElement>) => keys(event, field.many),
				};

				return (
					<label key={field.key} className="flex flex-col gap-1.5">
						<span aria-hidden className="text-[14px] leading-5 font-medium text-kumo-subtle">
							{field.label}
						</span>
						{field.many ? (
							<textarea {...shared} rows={3} className={`${FIELD} resize-none py-1.5`} />
						) : (
							<input {...shared} type="text" className={`${FIELD} h-9`} />
						)}
					</label>
				);
			})}
			{refused === undefined ? null : (
				<p role="alert" className="text-[14px] leading-5 text-(--loopback-danger,#ff6b5e)">
					{refused}
				</p>
			)}
			<div className={`flex gap-2 ${phone ? "pt-1" : "justify-end"}`}>
				<button
					type="button"
					onClick={onCancel}
					className={`h-9 rounded-lg px-3 text-[14px] font-medium text-(--loopback-body) transition-colors hover:bg-[#FFFFFF14] ${
						phone ? "flex-1 border border-[#FFFFFF1F]" : ""
					}`}
				>
					Cancel
				</button>
				<button
					type="submit"
					disabled={!ready}
					className={`h-9 rounded-lg bg-[#F5F5F5] px-3.5 text-[14px] font-semibold text-[#0A0A0A] transition-opacity focus-visible:outline-current focus-visible:-outline-offset-4 disabled:opacity-40 ${
						phone ? "flex-1" : ""
					}`}
				>
					Save
				</button>
			</div>
		</form>
	);
}

/**
 * A flowchart box's outline, to pick: each outline offered as its small silhouette, its name read
 * out and its purpose its title, the one picked checked. The arrow keys move the pick along them.
 */
function OutlineChoice({
	label,
	choices,
	value,
	onChange,
	onKeyDown,
}: {
	readonly label: string;
	readonly choices: ReadonlyArray<Outline>;
	readonly value: string;
	readonly onChange: (value: string) => void;
	readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
	const group = useRef<HTMLDivElement>(null);

	const step = (event: KeyboardEvent<HTMLElement>) => {
		const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];

		if (by === undefined) {
			onKeyDown(event);

			return;
		}

		event.preventDefault();
		event.stopPropagation();
		const at = choices.findIndex((each) => each.id === value);
		const next = choices[(at + by + choices.length) % choices.length];

		if (next !== undefined) {
			onChange(next.id);
			group.current?.querySelector<HTMLElement>(`[data-outline-id="${next.id}"]`)?.focus();
		}
	};

	return (
		<div className="flex flex-col gap-1.5">
			<span aria-hidden className="text-[14px] leading-5 font-medium text-kumo-subtle">
				{label}
			</span>
			<div ref={group} role="radiogroup" aria-label={label} className="grid grid-cols-8 gap-1">
				{choices.map((each) => {
					const checked = each.id === value;

					return (
						<button
							key={each.id}
							type="button"
							role="radio"
							aria-checked={checked}
							aria-label={each.name}
							title={each.purpose}
							data-outline-id={each.id}
							tabIndex={checked ? 0 : -1}
							onClick={() => onChange(each.id)}
							onKeyDown={step}
							className={`flex h-7 items-center justify-center rounded-md transition-colors ${
								checked
									? "bg-[#FFFFFF1F] text-kumo-strong ring-1 ring-[#FFFFFF66]"
									: "text-(--loopback-body) hover:bg-[#FFFFFF14]"
							}`}
						>
							<OutlineIcon outline={each} />
						</button>
					);
				})}
			</div>
		</div>
	);
}

/**
 * A part's editor: a popover on a desktop, a sheet on a phone. It stays the one it was opened as, with
 * what is written in it. A popover in a `low` window is lifted out of the drawing, which moves and scales
 * it, into the browser's own top layer.
 */
export function PartEditor({ title, phone, low = false, ...form }: EditorProps) {
	const popover = useRef<HTMLDivElement>(null);

	useLayoutEffect(() => {
		const element = popover.current;

		if (element === null || !low) {
			return undefined;
		}

		element.setAttribute("popover", "manual");
		element.showPopover();

		return () => element.removeAttribute("popover");
	}, [low]);

	if (phone) {
		return (
			<BottomSheet open fit title={title} onClose={form.onCancel}>
				<div className="px-5 pt-4 pb-5">
					<Form {...form} phone />
				</div>
			</BottomSheet>
		);
	}

	return (
		<div
			ref={popover}
			{...{ [OURS]: "", [LAID_OVER]: "" }}
			role="dialog"
			aria-label={title}
			data-canvas-editor=""
			className={`nodrag nopan nowheel flex flex-col gap-3 border border-[#FFFFFF1F] p-3.5 shadow-[0_12px_32px_#00000080] ${
				low
					? "fixed inset-x-0 top-auto bottom-0 m-0 max-h-dvh w-full max-w-none overflow-y-auto rounded-t-3xl bg-[#202126]"
					: "w-72 rounded-xl bg-[#202126F5]"
			}`}
		>
			<p className="text-[14px] leading-5 font-semibold text-kumo-strong">{title}</p>
			<Form {...form} phone={false} />
		</div>
	);
}
