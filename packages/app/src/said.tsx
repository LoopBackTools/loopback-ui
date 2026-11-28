/**
 * What went wrong, where it went wrong: under the field, or above the buttons that would try again.
 * Assistive technology says it as it shows.
 */
export function Failed({ children }: { readonly children: string }) {
	return (
		<p role="alert" className="text-[15px] leading-[22px] text-kumo-danger">
			{children}
		</p>
	);
}

/** That something went through, where it did: "Saved." */
export function Done({ children }: { readonly children: string }) {
	return <output className="block text-[15px] leading-[22px] text-kumo-subtle">{children}</output>;
}
