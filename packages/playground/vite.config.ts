import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { preambleFromItsModule } from "@loopbacktools/app/vite";
import { INBOX_POLICY, policyHeader } from "@loopbacktools/inbox/policy";
import { defineConfig } from "vite";

/** The playground is served under the inbox's own policy, as a deployment serves its page. */
const headers = { "Content-Security-Policy": policyHeader(INBOX_POLICY) };

export default defineConfig({
	plugins: [react(), preambleFromItsModule(react.preambleCode), tailwindcss()],
	server: { headers },
	preview: { headers },
});
