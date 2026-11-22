import {
	Action,
	Avatar,
	Field,
	IconTile,
	Line,
	Page,
	Row,
	Rows,
	Section,
	Select,
	Switch,
} from "@loopbacktools/app";
import { inboxPath } from "@loopbacktools/client";
import { Key, TerminalWindow } from "@phosphor-icons/react";
import { useState } from "react";
import { useParams } from "react-router";

/** People in the playground's team workspace, as a deployment's settings would list them. */
const PEOPLE = [
	{ name: "Sam Rivera", email: "sam@bisonlabs.dev", role: "owner", you: true },
	{ name: "Priya Shah", email: "priya@bisonlabs.dev", role: "admin", you: false },
	{ name: "Tom Okafor", email: "tom@bisonlabs.dev", role: "member", you: false },
	{ name: "Lena Fischer", email: "lena@bisonlabs.dev", role: "member", you: false },
] as const;

const ROLES = [
	{ value: "owner", label: "Owner" },
	{ value: "admin", label: "Admin" },
	{ value: "member", label: "Member" },
] as const;

/** A workspace's settings, as a deployment draws them in the app: hosted's, from its design. */
export function Settings() {
	const { space: workspace = "" } = useParams();
	const [sharing, setSharing] = useState(false);
	const [invite, setInvite] = useState("member");
	const [confirm, setConfirm] = useState("");

	return (
		<Page
			back={{ to: inboxPath(workspace), label: "Back to the inbox" }}
			title="Bison Labs"
			description="Everyone in a workspace sees and answers what its agents ask."
		>
			<Section title="Name">
				<Line>
					<Field label="Name" labelAt="hidden" defaultValue="Bison Labs" />
					<Action tone="secondary" size="md">
						Save
					</Action>
				</Line>
			</Section>
			<Section
				title="Share questions and answers"
				description={
					<>
						Off by default. When it&apos;s on, the text of what agents ask here and how people reply
						is shared with Loopback to help improve it. It&apos;s scrubbed of secrets such as keys
						and passwords, then encrypted under a key kept for this workspace. Turning it off
						deletes that key, which makes everything shared unreadable within 30 days.{" "}
						<a href="https://loopback.tools/privacy">Privacy policy</a>
					</>
				}
				action={
					<Switch label="Share questions and answers" checked={sharing} onChange={setSharing} />
				}
				actionAt="heading"
			/>
			<Section
				title="Members"
				description="Owners and admins invite people and manage roles. Owners can delete the workspace."
			>
				<Line>
					<Field
						label="Invite by email"
						labelAt="hidden"
						type="email"
						placeholder="Invite by email: name@company.com"
					/>
					<Select label="Their role" value={invite} options={ROLES} onChange={setInvite} />
					<Action tone="primary" size="md">
						Send invite
					</Action>
				</Line>
				<Rows label="Members">
					{PEOPLE.map((person) => (
						<Row
							key={person.email}
							lead={<Avatar name={person.name} you={person.you} size="md" />}
							title={person.name}
							{...(person.you ? { note: "(you)" } : {})}
							detail={person.email}
						>
							<Select
								label={`${person.name}'s role`}
								size="sm"
								value={person.role}
								options={ROLES}
								onChange={() => {}}
							/>
							{person.you ? (
								<span className="w-24" />
							) : (
								<Action tone="ghost" size="sm" className="w-24">
									Remove
								</Action>
							)}
						</Row>
					))}
				</Rows>
			</Section>
			<Section title="Invitations" description="Each link works for 48 hours.">
				<Rows>
					<Row title="dev@acme.example" detail="Member · sent by Priya · 31 hours left">
						<Action tone="ghost" size="sm" className="w-24">
							Cancel
						</Action>
					</Row>
				</Rows>
			</Section>
			<Section
				title="Leave this workspace"
				description="You stop seeing its inbox, and agents you connected to it lose access."
				action={
					<Action tone="secondary" size="sm">
						Leave
					</Action>
				}
			/>
			<Section
				title="Delete this workspace"
				description="It leaves your list at once. Everyone in it loses access within five minutes, and its agents are disconnected. Every ask, answer and image in it is erased a few minutes after that. This cannot be undone."
				danger
			>
				<Line>
					<Field
						label="Type Bison Labs to confirm"
						labelAt="hidden"
						placeholder="Type Bison Labs to confirm"
						value={confirm}
						onChange={(event) => setConfirm(event.target.value)}
					/>
					<Action tone="danger" size="md" disabled={confirm !== "Bison Labs"}>
						Delete workspace
					</Action>
				</Line>
			</Section>
		</Page>
	);
}

/** The person's account, as a deployment draws it in the app: hosted's, from its design. */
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
				<Line>
					<Field label="Name" labelAt="beside" defaultValue="Sam Rivera" />
					<Action tone="secondary" size="md" className="w-24">
						Save
					</Action>
				</Line>
				<Line>
					<Field label="Email" labelAt="beside" readOnly value="sam@bisonlabs.dev" />
					<Action tone="secondary" size="md" className="w-24">
						Change
					</Action>
				</Line>
			</Section>
			<Section
				title="Passkeys"
				description="Sign in with your password manager, fingerprint or face instead of an email link."
				action={
					<Action tone="secondary" size="sm">
						Add a passkey
					</Action>
				}
			>
				<Rows label="Passkeys">
					<Row
						lead={<Key size={20} className="shrink-0 text-(--loopback-body)" />}
						title="iCloud Keychain"
						detail="Added 3 Nov · last used today"
					>
						<Action tone="ghost" size="sm" className="w-24">
							Remove
						</Action>
					</Row>
					<Row
						lead={<Key size={20} className="shrink-0 text-(--loopback-body)" />}
						title="1Password"
						detail="Added 12 Oct · last used 9 days ago"
					>
						<Action tone="ghost" size="sm" className="w-24">
							Remove
						</Action>
					</Row>
				</Rows>
			</Section>
			<Section
				title="Connected agents"
				description="Agents you signed in to Loopback, and the workspace each asks in. Disconnecting one cuts it off within five minutes; it can connect again, asking you first."
			>
				<Rows label="Connected agents">
					<Row
						lead={
							<IconTile>
								<TerminalWindow size={18} />
							</IconTile>
						}
						title="Claude Code"
						detail="Asks in Bison Labs · connected 2 days ago"
					>
						<Action tone="ghost" size="sm" className="w-28">
							Disconnect
						</Action>
					</Row>
				</Rows>
			</Section>
		</Page>
	);
}
