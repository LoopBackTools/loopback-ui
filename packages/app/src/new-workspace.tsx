import { Banner, Dialog, DialogDescription, DialogRoot, DialogTitle } from "@cloudflare/kumo";
import { refusalOf } from "@loopbacktools/inbox";
import { WarningCircle } from "@phosphor-icons/react";
import { useState } from "react";
import type { FormEvent } from "react";
import { Action, Field, Options } from "./controls.tsx";
import type { MakeWorkspace, WorkspaceChoice } from "./ports.ts";

/** What each choice starts at: the deployment's own pick. */
const initialChoices = (choices: ReadonlyArray<WorkspaceChoice>) =>
	Object.fromEntries(choices.map((choice) => [choice.key, choice.initial]));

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
	readonly create: MakeWorkspace;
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
		if (busy) {
			return;
		}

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

		if (trimmed === "") {
			return;
		}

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
			setFailed(refusalOf(error, "The workspace was not made."));
		}
	};

	return (
		<DialogRoot open={open} onOpenChange={close}>
			<Dialog
				size="lg"
				className="surface-dock flex max-h-[90vh] flex-col gap-6 overflow-y-auto rounded-[20px]! p-8! max-[16rem]:p-4! sm:w-[540px]!"
			>
				<form onSubmit={(event) => void submit(event)} className="flex flex-col gap-6">
					<div className="flex flex-col gap-1.5">
						<DialogTitle className="text-[24px] leading-[30px] font-bold tracking-[-0.02em] text-kumo-strong">
							New workspace
						</DialogTitle>
						<DialogDescription className="text-[16px] leading-6 text-kumo-subtle">
							Its own inbox, people and agents. Invite people once it&apos;s made.
						</DialogDescription>
					</div>
					{failed === null ? null : (
						<Banner role="alert" variant="error" icon={<WarningCircle />} title={failed} />
					)}
					<Field
						label="Name"
						size="lg"
						// The dialog is for naming the workspace: the field is where the person starts.
						autoFocus
						value={name}
						onChange={(event) => setName(event.target.value)}
						disabled={busy}
						placeholder="Bison Labs"
					/>
					{choices.map((choice) => (
						<Options
							key={choice.key}
							legend={choice.label}
							name={choice.key}
							value={picked[choice.key] ?? choice.initial}
							options={choice.options}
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
