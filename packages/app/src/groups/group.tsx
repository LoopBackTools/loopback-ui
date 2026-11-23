import { useAtomValue } from "@effect/atom-react";
import { mayManageGroups } from "@loopbacktools/client";
import type { Actor, Group } from "@loopbacktools/client";
import { useClient, useWhoami, useWhoamiResult } from "@loopbacktools/inbox";
import { CaretRight, MagnifyingGlass, Users } from "@phosphor-icons/react";
import { Cause, Effect, Exit, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Action, Field } from "../controls.tsx";
import { Page } from "../page.tsx";
import { Row, Rows } from "../rows.tsx";
import { useSignInAgain } from "../sign-in-again.tsx";
import { Avatar } from "../tiles.tsx";
import { groupsAtom, peopleAtom } from "./atoms.ts";
import { matches, PAGE, pageOf } from "./paging.ts";
import { AddPeople } from "./picker.tsx";

/** The most characters a group's name may run to, as the server holds it. */
const NAME_LENGTH = 80;

const failure = (cause: Cause.Cause<unknown>): string => {
	const error = Cause.squash(cause);

	return error instanceof Error && error.message !== "" ? error.message : "That didn't go through.";
};

/**
 * One group: its people, searchable and a page at a time, and for owners and admins Rename, Add
 * people from the workspace, Remove for each person and Remove group. Anyone else only reads. A
 * member who is no longer in the workspace shows as having left, and can still be removed. Each
 * change to who is in the group sends everyone who is to be in it, as the server sets them; one that
 * needs a fresh sign-in asks for it and shows nothing as done.
 */
export function GroupPage({
	workspace,
	base,
	group: id,
}: {
	readonly workspace: string;
	/** The path of the Groups list, where a removed group goes back to. */
	readonly base: string;
	readonly group: string;
}) {
	const client = useClient();
	const groups = useAtomValue(groupsAtom(client));
	const people = useAtomValue(peopleAtom(client));
	const whoami = useWhoamiResult();
	const role = useWhoami()?.role;
	const signInAgain = useSignInAgain();
	const navigate = useNavigate();
	const [query, setQuery] = useState("");
	const [shown, setShown] = useState(PAGE);
	/** The group as the server last returned it, once a change has gone through. */
	const [changed, setChanged] = useState<Group | null>(null);
	const [naming, setNaming] = useState<string | null>(null);
	const [refused, setRefused] = useState<string | null>(null);
	const busy = useRef(false);
	/** Whether Remove group has been pressed once, and the group waits on a second press. */
	const [removing, setRemoving] = useState(false);
	const asking = useRef<HTMLDivElement>(null);

	// Pressing it moves focus to Cancel, the way out.
	useEffect(() => {
		if (removing) {
			Array.from(asking.current?.querySelectorAll("button") ?? [])
				.find((button) => button.textContent === "Cancel")
				?.focus();
		}
	}, [removing]);

	const listed: ReadonlyArray<Actor> | undefined = AsyncResult.isSuccess(people)
		? people.value.people
		: undefined;

	// An empty list of people is the client's form of "this deployment lists no one".
	const noPeople = listed?.length === 0;
	const may = role !== undefined && mayManageGroups(role);

	const ready =
		AsyncResult.isSuccess(groups) &&
		!AsyncResult.isInitial(people) &&
		!AsyncResult.isInitial(whoami);

	const loaded = AsyncResult.isSuccess(groups)
		? groups.value.groups.find((each) => each.id === id)
		: undefined;

	const group = changed?.id === id ? changed : loaded;

	/** Runs one change; what it returns is kept, and one refusal is told in a line. */
	const change = async <T,>(run: Effect.Effect<T, unknown>, done: (value: T) => void) => {
		if (busy.current) {
			return;
		}

		busy.current = true;
		setRefused(null);
		const exit = await Effect.runPromiseExit(signInAgain(run));
		busy.current = false;

		if (Exit.isFailure(exit)) {
			setRefused(failure(exit.cause));

			return;
		}

		// Some where it went through; none where the person was asked to sign in again.
		if (Option.isSome(exit.value)) {
			done(exit.value.value);
		}
	};

	const setMembers = (members: ReadonlyArray<string>) =>
		change(client.setMembers(id, [...new Set(members)]), setChanged);

	const rename = (name: string) =>
		change(client.renameGroup(id, name), (renamed) => {
			setChanged(renamed);
			setNaming(null);
		});

	const body = (here: Group) => {
		const names = new Map(
			(listed ?? []).flatMap((person) =>
				person.name === undefined ? [] : [[person.id, person.name]],
			),
		);

		const nameOf = (member: string): string | undefined =>
			noPeople ? member : (names.get(member) ?? undefined);

		const found = here.members.filter((member) => matches(query, nameOf(member)));
		const { rows, more } = pageOf(found, shown);

		return (
			<div className="flex flex-col gap-6">
				{may && naming === null ? (
					<div className="flex justify-end md:-mt-16">
						<Action
							tone="secondary"
							size="sm"
							onClick={() => {
								setRefused(null);
								setNaming(here.name);
							}}
						>
							Rename
						</Action>
					</div>
				) : null}
				{may && naming !== null ? (
					<form
						className="flex flex-wrap items-center gap-2.5"
						onSubmit={(event) => {
							event.preventDefault();
							const name = naming.trim();

							// A blank name changes nothing.
							if (name === "" || name === here.name) {
								setNaming(null);
							} else {
								void rename(name);
							}
						}}
						onKeyDown={(event) => {
							if (event.key === "Escape") {
								setNaming(null);
								setRefused(null);
							}
						}}
					>
						<Field
							label="Group name"
							labelAt="hidden"
							autoFocus
							maxLength={NAME_LENGTH}
							value={naming}
							onChange={(event) => setNaming(event.target.value)}
						/>
						<Action tone="primary" size="md" type="submit">
							Save
						</Action>
					</form>
				) : null}
				<div className="flex flex-wrap items-center gap-x-2.5 gap-y-3">
					<p className="text-[17px] leading-6 font-semibold text-kumo-default">
						People{" "}
						<span className="font-normal text-kumo-subtle">{`· ${here.members.length}`}</span>
					</p>
					<div className="ml-auto flex min-w-0 flex-wrap items-center gap-2.5 max-md:w-full">
						<div className="relative flex min-w-0 flex-1 md:w-[280px] md:flex-none">
							<MagnifyingGlass
								aria-hidden
								size={16}
								className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-kumo-subtle"
							/>
							<Field
								label={`Find someone in ${here.name}`}
								labelAt="hidden"
								type="search"
								placeholder={`Find someone in ${here.name}`}
								value={query}
								onChange={(event) => {
									setQuery(event.target.value);
									setShown(PAGE);
								}}
								className="w-full pl-10"
							/>
						</div>
						{may && !noPeople ? (
							<AddPeople
								group={here}
								people={listed ?? []}
								onAdd={(person) => void setMembers([...here.members, person])}
							/>
						) : null}
					</div>
				</div>
				{refused === null ? null : (
					<p role="alert" className="text-[15px] leading-[22px] text-kumo-danger">
						{refused}
					</p>
				)}
				{rows.length === 0 ? null : (
					<Rows label="People">
						{rows.map((member) => {
							const name = nameOf(member);
							// Someone the deployment lists no longer, in a deployment that lists people.
							const left = name === undefined;

							return (
								<Row
									key={member}
									lead={<Avatar name={left ? undefined : name} you={false} size="md" />}
									title={left ? "Left the workspace" : name}
								>
									{may ? (
										<Action
											tone="ghost"
											size="sm"
											className="w-24"
											onClick={() =>
												void setMembers(here.members.filter((each) => each !== member))
											}
										>
											Remove
										</Action>
									) : null}
								</Row>
							);
						})}
					</Rows>
				)}
				{more === 0 ? null : (
					<div className="flex items-center justify-between gap-3 px-1">
						<p className="text-[14px] leading-5 text-kumo-subtle">{`${rows.length} of ${found.length}`}</p>
						<Action tone="secondary" size="sm" onClick={() => setShown(shown + PAGE)}>
							{`Show ${more} more`}
						</Action>
					</div>
				)}
				{may ? (
					<div
						className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-kumo-hairline pt-7"
						onKeyDown={(event) => {
							if (event.key === "Escape" && removing) {
								setRemoving(false);
							}
						}}
					>
						<div className="flex min-w-60 flex-1 flex-col gap-0.5">
							<h2 className="text-[17px] leading-6 font-semibold text-kumo-default">
								Remove this group
							</h2>
							<p className="text-[15px] leading-[22px] text-kumo-subtle">
								{`Asks shared with ${here.name} stop reaching its people. Nobody leaves the workspace.`}
							</p>
						</div>
						<div ref={asking} className="flex items-center gap-2.5">
							{removing ? (
								<>
									<Action
										tone="danger"
										size="sm"
										onClick={() =>
											void change(client.removeGroup(id), () => {
												void navigate(base);
											})
										}
									>
										{`Remove ${here.name}`}
									</Action>
									<Action tone="secondary" size="sm" onClick={() => setRemoving(false)}>
										Cancel
									</Action>
								</>
							) : (
								<Action
									tone="secondary"
									size="sm"
									className="border-[color-mix(in_srgb,var(--color-kumo-danger)_40%,transparent)]! text-kumo-danger!"
									onClick={() => {
										setRefused(null);
										setRemoving(true);
									}}
								>
									Remove group
								</Action>
							)}
						</div>
					</div>
				) : null}
			</div>
		);
	};

	return (
		<Page
			key={workspace}
			back={{ to: base, label: "Back to Groups" }}
			above={
				group === undefined ? undefined : (
					<Link
						to={base}
						className="inline-flex w-fit items-center gap-2 rounded-md text-[15px] leading-[22px] text-kumo-subtle hover:text-kumo-default"
					>
						Groups
						<CaretRight aria-hidden size={14} />
					</Link>
				)
			}
			lead={
				group === undefined ? undefined : (
					<span
						aria-hidden
						className="flex size-[52px] shrink-0 items-center justify-center rounded-xl bg-white/5 text-kumo-default"
					>
						<Users size={24} />
					</span>
				)
			}
			title={group?.name ?? "Group"}
		>
			{!ready ? null : group === undefined ? (
				<p role="alert" className="text-[16px] leading-[25px] text-kumo-subtle">
					This group isn&apos;t here.
				</p>
			) : (
				body(group)
			)}
		</Page>
	);
}
