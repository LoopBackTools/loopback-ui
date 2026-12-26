/** Values by key that a view can follow: every view of one sees what another has made of it. */
export interface Kept<T> {
	readonly get: (key: string) => T | undefined;
	readonly set: (key: string, value: T) => void;
	readonly delete: (key: string) => void;
	readonly keys: () => ReadonlyArray<string>;
	/** Calls `hear` after every change, until what it answers is called: `useSyncExternalStore`'s. */
	readonly follow: (hear: () => void) => () => void;
}

export const newKept = <T>(): Kept<T> => {
	const values = new Map<string, T>();
	const hearing = new Set<() => void>();

	const changed = () => {
		for (const hear of hearing) {
			hear();
		}
	};

	return {
		get: (key) => values.get(key),
		set: (key, value) => {
			values.set(key, value);
			changed();
		},
		delete: (key) => {
			if (values.delete(key)) {
				changed();
			}
		},
		keys: () => [...values.keys()],
		follow: (hear) => {
			hearing.add(hear);

			return () => {
				hearing.delete(hear);
			};
		},
	};
};
