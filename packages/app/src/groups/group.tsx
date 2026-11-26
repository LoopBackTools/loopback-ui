import { useAtomValue } from "@effect/atom-react";
import { mayManageGroups } from "@loopbacktools/client";
import type { Actor, Group } from "@loopbacktools/client";
import {
	groupsAtom,
	peopleAtom,
	useClient,
	useGroupsAgain,
	useWhoami,
	useWhoamiResult,
} from "@loopbacktools/inbox";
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
import { matches, PAGE, pageOf } from "./paging.ts";
import { AddPeople } from "./picker.tsx";

/** The most characters a group's name may run to, as the server holds it. */
const NAME_LENGTH = 80;

const failure = (cause: Cause.Cause<unknown>): string => {
	const error = Cause.squash(cause);

	return error instanceof Error && error.message !== "" ? error.message : "That didn't go through.";
};

/**
 * One group's page, as the app draws it on its own: the group (`GroupDetail`) in a page with the way
 * back to the Groups list at `base`, the group drawing its own step back and its name.
 */
export function GroupPage({
	workspace,
	base,
	group,
}: {
	readonly workspace: string;
	/** The path of the Groups list, where a removed group goes back to. */
	readonly base: string;
	readonly group: string;
}) {
	return (
		<Page back={{ to: base, label: "Back to Groups" }}>
			<GroupDetail workspace={workspace} base={base} group={group} />
		</Page>
	);
}

/**
 * One group, for a page to draw as it likes: the "Groups ›" step back to `base` above its name, a
 * section's heading, then its people, searchable and a page at a time, and for owners and admins
 * Rename, Add people from the workspace, Remove for each person and Remove group. Anyone else only
 * reads. A member `/people` doesn't list shows as having left the workspace, and can still be
 * removed. Each change to who is in the group sends everyone who is to be in it, as the server sets
 * them; one that needs a fresh sign-in asks for it and shows nothing as done. A read that fails says
 * so in a line and offers no change that hangs on it: no group without `/groups`, and without
 * `/people` no one named as having left, added or removed. It draws no page around it and no h1, so
 * it sits inside a page of the deployment's own, as hosted's workspace settings under their Groups
 * tab; it goes nowhere but `base`.
 */
export function GroupDetail({
	workspace,
	base,
	group,
}: {
	readonly workspace: string;
	/** The path of the Groups list: the step back above the name, and where a removed group goes. */
	readonly base: string;
	readonly group: string;
}) {
	// Each group, in each workspace, starts afresh: its search, its paging, Rename and Remove.
	return <Detail key={`${workspace} ${group}`} base={base} id={group} />;
}

function Detail({ base, id }: { readonly base: string; readonly id: string }) {
	const client = useClient();
	const groups = useAtomValue(groupsAtom(client));
	const people = useAtomValue(peopleAtom(client));
	const groupsAgain = useGroupsAgain();
	const whoami = useWhoamiResult();
	const role = useWhoami()?.role;
	const signInAgain = useSignInAgain();
	const navigate = useNavigate();
	const [query, setQuery] = useState("");
	const [shown, setShown] = useState(PAGE);
	const [naming, setNaming] = useState<string | null>(null);
	const [refused, setRefused] = useState<string | null>(null);
	const busy = useRef(false);
	/** Whether Remove group has been pressed once, and the group waits on a second press. */
	const [removing, setRemoving] = useState(false);
	/**
	 * Whether the person's own remove of the group is on its way: from the second press until the
	 * page has gone back to `base`, the group read as gone is theirs going, not one that isn't here.
	 */
	const [leaving, setLeaving] = useState(false);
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
	// Who is in the group may change only where `/people` has said who is in the workspace.
	const mayChangePeople = may && listed !== undefined;

	const ready =
		AsyncResult.isSuccess(groups) &&
		!AsyncResult.isInitial(people) &&
		!AsyncResult.isInitial(whoami);

	const group = AsyncResult.isSuccess(groups)
		? groups.value.groups.find((each) => each.id === id)
		: undefined;

	/**
	 * Runs one change, and once it goes through reads the groups again, for this page and every other
	 * that shows them, before `done`; one refusal is told in a line. Whether it went through.
	 */
	const change = async (run: Effect.Effect<unknown, unknown>, done: () => void) => {
		if (busy.current) {
			return false;
		}

		busy.current = true;
		setRefused(null);
		const exit = await Effect.runPromiseExit(signInAgain(run));

		if (Exit.isFailure(exit)) {
			busy.current = false;
			setRefused(failure(exit.cause));

			return false;
		}

		// Some where it went through; none where the person was asked to sign in again.
		const went = Option.isSome(exit.value);

		if (went) {
			await Effect.runPromiseExit(groupsAgain);
			done();
		}

		busy.current = false;

		return went;
	};

	/**
	 * Removes the group and goes back to `base`, the list read again without it. The group is gone
	 * from the groups read before the page goes, and is the person's own going: nothing says it isn't
	 * here meanwhile. One that doesn't go through leaves the group as it was.
	 */
	const remove = async () => {
		setLeaving(true);

		if (!(await change(client.removeGroup(id), () => void navigate(base)))) {
			setLeaving(false);
		}
	};

	const setMembers = (members: ReadonlyArray<string>) =>
		change(client.setMembers(id, [...new Set(members)]), () => {});

	const rename = (name: string) => change(client.renameGroup(id, name), () => setNaming(null));

	const body = (here: Group) => {
		const byId = new Map((listed ?? []).map((person) => [person.id, person]));

		// Someone `/people` doesn't list, where it was read and lists anyone at all.
		const left = (member: string): boolean =>
			listed !== undefined && !noPeople && !byId.has(member);

		// As the picker names someone: by name, or by id where there is none, or none to be had. Someone
		// who left has none.
		const nameOf = (member: string): string | undefined =>
			left(member) ? undefined : (byId.get(member)?.name ?? member);

		const found = here.members.filter((member) => matches(query, nameOf(member)));
		const { rows, more } = pageOf(found, shown);

		return (
			<div className="flex flex-col gap-6">
				<div className="flex flex-wrap items-center gap-x-4 gap-y-3">
					<div className="flex min-w-0 flex-1 items-center gap-4">
						<span
							aria-hidden
							className="flex size-[52px] shrink-0 items-center justify-center rounded-xl bg-white/5 text-kumo-default"
						>
							<Users size={24} />
						</span>
						<div className="flex min-w-0 flex-col gap-0.5">
							<Link
								to={base}
								className="inline-flex w-fit items-center gap-2 rounded-md text-[15px] leading-[22px] text-kumo-subtle hover:text-kumo-default"
							>
								Groups
								<CaretRight aria-hidden size={14} />
							</Link>
							<h2 className="text-[26px] leading-8 font-bold tracking-[-0.02em] break-words text-kumo-strong">
								{here.name}
							</h2>
						</div>
					</div>
					{may && naming === null ? (
						<div className="flex justify-end max-md:w-full">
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
				</div>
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
						{mayChangePeople && !noPeople ? (
							<AddPeople
								group={here}
								people={listed ?? []}
								onAdd={(person) => void setMembers([...here.members, person])}
							/>
						) : null}
					</div>
				</div>
				{AsyncResult.isFailure(people) ? (
					<p role="alert" className="text-[16px] leading-[25px] text-kumo-subtle">
						{failure(people.cause)}
					</p>
				) : null}
				{refused === null ? null : (
					<p role="alert" className="text-[15px] leading-[22px] text-kumo-danger">
						{refused}
					</p>
				)}
				{rows.length === 0 ? null : (
					<Rows label="People">
						{rows.map((member) => (
							<Row
								key={member}
								oneLine
								lead={<Avatar name={byId.get(member)?.name} you={false} size="md" />}
								title={nameOf(member) ?? "Left the workspace"}
							>
								{mayChangePeople ? (
									<Action
										tone="ghost"
										size="sm"
										className="w-24"
										onClick={() => void setMembers(here.members.filter((each) => each !== member))}
									>
										Remove
									</Action>
								) : null}
							</Row>
						))}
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
							<h3 className="text-[17px] leading-6 font-semibold text-kumo-default">
								Remove this group
							</h3>
							<p className="text-[15px] leading-[22px] text-kumo-subtle">
								{`Threads shared with ${here.name} stop reaching its people. Nobody leaves the workspace.`}
							</p>
						</div>
						<div ref={asking} className="flex items-center gap-2.5">
							{removing ? (
								<>
									<Action tone="danger" size="sm" onClick={() => void remove()}>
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

	if (AsyncResult.isFailure(groups)) {
		return (
			<p role="alert" className="text-[16px] leading-[25px] text-kumo-subtle">
				{`The groups didn't load: ${Option.match(AsyncResult.error(groups), {
					onNone: () => "no reason given",
					onSome: (error) => error.message,
				})}`}
			</p>
		);
	}

	if (!ready) {
		return null;
	}

	if (group === undefined) {
		// The person's own remove draws nothing on its way back to the list.
		return leaving ? null : (
			<p role="alert" className="text-[16px] leading-[25px] text-kumo-subtle">
				This group isn&apos;t here.
			</p>
		);
	}

	return body(group);
}
