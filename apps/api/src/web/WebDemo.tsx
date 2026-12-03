'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ApiError, money, readSession, request, sessionFrom, storeSession } from './client';
import type { AuthResponse, Session } from './client';
import type { ChatPage, Group, GroupDetail, HomeTask, Message, Plan } from './types';
import styles from './web.module.css';
import { PlanWork } from './PlanWork';

export type Api = <T>(
  path: string,
  options?: { method?: string; body?: unknown; signal?: AbortSignal },
) => Promise<T>;

type Screen =
  | { kind: 'home' | 'profile' }
  | { kind: 'group' | 'chat' | 'info'; id: string }
  | { kind: 'plan'; id: string; groupId: string };

type Navigate = (screen: Screen) => void;

export function Card({ children }: { children: ReactNode }) {
  return <section className={styles.card}>{children}</section>;
}

export function ErrorText({ error }: { error: string }) {
  return error ? <p role="alert" className={styles.error}>{error}</p> : null;
}

export function messageOf(error: unknown) {
  return error instanceof Error ? error.message : 'Không thể thực hiện thao tác.';
}

export function useAction() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function Header({ title, back, children }: { title: string; back?: () => void; children?: ReactNode }) {
  return (
    <header className={styles.header}>
      {back && <button aria-label="Quay lại" onClick={back}>‹</button>}
      <h1>{title}</h1>
      {children}
    </header>
  );
}

export function WebDemo() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setSession(readSession());
    setReady(true);
  }, []);
  const signIn = (value: Session | null) => {
    storeSession(value);
    setSession(value);
  };
  return (
    <div className={styles.phone}>
      {!ready ? <p className={styles.content}>Đang tải…</p> : session ? (
        <SignedIn key={session.token} session={session} signOut={() => signIn(null)} />
      ) : (
        <Login onLogin={signIn} />
      )}
    </div>
  );
}

function Login({ onLogin }: { onLogin: (session: Session) => void }) {
  const [registering, setRegistering] = useState(false);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [accounts, setAccounts] = useState<{ id: string; phoneNumber: string; displayName: string }[]>([]);
  const { busy, error, run } = useAction();
  useEffect(() => {
    const controller = new AbortController();
    request<typeof accounts>('/api/auth/demo-accounts', undefined, { signal: controller.signal })
      .then(setAccounts)
      .catch(() => {});
    return () => controller.abort();
  }, []);
  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const auth = await request<AuthResponse>(registering ? '/api/auth/register' : '/api/auth/login', undefined, {
        method: 'POST',
        body: { phoneNumber: phone.trim(), password, ...(registering ? { displayName: name.trim() } : {}) },
      });
      onLogin(sessionFrom(auth));
    });
  }
  return (
    <form className={styles.login} onSubmit={submit}>
      <h1>MooMoo</h1>
      <p>Trợ lý AI đặt món theo nhóm và chia bill. Đăng nhập bằng số điện thoại của bạn.</p>
      {!registering && accounts.length > 0 && (
        <Card>
          <h2>Tài khoản demo</h2>
          {accounts.map((account) => (
            <button className={styles.secondary} type="button" key={account.id} onClick={() => setPhone(account.phoneNumber)}>
              {account.displayName}
            </button>
          ))}
        </Card>
      )}
      {registering && <label>Tên hiển thị<input required value={name} onChange={(e) => setName(e.target.value)} /></label>}
      <label>Số điện thoại<input required type="tel" autoComplete="username" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
      <label>Mật khẩu<input required type="password" autoComplete={registering ? 'new-password' : 'current-password'} minLength={registering ? 12 : undefined} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <ErrorText error={error} />
      <button disabled={busy}>{busy ? 'Đang xử lý…' : registering ? 'Tạo tài khoản' : 'Đăng nhập'}</button>
      <button className={styles.link} type="button" disabled={busy} onClick={() => setRegistering(!registering)}>
        {registering ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Đăng ký'}
      </button>
    </form>
  );
}

function SignedIn({ session, signOut }: { session: Session; signOut: () => void }) {
  const [stack, setStack] = useState<Screen[]>([{ kind: 'home' }]);
  const screen = stack[stack.length - 1];
  const navigate: Navigate = (next) => setStack((old) => [...old, next]);
  const back = () => setStack((old) => old.length > 1 ? old.slice(0, -1) : old);
  const signOutRef = useRef(signOut);
  useEffect(() => { signOutRef.current = signOut; }, [signOut]);
  const api: Api = useCallback(async <T,>(path: string, options?: Parameters<Api>[1]) => {
    try {
      return await request<T>(path, session.token, options);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401 && !path.startsWith('/api/auth/')) signOutRef.current();
      throw error;
    }
  }, [session.token]);
  useEffect(() => {
    const timer = window.setTimeout(() => signOutRef.current(), Math.max(0, session.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [session.expiresAt]);
  const key = screen.kind + ('id' in screen ? screen.id : '');
  return (
    <div key={key}>
      {screen.kind === 'home' && <Home api={api} navigate={navigate} session={session} signOut={signOut} />}
      {screen.kind === 'profile' && <Profile api={api} back={back} />}
      {screen.kind === 'group' && <GroupScreen api={api} id={screen.id} navigate={navigate} back={back} />}
      {screen.kind === 'info' && <GroupInfo api={api} id={screen.id} back={back} />}
      {screen.kind === 'chat' && <><Header title="Chat nhóm" back={back} /><div className={styles.content}><Chat api={api} path={'/api/groups/' + screen.id + '/messages'} navigate={navigate} groupId={screen.id} /></div></>}
      {screen.kind === 'plan' && <PlanScreen api={api} id={screen.id} groupId={screen.groupId} navigate={navigate} back={back} />}
    </div>
  );
}

function Home({ api, navigate, session, signOut }: { api: Api; navigate: Navigate; session: Session; signOut: () => void }) {
  const [groups, setGroups] = useState<Group[]>([]);
  const [tasks, setTasks] = useState<HomeTask[]>([]);
  const [name, setName] = useState('');
  const [phones, setPhones] = useState('');
  const [invite, setInvite] = useState('');
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const { busy, error, run } = useAction();
  const [loadError, setLoadError] = useState('');
  const load = useCallback(async () => {
    try {
      const [g, t] = await Promise.all([api<{ groups: Group[] }>('/api/groups'), api<{ tasks: HomeTask[] }>('/api/home/tasks')]);
      setGroups(g.groups);
      setTasks(t.tasks);
      setLoadError('');
    } catch (cause) { setLoadError(messageOf(cause)); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  return (
    <>
      <Header title="Chia bill nhóm">
        <button aria-label="Hồ sơ" onClick={() => navigate({ kind: 'profile' })}>{session.displayName.slice(0, 1).toUpperCase()}</button>
        <button onClick={signOut}>Đăng xuất</button>
      </Header>
      <div className={styles.content}>
        <Card>
          <div className={styles.row}>
            <div className={styles.grow}><small>Bạn cần thu</small><h2 className={styles.receive}>{money(groups.reduce((sum, g) => sum + BigInt(g.receivable), 0n))}</h2></div>
            <div className={styles.grow}><small>Bạn cần trả</small><h2 className={styles.pay}>{money(groups.reduce((sum, g) => sum + BigInt(g.payable), 0n))}</h2></div>
          </div>
        </Card>
        <Card><h2>Trợ lý chia bill</h2><p>Gom đơn từ chat, đọc hóa đơn và chia tiền cùng bạn bè.</p></Card>
        <h2>Việc cần làm</h2>
        <Card>
          {tasks.length === 0 && <small>Chưa có việc cần làm.</small>}
          {tasks.map((task, i) => <button className={styles.secondary} key={i} onClick={() => navigate(task.planId ? { kind: 'plan', id: task.planId, groupId: task.groupId } : { kind: 'group', id: task.groupId })}>{task.title ?? ((task.type === 'PAY' ? 'Trả ' : 'Nhắc ') + (task.counterpart?.displayName ?? '') + ' ' + money(task.amount ?? '0'))} · {task.groupName}</button>)}
        </Card>
        <div className={styles.row}><h2 className={styles.grow}>Nhóm của bạn</h2><button onClick={() => setCreating(!creating)}>+ Tạo nhóm</button></div>
        <button className={styles.secondary} onClick={() => setJoining(!joining)}>Nhập mã mời</button>
        {joining && <Card><label>Mã mời<input value={invite} onChange={(e) => setInvite(e.target.value)} /></label><button disabled={busy || !invite.trim()} onClick={() => void run(async () => {
          const code = encodeURIComponent(invite.replace(/[^a-z0-9]/gi, '').toUpperCase());
          const preview = await api<{ groupName?: string; name?: string }>('/api/invitations/' + code);
          if (!window.confirm('Tham gia nhóm ' + (preview.groupName ?? preview.name ?? '') + '?')) return;
          await api('/api/invitations/' + code + '/accept', { method: 'POST', body: {} });
          setJoining(false);
          await load();
        })}>Tham gia nhóm</button></Card>}
        {creating && <Card><label>Tên nhóm<input value={name} onChange={(e) => setName(e.target.value)} /></label><label>Số điện thoại thành viên (cách nhau bằng dấu phẩy)<input value={phones} onChange={(e) => setPhones(e.target.value)} /></label><button disabled={busy || !name.trim()} onClick={() => void run(async () => {
          const group = await api<{ id: string }>('/api/groups', { method: 'POST', body: { name: name.trim(), memberPhoneNumbers: phones.split(',').map((p) => p.trim()).filter(Boolean) } });
          navigate({ kind: 'group', id: group.id });
        })}>Tạo nhóm</button></Card>}
        <ErrorText error={error || loadError} />
        {loadError && <button onClick={() => void load()}>Thử lại</button>}
        {groups.map((group) => (
          <Card key={group.id}>
            <div className={styles.row}><span className={styles.avatar}>{group.name.slice(0, 1).toUpperCase()}</span><div className={styles.grow}><h2>{group.name}</h2><small>{group.memberCount} thành viên</small></div><button className={styles.link} onClick={() => navigate({ kind: 'group', id: group.id })}>›</button></div>
            {group.lastMessage && <small>{group.lastMessage.content}</small>}
            <div className={styles.row}><span className={styles.receive}>Thu {money(group.receivable)}</span><span className={styles.pay}>Trả {money(group.payable)}</span></div>
          </Card>
        ))}
      </div>
    </>
  );
}

function Profile({ api, back }: { api: Api; back: () => void }) {
  const [profile, setProfile] = useState<{ displayName: string; phoneNumber: string; avatarKey?: string } | null>(null);
  const [balance, setBalance] = useState('');
  const { busy, error, run } = useAction();
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([api<NonNullable<typeof profile>>('/api/users/me', { signal: controller.signal }), api<{ balance: string }>('/api/users/me/wallet', { signal: controller.signal })])
      .then(([p, w]) => { setProfile(p); setBalance(w.balance); })
      .catch((cause) => { if (!controller.signal.aborted) setLoadError(messageOf(cause)); });
    return () => controller.abort();
  }, [api]);
  return <><Header title="Hồ sơ" back={back} /><div className={styles.content}><ErrorText error={error || loadError} />{profile && <Card><label>Tên hiển thị<input value={profile.displayName} onChange={(e) => setProfile({ ...profile, displayName: e.target.value })} /></label><small>{profile.phoneNumber}</small><button disabled={busy || !profile.displayName.trim()} onClick={() => void run(async () => { setProfile(await api('/api/users/me', { method: 'PATCH', body: { displayName: profile.displayName.trim() } })); })}>Lưu thay đổi</button></Card>}<Card><h2>Ví MoMo mô phỏng</h2><p>{money(balance)}</p></Card></div></>;
}

function GroupScreen({ api, id, navigate, back }: { api: Api; id: string; navigate: Navigate; back: () => void }) {
  const [group, setGroup] = useState<GroupDetail | null>(null);
  const [title, setTitle] = useState('');
  const [opening, setOpening] = useState('');
  const [creating, setCreating] = useState(false);
  const [loadError, setLoadError] = useState('');
  const { busy, error, run } = useAction();
  const requestId = useRef<string | null>(null);
  const load = useCallback(async () => {
    try { setGroup(await api('/api/groups/' + id)); setLoadError(''); }
    catch (cause) { setLoadError(messageOf(cause)); }
  }, [api, id]);
  useEffect(() => { void load(); }, [load]);
  return <><Header title={group?.name ?? 'Nhóm'} back={back}><button onClick={() => navigate({ kind: 'info', id })}>ⓘ</button></Header><div className={styles.content}>
    <ErrorText error={error || loadError} />
    {group && <><Card><div className={styles.row}><div className={styles.grow}><small>Bạn cần thu</small><h2 className={styles.receive}>{money(group.receivable)}</h2></div><div className={styles.grow}><small>Bạn cần trả</small><h2 className={styles.pay}>{money(group.payable)}</h2></div></div><button className={styles.secondary} onClick={() => navigate({ kind: 'chat', id })}>Chat nhóm</button></Card>
    <div className={styles.row}><h2 className={styles.grow}>Kế hoạch</h2><button onClick={() => setCreating(!creating)}>+ Tạo plan</button></div>
    {creating && <Card><label>Tên kế hoạch<input value={title} onChange={(e) => { setTitle(e.target.value); requestId.current = null; }} /></label><label>Tin nhắn mở đầu<textarea value={opening} onChange={(e) => { setOpening(e.target.value); requestId.current = null; }} /></label><button disabled={busy || !title.trim()} onClick={() => void run(async () => { requestId.current ??= crypto.randomUUID(); const plan = await api<Plan>('/api/groups/' + id + '/plans', { method: 'POST', body: { title: title.trim(), openingMessage: opening.trim() || null, clientRequestId: requestId.current } }); navigate({ kind: 'plan', id: plan.id, groupId: id }); })}>Tạo kế hoạch</button></Card>}
    {group.plans.map((plan) => <Card key={plan.id}><h2>{plan.title}</h2><progress value={plan.progress} max={5} /><button className={styles.secondary} onClick={() => navigate({ kind: 'plan', id: plan.id, groupId: id })}>Mở kế hoạch</button></Card>)}</>}
    <button className={styles.link} onClick={() => void load()}>Làm mới</button>
  </div></>;
}

function GroupInfo({ api, id, back }: { api: Api; id: string; back: () => void }) {
  const [group, setGroup] = useState<GroupDetail | null>(null);
  const [invite, setInvite] = useState('');
  const [loadError, setLoadError] = useState('');
  const { busy, error, run } = useAction();
  useEffect(() => { api<GroupDetail>('/api/groups/' + id).then(setGroup).catch((cause) => setLoadError(messageOf(cause))); }, [api, id]);
  return <><Header title="Thông tin nhóm" back={back} /><div className={styles.content}><ErrorText error={error || loadError} />{group && <><Card><h2>{group.name}</h2>{group.members.map((member) => <div className={styles.row} key={member.memberId}><span className={styles.avatar}>{member.displayName.slice(0, 1)}</span><p>{member.displayName}</p></div>)}</Card><Card><h2>Mời thành viên</h2><button disabled={busy} onClick={() => void run(async () => { const result = await api<{ code: string }>('/api/groups/' + id + '/invitations', { method: 'POST', body: {} }); setInvite(result.code); })}>Tạo mã mời</button>{invite && <p>{invite}</p>}</Card>{group.role === 'OWNER' && <Card><h2>Trợ lý AI</h2><button disabled={busy} onClick={() => void run(async () => { const result = await api<{ aiConsent: boolean }>('/api/groups/' + id + '/ai-consent', { method: 'PATCH', body: { aiConsent: !group.aiConsent } }); setGroup({ ...group, aiConsent: result.aiConsent }); })}>{group.aiConsent ? 'Tắt quyền đọc chat' : 'Cho phép AI đọc chat'}</button></Card>}</>}</div></>;
}

export function Chat({ api, path, navigate, groupId }: { api: Api; path: string; navigate: Navigate; groupId: string }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [myMemberId, setMyMemberId] = useState('');
  const [older, setOlder] = useState<string | undefined>();
  const [draft, setDraft] = useState('');
  const [loadError, setLoadError] = useState('');
  const { busy, error, run } = useAction();
  const pending = useRef<{ content: string; id: string } | null>(null);
  const merge = useCallback((incoming: Message[]) => setMessages((old) => {
    const map = new Map(old.map((m) => [m.id, m]));
    incoming.forEach((m) => map.set(m.id, m));
    return Array.from(map.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }), []);
  useEffect(() => {
    const controller = new AbortController();
    let cursor: string | undefined;
    let initial = true;
    async function follow() {
      while (!controller.signal.aborted) {
        if (!document.hidden) {
          try {
            const query = new URLSearchParams();
            if (cursor) query.set('after', cursor);
            if (!initial) query.set('wait', '1');
            const page = await api<ChatPage>(path + '?' + query, { signal: controller.signal });
            if (controller.signal.aborted) return;
            merge(page.messages);
            setMyMemberId(page.myMemberId);
            if (initial) setOlder(page.olderCursor);
            initial = false;
            cursor = page.messages.at(-1)?.id ?? cursor;
            setLoadError('');
            if (page.hasMoreAfter) continue;
          } catch (cause) { if (!controller.signal.aborted) setLoadError(messageOf(cause)); }
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
    void follow();
    return () => controller.abort();
  }, [api, path, merge]);
  return <>
    <ErrorText error={error || loadError} />
    {older && <button className={styles.link} disabled={busy} onClick={() => void run(async () => { const page = await api<ChatPage>(path + '?before=' + encodeURIComponent(older)); merge(page.messages); setOlder(page.olderCursor); })}>Xem tin nhắn cũ</button>}
    <div className={styles.messages}>{messages.map((m) => <div key={m.id} className={styles.bubble + (m.senderMemberId === myMemberId ? ' ' + styles.mine : '')}>{m.senderName && <strong>{m.senderName}</strong>}<p>{m.content}</p>{m.plan && <button className={styles.secondary} onClick={() => navigate({ kind: 'plan', id: m.plan!.id, groupId })}>{m.plan.title}</button>}</div>)}</div>
    <form className={styles.composer} onSubmit={(e) => { e.preventDefault(); void run(async () => {
      const content = draft.trim();
      if (!content) return;
      if (pending.current?.content !== content) pending.current = { content, id: crypto.randomUUID() };
      const sent = await api<Message>(path, { method: 'POST', body: { content, clientMessageId: pending.current.id } });
      merge([sent]); setDraft(''); pending.current = null;
    }); }}><input aria-label="Tin nhắn" placeholder="Nhập tin nhắn…" value={draft} disabled={busy} onChange={(e) => setDraft(e.target.value)} /><button disabled={busy || !draft.trim()}>Gửi</button></form>
  </>;
}

function PlanScreen({ api, id, groupId, navigate, back }: { api: Api; id: string; groupId: string; navigate: Navigate; back: () => void }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'chat' | 'bills'>('chat');
  const refresh = useCallback(async () => {
    try { setPlan(await api('/api/plans/' + id)); setError(''); } catch (cause) { setError(messageOf(cause)); }
  }, [api, id]);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 10000);
    return () => window.clearInterval(timer);
  }, [refresh]);
  return <><Header title={plan?.title ?? 'Kế hoạch'} back={back} /><div className={styles.content}><ErrorText error={error} />{plan && <>
    <div className={styles.row}><button className={tab === 'chat' ? '' : styles.secondary} onClick={() => setTab('chat')}>Chat</button><button className={tab === 'bills' ? '' : styles.secondary} onClick={() => setTab('bills')}>Hóa đơn</button></div>
    <PlanWork api={api} plan={plan} tab={tab} refresh={refresh} />
    {tab === 'chat' && <Chat api={api} path={'/api/plans/' + id + '/messages'} navigate={navigate} groupId={groupId} />}
  </>}</div></>;
}
