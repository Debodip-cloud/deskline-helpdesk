using System.Data;
using Microsoft.AspNetCore.Identity;
using Npgsql;
using NpgsqlTypes;

record Account(int Id, string Name, string Role, string PasswordHash);
record Agent(int Id, string Name);
record Ticket(int Id, string Subject, string Description, string Category, string Status, string Priority,
    string Requester, int? AssigneeId, string? Assignee, int Version, DateTimeOffset UpdatedAt);
record Activity(string Kind, string Actor, string Body, DateTimeOffset CreatedAt);
record Detail(Ticket Ticket, IReadOnlyList<Activity> Activity);

enum UpdateResult { Saved, Missing, Stale, InvalidAgent }

sealed class TicketStore(NpgsqlDataSource database)
{
    public static readonly string[] Categories = ["Hardware", "Software", "Access", "Network", "Other"];
    public static readonly string[] Statuses = ["Open", "In progress", "Resolved"];
    public static readonly string[] Priorities = ["Low", "Normal", "High", "Urgent"];
    private const string TicketQuery = """
        SELECT t.id, t.subject, t.description, t.category, t.status, t.priority, r.display_name,
               t.assignee_id, a.display_name, t.version, t.updated_at
        FROM tickets t JOIN accounts r ON r.id = t.requester_id
        LEFT JOIN accounts a ON a.id = t.assignee_id
        """;

    public async Task InitializeAsync(bool demo, PasswordHasher<string> passwords, CancellationToken ct)
    {
        var sql = await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "schema.sql"), ct);
        await using var connection = await database.OpenConnectionAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        await using var schema = new NpgsqlCommand("SELECT pg_advisory_xact_lock(417514);\n" + sql, connection, transaction);
        await schema.ExecuteNonQueryAsync(ct);

        if (demo)
        {
            foreach (var (username, name, role) in new[]
            {
                ("alex", "Alex Morgan", "requester"),
                ("jordan", "Jordan Lee", "requester"),
                ("sam", "Sam Patel", "agent"),
            })
            {
                await using var account = new NpgsqlCommand("""
                    INSERT INTO accounts (username, display_name, role, password_hash, is_demo)
                    VALUES (@username, @name, @role, @password, true) ON CONFLICT (username) DO NOTHING
                    """, connection, transaction);
                account.Parameters.AddWithValue("username", username);
                account.Parameters.AddWithValue("name", name);
                account.Parameters.AddWithValue("role", role);
                account.Parameters.AddWithValue("password", passwords.HashPassword(username, "deskline-demo"));
                await account.ExecuteNonQueryAsync(ct);
            }

            await using var seed = new NpgsqlCommand("""
                WITH sample AS (
                    SELECT * FROM (VALUES
                        ('alex', 'VPN disconnects after sign-in', 'The connection drops a few seconds after I sign in. I have restarted the laptop and tried another network.', 'Network', 'In progress', 'High', 'sam', 5),
                        ('alex', 'Request access to the shared drive', 'Please grant access to the shared project drive so I can review onboarding documents.', 'Access', 'Open', 'Normal', NULL, 3),
                        ('alex', 'Second monitor is flickering', 'The external display flickers throughout the day, even after changing the HDMI cable.', 'Hardware', 'Open', 'Normal', NULL, 2),
                        ('jordan', 'Cannot print from the design studio', 'The shared printer shows as offline on my workstation. It was working yesterday.', 'Hardware', 'Open', 'Urgent', NULL, 1),
                        ('jordan', 'Spreadsheet add-in will not load', 'The add-in is missing from the ribbon after the latest office update.', 'Software', 'Resolved', 'Low', 'sam', 8)
                    ) AS s(username, subject, description, category, status, priority, assigned, hours_ago)
                ), inserted AS (
                    INSERT INTO tickets (subject, description, category, status, priority, requester_id, assignee_id, updated_at)
                    SELECT s.subject, s.description, s.category, s.status, s.priority, r.id, a.id,
                           now() - s.hours_ago * interval '1 hour'
                    FROM sample s JOIN accounts r ON r.username = s.username
                    LEFT JOIN accounts a ON a.username = s.assigned
                    WHERE NOT EXISTS (SELECT 1 FROM tickets)
                    RETURNING id, requester_id, updated_at
                )
                INSERT INTO activity (ticket_id, actor_id, kind, body, created_at)
                SELECT id, requester_id, 'created', 'Opened the ticket.', updated_at FROM inserted;
                """, connection, transaction);
            await seed.ExecuteNonQueryAsync(ct);
        }
        await transaction.CommitAsync(ct);
    }

    public async Task<Account?> FindAccountAsync(string username, bool allowDemo, CancellationToken ct)
    {
        await using var command = database.CreateCommand(
            "SELECT id, display_name, role, password_hash FROM accounts WHERE username = @username AND (@allowDemo OR NOT is_demo)");
        command.Parameters.AddWithValue("username", username);
        command.Parameters.AddWithValue("allowDemo", allowDemo);
        await using var reader = await command.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct) ? new Account(reader.GetInt32(0), reader.GetString(1),
            reader.GetString(2), reader.GetString(3)) : null;
    }

    public async Task<IReadOnlyList<Agent>> AgentsAsync(CancellationToken ct)
    {
        await using var command = database.CreateCommand(
            "SELECT id, display_name FROM accounts WHERE role = 'agent' ORDER BY display_name");
        await using var reader = await command.ExecuteReaderAsync(ct);
        var agents = new List<Agent>();
        while (await reader.ReadAsync(ct)) agents.Add(new Agent(reader.GetInt32(0), reader.GetString(1)));
        return agents;
    }

    public async Task<IReadOnlyList<Ticket>> ListAsync(Viewer viewer, CancellationToken ct)
    {
        await using var command = database.CreateCommand(TicketQuery + """
             WHERE (@isAgent OR t.requester_id = @userId) ORDER BY t.updated_at DESC, t.id DESC
            """);
        AddViewer(command, viewer);
        await using var reader = await command.ExecuteReaderAsync(ct);
        var tickets = new List<Ticket>();
        while (await reader.ReadAsync(ct)) tickets.Add(ReadTicket(reader));
        return tickets;
    }

    public async Task<Detail?> DetailAsync(int id, Viewer viewer, CancellationToken ct)
    {
        await using var connection = await database.OpenConnectionAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);
        await using var command = new NpgsqlCommand(TicketQuery + """
             WHERE t.id = @id AND (@isAgent OR t.requester_id = @userId)
            """, connection, transaction);
        command.Parameters.AddWithValue("id", id);
        AddViewer(command, viewer);

        Ticket ticket;
        await using (var reader = await command.ExecuteReaderAsync(ct))
        {
            if (!await reader.ReadAsync(ct)) return null;
            ticket = ReadTicket(reader);
        }

        await using var history = new NpgsqlCommand("""
            SELECT h.kind, a.display_name, h.body, h.created_at
            FROM activity h JOIN accounts a ON a.id = h.actor_id
            WHERE h.ticket_id = @id ORDER BY h.id
            """, connection, transaction);
        history.Parameters.AddWithValue("id", id);
        var entries = new List<Activity>();
        await using (var reader = await history.ExecuteReaderAsync(ct))
        {
            while (await reader.ReadAsync(ct))
                entries.Add(new Activity(reader.GetString(0), reader.GetString(1), reader.GetString(2),
                    reader.GetFieldValue<DateTimeOffset>(3)));
        }
        await transaction.CommitAsync(ct);
        return new(ticket, entries);
    }

    public async Task<int> CreateAsync(int requester, string subject, string description, string category, CancellationToken ct)
    {
        await using var connection = await database.OpenConnectionAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        await using var command = new NpgsqlCommand("""
            INSERT INTO tickets (requester_id, subject, description, category)
            VALUES (@requester, @subject, @description, @category) RETURNING id
            """, connection, transaction);
        command.Parameters.AddWithValue("requester", requester);
        command.Parameters.AddWithValue("subject", subject);
        command.Parameters.AddWithValue("description", description);
        command.Parameters.AddWithValue("category", category);
        var id = (int)(await command.ExecuteScalarAsync(ct))!;
        await RecordAsync(connection, transaction, id, requester, "created", "Opened the ticket.", ct);
        await transaction.CommitAsync(ct);
        return id;
    }

    public async Task<bool> ReplyAsync(int id, Viewer viewer, string body, CancellationToken ct)
    {
        await using var connection = await database.OpenConnectionAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        await using var command = new NpgsqlCommand("""
            UPDATE tickets SET updated_at = clock_timestamp()
            WHERE id = @id AND (@isAgent OR requester_id = @userId)
            """, connection, transaction);
        command.Parameters.AddWithValue("id", id);
        AddViewer(command, viewer);
        if (await command.ExecuteNonQueryAsync(ct) == 0) return false;
        await RecordAsync(connection, transaction, id, viewer.Id, "reply", body, ct);
        await transaction.CommitAsync(ct);
        return true;
    }

    public async Task<UpdateResult> UpdateAsync(int id, int actor, UpdateTicket input, CancellationToken ct)
    {
        await using var connection = await database.OpenConnectionAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        await using var select = new NpgsqlCommand(TicketQuery + " WHERE t.id = @id FOR UPDATE OF t", connection, transaction);
        select.Parameters.AddWithValue("id", id);

        Ticket current;
        await using (var reader = await select.ExecuteReaderAsync(ct))
        {
            if (!await reader.ReadAsync(ct)) return UpdateResult.Missing;
            current = ReadTicket(reader);
        }
        if (current.Version != input.Version) return UpdateResult.Stale;
        var changes = new List<string>();
        if (input.Status != current.Status) changes.Add($"Status changed from {current.Status} to {input.Status}.");
        if (input.Priority != current.Priority) changes.Add($"Priority changed from {current.Priority} to {input.Priority}.");
        if (input.AssigneeId != current.AssigneeId)
        {
            string? name = null;
            if (input.AssigneeId is int agentId)
            {
                await using var agent = new NpgsqlCommand(
                    "SELECT display_name FROM accounts WHERE id = @id AND role = 'agent'", connection, transaction);
                agent.Parameters.AddWithValue("id", agentId);
                name = await agent.ExecuteScalarAsync(ct) as string;
                if (name is null) return UpdateResult.InvalidAgent;
            }
            changes.Add(name is null ? $"Unassigned from {current.Assignee}." : $"Assigned to {name}.");
        }
        if (changes.Count == 0) return UpdateResult.Saved;

        await using var update = new NpgsqlCommand("""
            UPDATE tickets SET status = @status, priority = @priority, assignee_id = @assignee,
                               version = version + 1, updated_at = clock_timestamp()
            WHERE id = @id
            """, connection, transaction);
        update.Parameters.AddWithValue("id", id);
        update.Parameters.AddWithValue("status", input.Status!);
        update.Parameters.AddWithValue("priority", input.Priority!);
        update.Parameters.Add("assignee", NpgsqlDbType.Integer).Value = (object?)input.AssigneeId ?? DBNull.Value;
        await update.ExecuteNonQueryAsync(ct);
        await RecordAsync(connection, transaction, id, actor, "updated", string.Join(" ", changes), ct);
        await transaction.CommitAsync(ct);
        return UpdateResult.Saved;
    }

    private static async Task RecordAsync(NpgsqlConnection connection, NpgsqlTransaction transaction,
        int ticket, int actor, string kind, string body, CancellationToken ct)
    {
        await using var activity = new NpgsqlCommand("""
            INSERT INTO activity (ticket_id, actor_id, kind, body)
            VALUES (@ticket, @actor, @kind, @body)
            """, connection, transaction);
        activity.Parameters.AddWithValue("ticket", ticket);
        activity.Parameters.AddWithValue("actor", actor);
        activity.Parameters.AddWithValue("kind", kind);
        activity.Parameters.AddWithValue("body", body);
        await activity.ExecuteNonQueryAsync(ct);
    }

    private static void AddViewer(NpgsqlCommand command, Viewer viewer)
    {
        command.Parameters.AddWithValue("userId", viewer.Id);
        command.Parameters.AddWithValue("isAgent", viewer.IsAgent);
    }

    private static Ticket ReadTicket(NpgsqlDataReader reader) => new(reader.GetInt32(0), reader.GetString(1),
        reader.GetString(2), reader.GetString(3), reader.GetString(4), reader.GetString(5), reader.GetString(6),
        reader.IsDBNull(7) ? null : reader.GetInt32(7), reader.IsDBNull(8) ? null : reader.GetString(8),
        reader.GetInt32(9), reader.GetFieldValue<DateTimeOffset>(10));
}
