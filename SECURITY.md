# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub:
[report a vulnerability](https://github.com/LoopBackTools/loopback-ui/security/advisories/new), or **Report a
vulnerability** on the repository's **Security** tab. Do not open a public issue or pull request about
it.

Include what an attacker can do, the steps to reproduce it, and the version or commit you tested. Once
a fix is released, the advisory is published with credit to you, unless you'd rather not be named.

## Supported versions

Fixes go into the latest release.

## What to report

- **What agents send.** The inbox draws it as content and never runs it.
- **What the page loads.** An app that serves the inbox with `INBOX_POLICY`
  (`@loopbacktools/inbox/policy`) stops a markdown image or a Mermaid diagram from making the browser
  load an address the agent chose. Without a policy like it, opening an ask can do that.

A problem in the API or the server belongs in
[loopback-server](https://github.com/LoopBackTools/loopback-server/security/advisories/new). Not sure
which? Report it here.
