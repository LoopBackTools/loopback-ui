import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { BottomSheet } from "../../sheet.tsx";
import type { Field, Values } from "./edits.ts";

/**
 * A part's words, to edit (spec §7.3): a box's name, its second line and its lines, an arrow's
 * label, a group's name. One component with a size flag: a popover under the part on a desktop, a
 * sheet from the foot of the screen on a phone. Enter saves (⌘↵ in a field of many lines), and
 * Escape leaves it as it was.
 */

export interface EditorProps {
	/** What it edits: "Edit box", "New box", "Edit label", "Edit group", "New group". */
	readonly title: string;
	readonly fields: ReadonlyArray<Field>;
	readonly phone: boolean;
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
					className={`h-9 rounded-lg bg-[#F5F5F5] px-3.5 text-[14px] font-semibold text-[#0A0A0A] transition-opacity disabled:opacity-40 ${
						phone ? "flex-1" : ""
					}`}
				>
					Save
				</button>
			</div>
		</form>
	);
}

/** A part's editor: a popover on a desktop, a sheet on a phone. */
export function PartEditor({ title, phone, ...form }: EditorProps) {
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
			role="dialog"
			aria-label={title}
			data-canvas-editor=""
			className="nodrag nopan nowheel flex w-72 flex-col gap-3 rounded-xl border border-[#FFFFFF1F] bg-[#202126F5] p-3.5 shadow-[0_12px_32px_#00000080]"
		>
			<p className="text-[14px] leading-5 font-semibold text-kumo-strong">{title}</p>
			<Form {...form} phone={false} />
		</div>
	);
}
