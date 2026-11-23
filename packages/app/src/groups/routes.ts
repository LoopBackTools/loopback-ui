import { Users } from "@phosphor-icons/react";
import { createElement } from "react";
import { useParams } from "react-router";
import type { ExtensionPage, MenuItem } from "../ports.ts";
import { GroupsPage } from "./list.tsx";

/** Where a workspace's groups are. */
const groupsPath = (workspace: string): string => `/w/${encodeURIComponent(workspace)}/groups`;

/** The Groups list, drawn for the workspace its route names, its rows linking under `base`. */
function ListRoute({ base }: { readonly base: string }) {
	const { space = "" } = useParams();

	return createElement(GroupsPage, {
		workspace: space,
		base: base.replace(":space", encodeURIComponent(space)),
	});
}

/**
 * The pages of a workspace's groups, for a deployment to mount where it likes: `base` is their route
 * pattern holding `:space`, such as `/w/:space/groups`. Each reads the workspace from the route and
 * draws inside the app, beside the list.
 */
export const groupsPages = (base: string): ReadonlyArray<ExtensionPage> => [
	{
		path: base,
		Page: () => createElement(ListRoute, { base }),
		signedIn: true,
		inApp: true,
	},
];

/** An entry for a menu that leads to the workspace's groups. */
export const groupsMenuItem = (workspace: string): MenuItem => ({
	label: "Groups",
	icon: Users,
	to: groupsPath(workspace),
});
