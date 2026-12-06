import { createContext, use } from "react";
import type { Accounts } from "./ports.ts";

/** The accounts signed in in this browser, as every page reads them, and a switch between them. */
export interface AccountsHere {
	/**
	 * As `Session.useAccounts` gives them, each sign-out forgetting that account's drafts: `undefined`
	 * while being found out, and `null` where the deployment keeps one account.
	 */
	readonly accounts: Accounts | null | undefined;
	/** The account being switched to, by its id, until it is the one in use. */
	readonly switching: string | undefined;
	/** Switches to another account, by its id, going first to `path` where one is given. */
	readonly switchTo: (account: string, path?: string) => void;
}

export const AccountsContext = createContext<AccountsHere>({
	accounts: null,
	switching: undefined,
	switchTo: () => undefined,
});

/** The accounts signed in in this browser, and a switch between them. */
export const useAccountsHere = (): AccountsHere => use(AccountsContext);
