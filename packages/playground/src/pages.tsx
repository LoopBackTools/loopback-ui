import { Page, Section, workspacePath } from "@loopbacktools/app";
import { useParams } from "react-router";

/** People in the playground's team workspace, as a deployment's settings would list them. */
const PEOPLE = [
	{ name: "Sam Rivera", email: "sam@bisonlabs.dev", role: "Owner", you: true },
	{ name: "Priya Shah", email: "priya@bisonlabs.dev", role: "Admin", you: false },
	{ name: "Tom Okafor", email: "tom@bisonlabs.dev", role: "Member", you: false },
	{ name: "Lena Fischer", email: "lena@bisonlabs.dev", role: "Member", you: false },
] as const;

const FIELD =
	"flex h-[46px] flex-1 items-center rounded-[10px] border border-(--loopback-field-edge) bg-(--loopback-field) px-3.5 text-[16px] text-kumo-default";
const SECONDARY =
	"h-[46px] rounded-lg border border-(--loopback-button-edge) bg-(--loopback-button) px-4 text-[15px] font-medium text-kumo-default";

/** A workspace's settings, as a deployment draws them in the app: hosted's, in outline. */
export function Settings() {
	const { workspace = "" } = useParams();
	return (
		<Page
			back={{ to: workspacePath(workspace), label: "Back to the inbox" }}
			title="Bison Labs"
			description="Everyone in a workspace sees and answers what its agents ask."
		>
			<Section title="Name">
				<div className="flex gap-2.5">
					<span className={FIELD}>Bison Labs</span>
					<button type="button" className={SECONDARY}>
						Save
					</button>
				</div>
			</Section>
			<Section
				title="Members"
				description="Owners and admins invite people and manage roles. Owners can delete the workspace."
			>
				<ul className="flex flex-col overflow-hidden rounded-xl border border-(--loopback-field-edge)">
					{PEOPLE.map((person) => (
						<li
							key={person.email}
							className="flex items-center gap-3.5 border-b border-kumo-hairline px-4 py-3 last:border-b-0"
						>
							<span className="flex min-w-0 flex-1 flex-col">
								<span className="text-[16px] font-semibold text-kumo-default">
									{person.name}
									{person.you ? <span className="font-normal text-kumo-subtle"> (you)</span> : null}
								</span>
								<span className="text-[14px] text-kumo-subtle">{person.email}</span>
							</span>
							<span className="w-32 text-[15px] text-kumo-default">{person.role}</span>
						</li>
					))}
				</ul>
			</Section>
			<Section
				title="Delete this workspace"
				description="It leaves your list at once. Everyone in it loses access within five minutes, and its agents are disconnected. This cannot be undone."
				danger
			>
				<div className="flex gap-2.5">
					<span className={`${FIELD} text-kumo-placeholder`}>Type Bison Labs to confirm</span>
				</div>
			</Section>
		</Page>
	);
}

/** The person's account, as a deployment draws it in the app: hosted's, in outline. */
export function Account() {
	return (
		<Page
			back={{ to: "/", label: "Back to the inbox" }}
			title="Your account"
			description="Signed in as sam@bisonlabs.dev."
		>
			<Section
				title="You"
				description="Your name is shown on what you answer, and on what your agents ask."
			>
				<div className="flex gap-2.5">
					<span className={FIELD}>Sam Rivera</span>
					<button type="button" className={SECONDARY}>
						Save
					</button>
				</div>
			</Section>
			<Section
				title="Connected agents"
				description="Agents you signed in to Loopback, and the workspace each asks in."
			>
				<p className="text-[16px] text-kumo-default">Claude Code · asks in Bison Labs</p>
			</Section>
		</Page>
	);
}
