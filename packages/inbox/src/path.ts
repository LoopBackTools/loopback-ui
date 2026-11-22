/** Where a file's name starts in its path, so the name can be set apart from its folder. */
export const splitPath = (path: string): { readonly folder: string; readonly name: string } => {
	const slash = path.lastIndexOf("/");

	return slash === -1
		? { folder: "", name: path }
		: { folder: path.slice(0, slash + 1), name: path.slice(slash + 1) };
};
