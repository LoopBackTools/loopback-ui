import { Banner, Dialog, DialogDescription, DialogRoot, DialogTitle } from "@cloudflare/kumo";
import { WarningCircle } from "@phosphor-icons/react";
import { type FormEvent, useState } from "react";
import { Action, Field } from "./controls.tsx";
import type { CreateWorkspace, WorkspaceChoice } from "./ports.ts";

/** What each choice starts at: the deployment's own pick. */
const initialChoices = (choices: readonly WorkspaceChoice[]) =>
	Object.fromEntries(choices.map((choice) => [choice.key, choice.initial]));

/** One of a deployment's choices: its options as cards, one picked. */
function Choice({
	choice,
	value,
	onChange,
	disabled,
}: {
	readonly choice: WorkspaceChoice;
	readonly value: string;
	readonly onChange: (value: string) => void;
	readonly disabled: boolean;
}) {
	return (
		<fieldset className="flex flex-col gap-2.5">
			<legend className="pb-2.5 text-[15px] leading-[22px] font-semibold text-kumo-default">
				{choice.label}
			</legend>
			{choice.options.map((option) => {
				const on = option.value === value;
				return (
					<label
						key={option.value}
						className={`flex cursor-pointer items-start gap-3.5 rounded-[10px] border px-4 py-3.5 transition-colors ${
							on
								? "border-kumo-brand bg-(--loopback-row-on)"
								: "border-(--loopback-edge) bg-(--loopback-choice,var(--color-kumo-elevated)) hover:bg-(--loopback-row-hover)"
						}`}
					>
						<input
							type="radio"
							name={choice.key}
							value={option.value}
							checked={on}
							disabled={disabled}
							onChange={() => onChange(option.value)}
							className="mt-1 size-4 shrink-0 accent-(--color-kumo-brand)"
						/>
						<span className="flex flex-col gap-0.5">
							<span className="text-[16px] leading-6 font-semibold text-kumo-default">
								{option.label}
							</span>
							{option.description === undefined ? null : (
								<span className="text-[14px] leading-5 text-kumo-subtle">{option.description}</span>
							)}
						</span>
					</label>
				);
			})}
		</fieldset>
	);
}

/**
 * Making a workspace: its name and the deployment's choices, in a dialog over the inbox. Once it is
 * made, `onMade` has its id.
 */
export function NewWorkspaceDialog({
	create,
	open,
	onOpenChange,
	onMade,
}: {
	readonly create: CreateWorkspace;
	readonly open: boolean;
	readonly onOpenChange: (open: boolean) => void;
	readonly onMade: (workspace: string) => void;
}) {
	const choices = create.choices ?? [];
	const [name, setName] = useState("");
	const [picked, setPicked] = useState<Record<string, string>>(() => initialChoices(choices));
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);

	const close = (next: boolean) => {
		if (busy) return;
		if (!next) {
			setName("");
			setPicked(initialChoices(choices));
			setFailed(null);
		}
		onOpenChange(next);
	};

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		const trimmed = name.trim();
		if (trimmed === "") return;
		setBusy(true);
		setFailed(null);
		try {
			const made = await create.make({ name: trimmed, choices: picked });
			setBusy(false);
			if (made === undefined) {
				setFailed("The workspace was not made.");
				return;
			}
			close(false);
			onMade(made);
		} catch (error) {
			setBusy(false);
			setFailed(error instanceof Error ? error.message : "The workspace was not made.");
		}
	};

	return (
		<DialogRoot open={open} onOpenChange={close}>
			<Dialog
				size="lg"
				className="surface-dock flex max-h-[90vh] flex-col gap-6 overflow-y-auto rounded-[20px]! p-8! sm:w-[540px]!"
			>
				<form onSubmit={(event) => void submit(event)} className="flex flex-col gap-6">
					<div className="flex flex-col gap-1.5">
						<DialogTitle className="text-[24px] leading-[30px] font-bold tracking-[-0.02em] text-kumo-strong">
							New workspace
						</DialogTitle>
						<DialogDescription className="text-[16px] leading-6 text-kumo-subtle">
							Its own inbox, people and agents. Invite people once it's made.
						</DialogDescription>
					</div>
					{failed === null ? null : (
						<Banner role="alert" variant="error" icon={<WarningCircle />} title={failed} />
					)}
					<Field
						label="Name"
						size="lg"
						// The dialog is for naming the workspace: the field is where the person starts.
						// oxlint-disable-next-line jsx-a11y/no-autofocus
						autoFocus
						value={name}
						onChange={(event) => setName(event.target.value)}
						disabled={busy}
						placeholder="Bison Labs"
					/>
					{choices.map((choice) => (
						<Choice
							key={choice.key}
							choice={choice}
							value={picked[choice.key] ?? choice.initial}
							disabled={busy}
							onChange={(value) => setPicked((current) => ({ ...current, [choice.key]: value }))}
						/>
					))}
					<div className="flex justify-end gap-2">
						<Action tone="ghost" size="sm" onClick={() => close(false)} disabled={busy}>
							Cancel
						</Action>
						<Action
							tone="primary"
							size="sm"
							type="submit"
							loading={busy}
							disabled={name.trim() === ""}
						>
							Create workspace
						</Action>
					</div>
				</form>
			</Dialog>
		</DialogRoot>
	);
}
