# Deskline

Deskline is a full-stack IT helpdesk built with React, TypeScript, ASP.NET Core 10 and PostgreSQL. Requesters can submit tickets, follow replies and view their own requests. Support agents can search and filter the shared queue, assign tickets, set their priority and status, and reply.

![Deskline agent view showing the ticket queue, status counters and filters](./deskline-preview.png)

## Run in GitHub Codespaces

Open a Codespace with .NET 10, Node.js 24, and Docker Compose. In the terminal, open the folder containing this README and run:

```bash
bash start.sh
```

The script starts PostgreSQL, builds the API, installs frontend dependencies and starts both servers. Leave the terminal running. Open **Ports → 5180 → Open in Browser**. If port 5180 is absent, add it using **Forward a Port**. Keep the port private for the demo.

Choose **Requester** or **Support agent** on the sign-in page. Use a different browser profile to keep both roles open at the same time. For a manual sign-in, the demo usernames are `alex`, `jordan`, and `sam`. All three use `deskline-demo`. Accounts and tickets are fictional. This demo has no registration or password recovery.

For local use on Linux or macOS, run the same command and open [http://localhost:5180](http://localhost:5180). Codespaces is the intended Windows workflow. Press **Ctrl+C** to stop both app servers. To stop the database as well, run `docker compose down`. Its volume keeps your data between runs.

## Try the workflow

1. Sign in as a requester and create a Network ticket called “VPN keeps disconnecting.”
2. Sign out, enter as a support agent, then find the ticket in the shared queue.
3. Assign it to Sam Patel, set the priority to High, change the status to In progress, and post a reply.
4. Return as the requester and open the ticket to see the changes and reply in **Activity**.

## Run the integration test

Open a second terminal in this project folder while the app is running:

```bash
node --test tests/api.test.mjs
```

The test creates a ticket in the demo database. It checks that anonymous requests are denied, requesters can only read or reply to their own tickets, agents can update tickets, and two concurrent edits of the same version produce one successful save and one HTTP 409 response.

## Implementation

- **Identity and permissions.** ASP.NET Core uses HTTP-only authentication cookies and the built-in password hasher. The API enforces agent permissions and requester ownership on each applicable endpoint. In Codespaces the auth cookie is restricted to HTTPS.
- **Concurrent edits.** Ticket updates check the edit version inside a PostgreSQL transaction with a row lock. The winning update and its activity record commit together. The other agent can reload the ticket before saving again.
- **Activity.** Replies and state changes appear in chronological order with an actor and timestamp. The ticket and its activity are read from the same database snapshot.
- **Development ports.** Vite uses 5180, the API uses 5081, and Compose publishes PostgreSQL on 5433. To pick another web port, run `HELPDESK_WEB_PORT=5182 bash start.sh` and open that port in Codespaces.
