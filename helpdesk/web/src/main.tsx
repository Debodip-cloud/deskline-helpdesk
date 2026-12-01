import { useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft, ArrowRight, CheckCircle2, ChevronRight, CircleHelp, Clock3, Headphones,
  Inbox, Layers3, LogOut, MessageSquare, Plus, Search, Settings2, Ticket as TicketIcon,
} from 'lucide-react';
import './styles.css';

const categories = ['Hardware', 'Software', 'Access', 'Network', 'Other'];
const statuses = ['Open', 'In progress', 'Resolved'];
const priorities = ['Low', 'Normal', 'High', 'Urgent'];
type Viewer = { id: number; name: string; isAgent: boolean };
type Ticket = {
  id: number; subject: string; description: string; category: string; status: string;
  priority: string; requester: string; assigneeId: number | null; assignee: string | null;
  version: number; updatedAt: string;
};
type Entry = { kind: string; actor: string; body: string; createdAt: string };
type Detail = { ticket: Ticket; activity: Entry[] };
type Agent = { id: number; name: string };
type Page = 'queue' | 'new' | number;
const timestamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const ticketNumber = (id: number) => `IT-${String(id).padStart(3, '0')}`;

class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function api<T>(path: string, method = 'GET', data?: object): Promise<T> {
  const response = await fetch('/api' + path, {
    method,
    headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json', 'X-Deskline-Request': '1' },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new ApiError(response.status, payload?.message ?? 'The request could not be completed.');
  }
  return response.status === 204 ? undefined as T : response.json();
}

function Brand() {
  return <div className="brand"><span className="brand-icon"><Headphones size={21} aria-hidden="true" /></span><span>Deskline<small>IT helpdesk</small></span></div>;
}

function LoginScreen({ onLogin }: { onLogin: (viewer: Viewer) => void }) {
  const [demo, setDemo] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void api<{ enabled: boolean }>('/demo').then(result => setDemo(result.enabled)).catch(() => {}); }, []);

  async function login(username: string, password: string) {
    setBusy(true);
    setError('');
    try { onLogin(await api<Viewer>('/login', 'POST', { username, password })); }
    catch (reason) {
      setError(reason instanceof ApiError && reason.status === 401 ? 'The username or password is incorrect.' : 'Could not sign in. Try again.');
    } finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void login(String(fields.get('username')), String(fields.get('password')));
  }

  return <main className="sign-in">
    <div className="sign-in-brand"><Brand /><div><Headphones className="hero-icon" strokeWidth={1.15} aria-hidden="true" /><h1>IT support</h1><p>Report an issue, follow replies, and see when it’s resolved.</p></div></div>
    <div className="sign-in-form">
      <h2>Sign in</h2>
      <form onSubmit={submit} className="form">
        <label>Username<input name="username" required maxLength={60} autoComplete="username" /></label>
        <label>Password<input name="password" type="password" required maxLength={128} autoComplete="current-password" /></label>
        <button className="primary" disabled={busy}>Sign in <ArrowRight size={17} aria-hidden="true" /></button>
      </form>
      {demo && <div className="demo-options">
        <h3>Try a demo account</h3>
        <button className="secondary" disabled={busy} onClick={() => login('alex', 'deskline-demo')}>Requester <ChevronRight size={16} aria-hidden="true" /></button>
        <button className="secondary" disabled={busy} onClick={() => login('sam', 'deskline-demo')}>Support agent <ChevronRight size={16} aria-hidden="true" /></button>
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  </main>;
}

function App() {
  const [viewer, setViewer] = useState<Viewer | null>();
  const [startupError, setStartupError] = useState(false);
  async function checkSession() {
    setStartupError(false);
    try { setViewer(await api<Viewer>('/me')); }
    catch (error) {
      if (error instanceof ApiError && error.status === 401) setViewer(null);
      else setStartupError(true);
    }
  }
  useEffect(() => { void checkSession(); }, []);
  if (startupError) return <main className="startup"><p role="alert">Deskline could not reach the API.</p><button className="secondary" onClick={checkSession}>Try again</button></main>;
  if (viewer === undefined) return <p className="startup" role="status">Loading Deskline…</p>;
  if (!viewer) return <LoginScreen onLogin={setViewer} />;
  return <Workspace viewer={viewer} onLogout={() => setViewer(null)} />;
}

function Workspace({ viewer, onLogout }: { viewer: Viewer; onLogout: () => void }) {
  const [page, setPage] = useState<Page>('queue');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const queueTitle = viewer.isAgent ? 'Ticket queue' : 'My tickets';
  const initials = viewer.name.split(' ').map(word => word[0]).slice(0, 2).join('');

  function go(next: Page) { setPage(next); setNotice(''); setError(''); }
  async function logout() {
    try { await api('/logout', 'POST'); onLogout(); }
    catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) onLogout();
      else setError('Could not sign out. Try again.');
    }
  }
  function report(reason: unknown) {
    if (reason instanceof ApiError && reason.status === 401) { onLogout(); return; }
    setError(reason instanceof Error ? reason.message : 'Something went wrong.');
  }

  return <div className="app-shell">
    <aside className="sidebar">
      <Brand />
      <nav aria-label="Helpdesk navigation">
        <button aria-current={page === 'queue' ? 'page' : undefined} onClick={() => go('queue')}><Inbox size={19} aria-hidden="true" />{queueTitle}</button>
        <button aria-current={page === 'new' ? 'page' : undefined} onClick={() => go('new')}><Plus size={19} aria-hidden="true" />New ticket</button>
      </nav>
      <div className="account">
        <span className="avatar" aria-hidden="true">{initials}</span>
        <span className="account-name">{viewer.name}<small>{viewer.isAgent ? 'Support agent' : 'Requester'}</small></span>
        <button className="icon-button" onClick={logout} aria-label="Sign out" title="Sign out"><LogOut size={18} /></button>
      </div>
    </aside>
    <div className="workspace">
      <header className="topbar"><CircleHelp size={18} aria-hidden="true" /><span>IT Helpdesk</span><ChevronRight size={14} aria-hidden="true" /><strong>{page === 'new' ? 'New ticket' : page === 'queue' ? queueTitle : ticketNumber(page)}</strong></header>
      <main className="content">
        {error && <p className="error" role="alert">{error}</p>}
        {notice && <p className="success" role="status"><CheckCircle2 size={18} aria-hidden="true" />{notice}</p>}
        {page === 'queue' && <Queue viewer={viewer} title={queueTitle} go={go} report={report} />}
        {page === 'new' && <NewTicket create={id => { go(id); setNotice('Ticket submitted.'); }} back={() => go('queue')} report={report} />}
        {typeof page === 'number' && <TicketDetail key={page} id={page} viewer={viewer} back={() => go('queue')} report={report}
          notify={message => { setError(''); setNotice(message); }} clear={() => { setError(''); setNotice(''); }} />}
      </main>
    </div>
  </div>;
}

function Queue({ viewer, title, go, report }: { viewer: Viewer; title: string; go: (page: Page) => void; report: (reason: unknown) => void }) {
  const [tickets, setTickets] = useState<Ticket[]>();
  const [status, setStatus] = useState('All statuses');
  const [priority, setPriority] = useState('All priorities');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    void api<Ticket[]>('/tickets').then(data => { if (active) setTickets(data); })
      .catch(reason => { if (active) report(reason); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const visible = tickets?.filter(ticket => (status === 'All statuses' || ticket.status === status) &&
    (priority === 'All priorities' || ticket.priority === priority) &&
    `${ticketNumber(ticket.id)} ${ticket.subject} ${ticket.requester} ${ticket.category}`.toLowerCase().includes(query.trim().toLowerCase()));

  return <>
    <div className="page-heading"><div><h1>{title}</h1><p>{viewer.isAgent ? 'Review, assign and resolve support requests.' : 'Track your support requests and replies.'}</p></div>
      <button className="primary" onClick={() => go('new')}><Plus size={18} aria-hidden="true" />New ticket</button></div>
    <div className="metrics">
      {([['All statuses', 'All tickets', Layers3], ['Open', 'Open', TicketIcon], ['In progress', 'In progress', Clock3], ['Resolved', 'Resolved', CheckCircle2]] as const).map(([value, label, Icon], i) =>
        <button key={value} className={`metric metric-${i}`} onClick={() => setStatus(value)} aria-pressed={status === value}>
          <span className="metric-icon"><Icon size={19} aria-hidden="true" /></span><span>{label}<strong>{tickets ? tickets.filter(ticket => value === 'All statuses' || ticket.status === value).length : '—'}</strong></span>
        </button>)}
    </div>
    <section className="panel" aria-labelledby="tickets-heading">
      <div className="panel-heading"><h2 id="tickets-heading">Tickets</h2>{visible && <span className="count">{visible.length}</span>}</div>
      <div className="filters">
        <label className="search"><Search size={18} aria-hidden="true" /><span className="sr-only">Search tickets</span><input placeholder="Search tickets" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <div><select aria-label="Status" value={status} onChange={event => setStatus(event.target.value)}>{['All statuses', ...statuses].map(value => <option key={value}>{value}</option>)}</select></div>
        <div><select aria-label="Priority" value={priority} onChange={event => setPriority(event.target.value)}>{['All priorities', ...priorities].map(value => <option key={value}>{value}</option>)}</select></div>
      </div>
      {loading && <p className="empty" role="status">Loading tickets…</p>}
      {visible?.length === 0 && <p className="empty">No tickets match your filters.</p>}
      {Boolean(visible?.length) && <div className="table-wrap"><table>
        <thead><tr><th scope="col">Ticket</th><th scope="col">Status</th><th scope="col">Priority</th><th scope="col">Assigned to</th><th scope="col">Updated</th></tr></thead>
        <tbody>{visible!.map(ticket => <tr key={ticket.id}>
          <td><button className="ticket-link" onClick={() => go(ticket.id)}>{ticket.subject}</button><small>{ticketNumber(ticket.id)} · {ticket.category}{viewer.isAgent ? ` · ${ticket.requester}` : ''}</small></td>
          <td><Status value={ticket.status} /></td><td><span className={`priority priority-${ticket.priority.toLowerCase()}`}>{ticket.priority}</span></td>
          <td>{ticket.assignee ?? 'Unassigned'}</td><td>{date.format(new Date(ticket.updatedAt))}</td>
        </tr>)}</tbody>
      </table></div>}
    </section>
  </>;
}

function Status({ value }: { value: string }) { return <span className={`status status-${value.toLowerCase().replace(' ', '-')}`}>{value}</span>; }

function NewTicket({ create, back, report }: { create: (id: number) => void; back: () => void; report: (reason: unknown) => void }) {
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    try { const { id } = await api<{ id: number }>('/tickets', 'POST', Object.fromEntries(fields)); create(id); }
    catch (error) { report(error); }
    finally { setBusy(false); }
  }
  return <>
    <button className="back" onClick={back}><ArrowLeft size={17} aria-hidden="true" />Back to tickets</button>
    <div className="page-heading"><div><h1>New ticket</h1><p>Describe the issue so IT support can help.</p></div></div>
    <form className="panel form padded narrow" onSubmit={submit}>
      <label>Subject<input name="subject" required minLength={5} maxLength={100} placeholder="E.g. Unable to connect to Wi-Fi" /></label>
      <label>Category<select name="category" aria-label="Category">{categories.map(category => <option key={category}>{category}</option>)}</select></label>
      <label>Description<textarea name="description" required minLength={10} maxLength={3000} rows={6} /></label>
      <button className="primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit ticket'}<ArrowRight size={17} aria-hidden="true" /></button>
    </form>
  </>;
}

function TicketDetail({ id, viewer, back, report, notify, clear }: {
  id: number; viewer: Viewer; back: () => void; report: (reason: unknown) => void;
  notify: (message: string) => void; clear: () => void;
}) {
  const [detail, setDetail] = useState<Detail>();
  const [agents, setAgents] = useState<Agent[]>();
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  async function refresh() { setDetail(await api<Detail>(`/tickets/${id}`)); }
  useEffect(() => {
    let active = true;
    void api<Detail>(`/tickets/${id}`).then(data => { if (active) setDetail(data); })
      .catch(reason => { if (active) report(reason); }).finally(() => { if (active) setLoading(false); });
    if (viewer.isAgent)
      void api<Agent[]>('/agents').then(data => { if (active) setAgents(data); }).catch(reason => { if (active) report(reason); });
    return () => { active = false; };
  }, [id, viewer.isAgent]);

  async function postReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clear();
    setBusy(true);
    try {
      await api(`/tickets/${id}/replies`, 'POST', { body: reply });
      setReply('');
      await refresh();
      notify('Reply posted.');
    } catch (error) { report(error); }
    finally { setBusy(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    clear();
    setBusy(true);
    try {
      await api(`/tickets/${id}`, 'PUT', {
        status: fields.get('status'), priority: fields.get('priority'),
        assigneeId: fields.get('assignee') ? Number(fields.get('assignee')) : null,
        version: detail!.ticket.version,
      });
      await refresh();
      notify('Ticket updated.');
    } catch (error) { report(error); }
    finally { setBusy(false); }
  }

  const ticket = detail?.ticket;
  return <>
    <button className="back" onClick={back}><ArrowLeft size={17} aria-hidden="true" />Back to tickets</button>
    {loading && <p role="status">Loading ticket…</p>}
    {ticket && detail && <>
      <div className="page-heading"><div><p className="ticket-ref">{ticketNumber(ticket.id)} · {ticket.category}</p><h1>{ticket.subject}</h1><p>Requested by {ticket.requester}</p></div><Status value={ticket.status} /></div>
      <div className="detail-layout">
        <div>
          <section className="panel padded"><h2>Description</h2><p className="prose">{ticket.description}</p></section>
          <section className="panel padded history"><h2><MessageSquare size={19} aria-hidden="true" />Activity</h2>
            <ol>{detail.activity.map((entry, index) => <li key={index}><div><strong>{entry.actor}</strong><time dateTime={entry.createdAt}>{timestamp.format(new Date(entry.createdAt))}</time></div><p>{entry.body}</p></li>)}</ol>
            <form className="form" onSubmit={postReply}>
              <label>Reply<textarea value={reply} onChange={event => setReply(event.target.value)} required maxLength={2000} rows={3} /></label>
              <button className="primary" disabled={busy || !reply.trim()}>Post reply</button>
            </form>
          </section>
        </div>
        <section className="panel padded ticket-settings">
          <h2><Settings2 size={18} aria-hidden="true" />Ticket details</h2>
          {viewer.isAgent && agents ? <form key={ticket.version} className="form" onSubmit={save}>
            <label>Status<select name="status" aria-label="Status" defaultValue={ticket.status}>{statuses.map(value => <option key={value}>{value}</option>)}</select></label>
            <label>Priority<select name="priority" aria-label="Priority" defaultValue={ticket.priority}>{priorities.map(value => <option key={value}>{value}</option>)}</select></label>
            <label>Assign to<select name="assignee" aria-label="Assign to" defaultValue={ticket.assigneeId ?? ''}><option value="">Unassigned</option>{agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label>
            <button className="primary" disabled={busy}>Save changes</button>
            <button className="secondary" disabled={busy} type="button" onClick={async () => {
              clear(); setBusy(true);
              try { await refresh(); } catch (error) { report(error); } finally { setBusy(false); }
            }}>Reload ticket</button>
          </form> : <dl><dt>Priority</dt><dd>{ticket.priority}</dd><dt>Assigned to</dt><dd>{ticket.assignee ?? 'Unassigned'}</dd></dl>}
        </section>
      </div>
    </>}
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
