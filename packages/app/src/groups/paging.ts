/** How many rows a list shows, and how many more "Show more" adds. */
export const PAGE = 20;

/** A page of a list: its rows, and how many are left past them. */
export interface Paged<T> {
	readonly rows: ReadonlyArray<T>;
	readonly more: number;
}

/** The first `shown` of a list, and how many are left past them. */
export const pageOf = <T>(items: ReadonlyArray<T>, shown: number): Paged<T> => ({
	rows: items.slice(0, shown),
	more: Math.max(0, items.length - shown),
});

/**
 * Whether what someone typed finds a thing, by any of the words it goes by (a name, an email
 * address): a substring of one, whatever its case. Nothing typed finds everything.
 */
export const matches = (text: string, ...fields: ReadonlyArray<string | undefined>): boolean => {
	const wanted = text.trim().toLowerCase();

	return wanted === "" || fields.some((field) => field?.toLowerCase().includes(wanted) === true);
};
