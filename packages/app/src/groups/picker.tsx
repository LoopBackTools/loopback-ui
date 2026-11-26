import type { Actor, Group } from "@loopbacktools/client";
import { MagnifyingGlass, Plus } from "@phosphor-icons/react";
import { useState } from "react";
import { Action, Field } from "../controls.tsx";
import { Avatar } from "../tiles.tsx";
import { matches, PAGE, pageOf } from "./paging.ts";

/**
 * Adds people to a group from the workspace's own: a button that opens a search over everyone the
 * deployment lists, each with Add, or the group's name where they are in it already. Only the people
 * listed are offered, so someone who left the workspace never is. It stays open to add several.
 */
export function AddPeople({
	group,
	people,
	onAdd,
}: {
	readonly group: Group;
	readonly people: ReadonlyArray<Actor>;
	readonly onAdd: (id: string) => void;
}) {
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [shown, setShown] = useState(PAGE);

	const inGroup = new Set(group.members);
	const found = people.filter((person) => matches(query, person.name));
	const { rows, more } = pageOf(found, shown);

	return (
		<div
			className="md:relative max-md:w-full"
			onKeyDown={(event) => {
				if (event.key === "Escape" && open) {
					event.stopPropagation();
					setOpen(false);
				}
			}}
		>
			<Action
				tone="primary"
				size="md"
				className="max-md:w-full"
				icon={<Plus size={14} weight="bold" />}
				onClick={() => {
					setQuery("");
					setShown(PAGE);
					setOpen(!open);
				}}
			>
				Add people
			</Action>
			{open ? (
				<div
					role="group"
					aria-label="Add people"
					className="surface-dock z-10 bg-[#25262C]! mt-2 flex max-h-[420px] w-full flex-col gap-1 overflow-y-auto rounded-[14px] p-2 md:absolute md:right-0 md:w-[400px]"
				>
					<div className="relative flex">
						<MagnifyingGlass
							aria-hidden
							size={16}
							className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-kumo-subtle"
						/>
						<Field
							label="Find someone to add"
							labelAt="hidden"
							type="search"
							placeholder="Find someone to add"
							autoFocus
							value={query}
							onChange={(event) => {
								setQuery(event.target.value);
								setShown(PAGE);
							}}
							className="w-full pl-10"
						/>
					</div>
					<ul aria-label="People to add" className="flex flex-col">
						{rows.map((person) => {
							const added = inGroup.has(person.id);

							return (
								<li key={person.id} className="flex h-[52px] items-center gap-3 rounded-lg px-3">
									<Avatar name={person.name} you={false} />
									<span
										title={person.name ?? person.id}
										className={`min-w-0 flex-1 truncate text-[16px] leading-[22px] ${
											added ? "text-kumo-subtle" : "text-kumo-default"
										}`}
									>
										{person.name ?? person.id}
									</span>
									{added ? (
										<span className="shrink-0 text-[15px] leading-[22px] whitespace-nowrap text-kumo-subtle">{`In ${group.name}`}</span>
									) : (
										<Action tone="ghost" size="sm" onClick={() => onAdd(person.id)}>
											Add
										</Action>
									)}
								</li>
							);
						})}
					</ul>
					{more === 0 ? null : (
						<div className="flex items-center justify-between gap-3 px-3 pt-1">
							<p className="text-[14px] leading-5 text-kumo-subtle">{`${rows.length} of ${found.length}`}</p>
							<Action tone="secondary" size="sm" onClick={() => setShown(shown + PAGE)}>
								{`Show ${more} more`}
							</Action>
						</div>
					)}
				</div>
			) : null}
		</div>
	);
}
