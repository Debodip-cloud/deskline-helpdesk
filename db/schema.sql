CREATE TABLE IF NOT EXISTS accounts (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    username text NOT NULL UNIQUE,
    display_name text NOT NULL,
    role text NOT NULL CHECK (role IN ('requester', 'agent')),
    password_hash text NOT NULL,
    is_demo boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS tickets (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    subject text NOT NULL,
    description text NOT NULL,
    category text NOT NULL CHECK (category IN ('Hardware', 'Software', 'Access', 'Network', 'Other')),
    status text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'In progress', 'Resolved')),
    priority text NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Low', 'Normal', 'High', 'Urgent')),
    requester_id integer NOT NULL REFERENCES accounts(id),
    assignee_id integer REFERENCES accounts(id),
    version integer NOT NULL DEFAULT 1,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS activity (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ticket_id integer NOT NULL REFERENCES tickets(id),
    actor_id integer NOT NULL REFERENCES accounts(id),
    kind text NOT NULL CHECK (kind IN ('created', 'reply', 'updated')),
    body text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tickets_requester_idx ON tickets(requester_id);
CREATE INDEX IF NOT EXISTS activity_ticket_idx ON activity(ticket_id, id);
