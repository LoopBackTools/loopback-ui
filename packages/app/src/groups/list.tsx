import { useAtomValue } from "@effect/atom-react";
import { mayManageGroups, inboxPath } from "@loopbacktools/client";
import type { Actor, ApiError, Group } from "@loopbacktools/client";
import {
	groupsAtom,
	peopleAtom,
	useClient,
	useGroupsAgain,
	useWhoami,
	useWhoamiResult,
} from "@loopbacktools/inbox";
import { CaretRight, MagnifyingGlass, Plus, Users } from "@phosphor-icons/react";
import { Cause, Effect, Exit, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { Action, Field } from "../controls.tsx";
import { Page } from "../page.tsx";
import { Row, Rows } from "../rows.tsx";
import { useSignInAgain } from "../sign-in-again.tsx";
import { matches, PAGE, pageOf } from "./paging.ts";

/** The most characters a group's name may run to, as the server holds it. */
const NAME_LENGTH = 80;

/** What a deployment that lists no people says in place of its groups. */
const NO_PEOPLE =
	"This Loopback signs people in through your own identity provider, so it doesn't have a list of people to put in a group. Share threads with everyone instead.";

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** What a group holds: how many people, and the first two by name, as the boards draw it. */
const holds = (group: Group, names: ReadonlyMap<string, string>): string => {
	const total = group.members.length;

	if (total === 0) {
		return "No people";
	}

	const known = group.members.flatMap((id) => names.get(id) ?? []);
	const named = total > 3 ? known.slice(0, 2) : known;
	const left = total - named.length;

	const who =
		named.length === 0
			? ""
			: left > 0 && total > 3
				? ` · ${named.join(", ")} and ${left} more`
				: ` · ${named.slice(0, -1).join(", ")}${named.length > 1 ? " and " : ""}${named.at(-1)}`;

	return `${count(total, "person", "people")}${who}`;
};

const failure = (cause: Cause.Cause<unknown>): string => {
	const error = Cause.squash(cause);

	return error instanceof Error && error.message !== "" ? error.message : "That didn't go through.";
};

/**
 * A workspace's Groups page, as the app draws it on its own: a page titled Groups, with the way back
 * to the inbox, holding the list (`GroupsList`). Where the deployment lists no people, the sentence
 * that says so is all the page holds.
 */
export function GroupsPage({
	workspace,
	base,
}: {
	readonly workspace: string;
	/** The path rows link under: a group is at `${base}/${id}`. */
	readonly base: string;
}) {
	const people = useAtomValue(peopleAtom(useClient()));
	// An empty list of people is the client's form of "this deployment lists no one".
	const noPeople = AsyncResult.isSuccess(people) && people.value.people.length === 0;

	return (
		<Page
			key={workspace}
			back={{ to: inboxPath(workspace), label: "Back to the inbox" }}
			title="Groups"
			{...(noPeople
				? { description: NO_PEOPLE }
				: { children: <GroupsList workspace={workspace} base={base} /> })}
		/>
	);
}

/**
 * A workspace's groups, for a page to draw as it likes: how many, a search, and a page of them at a
 * time, each opening its group under `base`. Owners and admins can make one; anyone else only reads.
 * A deployment that lists no people has no one to put in a group, and says so. It draws no page
 * around it and no heading, so it sits inside a page of the deployment's own, as hosted's workspace
 * settings under their Groups tab; it goes nowhere but under `base`.
 */
export function GroupsList({
	workspace,
	base,
}: {
	readonly workspace: string;
	/** The path rows link under: a group is at `${base}/${id}`. */
	readonly base: string;
}) {
	// Each workspace's list starts afresh: its search, its paging and a name being typed.
	return <List key={workspace} base={base} />;
}

function List({ base }: { readonly base: string }) {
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
	const [making, setMaking] = useState(false);
	/** What is typed in the name of a group about to be made; `null` while none is. */
	const [naming, setNaming] = useState<string | null>(null);
	const [refused, setRefused] = useState<string | null>(null);

	const listed: ReadonlyArray<Actor> | undefined = AsyncResult.isSuccess(people)
		? people.value.people
		: undefined;

	// An empty list of people is the client's form of "this deployment lists no one".
	const noPeople = listed?.length === 0;

	const mayMake = role !== undefined && mayManageGroups(role) && !noPeople;

	const ready =
		AsyncResult.isSuccess(groups) &&
		!AsyncResult.isInitial(people) &&
		!AsyncResult.isInitial(whoami);

	const make = async (name: string) => {
		setMaking(true);
		setRefused(null);
		const exit = await Effect.runPromiseExit(signInAgain(client.createGroup(name)));

		if (Exit.isFailure(exit)) {
			setMaking(false);
			setRefused(failure(exit.cause));

			return;
		}

		// Some where it went through; none where the person was asked to sign in again. The groups
		// are read again before the new one opens, so its page finds it; a read that fails says so
		// there.
		if (Option.isSome(exit.value)) {
			await Effect.runPromiseExit(groupsAgain);
			setMaking(false);
			await navigate(`${base}/${encodeURIComponent(exit.value.value.id)}`);

			return;
		}

		setMaking(false);
	};

	if (AsyncResult.isFailure(groups)) {
		return (
			<p role="alert" className="text-[16px] leading-[25px] text-kumo-subtle">
				{`The groups didn't load: ${Option.match(AsyncResult.error(groups), {
					onNone: () => "no reason given",
					onSome: (error: ApiError) => error.message,
				})}`}
			</p>
		);
	}

	if (!ready) {
		return null;
	}

	if (noPeople) {
		return <p className="text-[16px] leading-[25px] text-kumo-subtle">{NO_PEOPLE}</p>;
	}

	const names = new Map(
		(listed ?? []).flatMap((person) =>
			person.name === undefined ? [] : [[person.id, person.name]],
		),
	);

	const found = groups.value.groups.filter((group) => matches(query, group.name));
	const { rows, more } = pageOf(found, shown);

	return (
		<div className="flex flex-col gap-3.5">
			<div className="flex flex-wrap items-center gap-x-2.5 gap-y-3">
				<p className="text-[15px] leading-[22px] text-kumo-subtle">
					{count(found.length, "group", "groups")}
				</p>
				<div className="ml-auto flex min-w-0 flex-wrap items-center gap-2.5 max-md:w-full">
					<div className="relative flex min-w-0 flex-1 md:w-[280px] md:flex-none">
						<MagnifyingGlass
							aria-hidden
							size={16}
							className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-kumo-subtle"
						/>
						<Field
							label="Find a group"
							labelAt="hidden"
							type="search"
							placeholder="Find a group"
							value={query}
							onChange={(event) => {
								setQuery(event.target.value);
								setShown(PAGE);
							}}
							className="w-full pl-10"
						/>
					</div>
					{mayMake && naming === null ? (
						<Action
							tone="primary"
							size="md"
							icon={<Plus size={14} weight="bold" />}
							onClick={() => {
								setRefused(null);
								setNaming("");
							}}
						>
							New group
						</Action>
					) : null}
				</div>
			</div>
			{mayMake && naming !== null ? (
				<form
					className="flex flex-wrap items-center gap-2.5"
					onSubmit={(event) => {
						event.preventDefault();
						const name = naming.trim();

						// Nothing is made without a name.
						if (name !== "" && !making) {
							void make(name);
						}
					}}
					onKeyDown={(event) => {
						if (event.key === "Escape" && !making) {
							setNaming(null);
							setRefused(null);
						}
					}}
					onBlur={(event) => {
						// Leaving it empty, for anywhere but its own button, puts it away.
						if (naming.trim() === "" && !event.currentTarget.contains(event.relatedTarget)) {
							setNaming(null);
						}
					}}
				>
					<Field
						label="Group name"
						labelAt="hidden"
						placeholder="New group name"
						autoFocus
						maxLength={NAME_LENGTH}
						value={naming}
						onChange={(event) => setNaming(event.target.value)}
					/>
					<Action tone="primary" size="md" type="submit" loading={making}>
						Make group
					</Action>
				</form>
			) : null}
			{refused === null ? null : (
				<p role="alert" className="text-[15px] leading-[22px] text-kumo-danger">
					{refused}
				</p>
			)}
			{rows.length === 0 ? null : (
				<Rows label="Groups">
					{rows.map((group) => (
						<Row
							key={group.id}
							roomy
							oneLine
							lead={
								<span
									aria-hidden
									className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-white/5 text-kumo-default"
								>
									<Users size={20} />
								</span>
							}
							title={
								<Link
									to={`${base}/${encodeURIComponent(group.id)}`}
									title={group.name}
									className="rounded-md after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-kumo-line"
								>
									{group.name}
								</Link>
							}
							detail={holds(group, names)}
						>
							<CaretRight aria-hidden size={16} className="text-kumo-subtle" />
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
		</div>
	);
}
