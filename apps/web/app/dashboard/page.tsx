'use client';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, messageOf } from '../../../../packages/client/src';
import type {
  HotelMemberView,
  HotelView,
  InvitationView,
  MemberView,
  UserView,
  WorkspaceView,
} from '../../../../packages/contracts/src/identity';
import AccountSecurity from './security';

const labels: Record<string, string> = {
  OWNER: '所有者',
  ADMIN: '管理员',
  MEMBER: '成员',
  VIEWER: '只读成员',
};
export default function Dashboard() {
  const router = useRouter();
  const [user, setUser] = useState<UserView>();
  const [workspaces, setWorkspaces] = useState<WorkspaceView[]>([]);
  const [workspaceId, setWorkspaceId] = useState('');
  const [members, setMembers] = useState<MemberView[]>([]);
  const [hotels, setHotels] = useState<HotelView[]>([]);
  const [hotelId, setHotelId] = useState('');
  const [hotelMembers, setHotelMembers] = useState<HotelMemberView[]>([]);
  const [pending, setPending] = useState<InvitationView[]>([]);
  const [invitations, setInvitations] = useState<InvitationView[]>([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [tab, setTab] = useState('workspace');
  const [newWorkspace, setNewWorkspace] = useState('');
  const [newHotel, setNewHotel] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [inviteScope, setInviteScope] = useState('workspace');
  const [inviteRole, setInviteRole] = useState('MEMBER');
  const current = workspaces.find((w) => w.id === workspaceId);
  const hotel = hotels.find((h) => h.id === hotelId);
  const manager = current?.role === 'OWNER' || current?.role === 'ADMIN';
  const owner = current?.role === 'OWNER';
  const refresh = useCallback(() => setRevision((r) => r + 1), []);
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api<UserView>('/auth/me'),
      api<WorkspaceView[]>('/workspaces'),
      api<InvitationView[]>('/invitations'),
    ])
      .then(([me, spaces, invites]) => {
        if (cancelled) return;
        setUser(me);
        setWorkspaces(spaces);
        setPending(invites);
        setWorkspaceId((old) => (spaces.some((w) => w.id === old) ? old : (spaces[0]?.id ?? '')));
      })
      .catch((e) => {
        if (!cancelled) {
          if (e instanceof ApiError && e.status === 401) router.replace('/login');
          else setError(messageOf(e));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [revision, router]);
  useEffect(() => {
    let cancelled = false;
    setMembers([]);
    setHotels([]);
    setInvitations([]);
    setHotelId('');
    setHotelMembers([]);
    setInviteScope('workspace');
    if (workspaceId)
      Promise.all([
        api<MemberView[]>(`/workspaces/${workspaceId}/members`),
        api<HotelView[]>(`/workspaces/${workspaceId}/hotels`),
        api<InvitationView[]>(`/workspaces/${workspaceId}/invitations`),
      ])
        .then(([people, properties, invites]) => {
          if (!cancelled) {
            setMembers(people);
            setHotels(properties);
            if (!manager)
              setInviteScope(properties.find((h) => h.role === 'ADMIN')?.id ?? 'workspace');
            setInvitations(invites);
          }
        })
        .catch((e) => {
          if (!cancelled) setError(messageOf(e));
        });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, revision]);
  useEffect(() => {
    let cancelled = false;
    setHotelMembers([]);
    if (workspaceId && hotelId)
      api<{ members: HotelMemberView[] }>(`/workspaces/${workspaceId}/hotels/${hotelId}/members`)
        .then((result) => {
          if (!cancelled) setHotelMembers(result.members);
        })
        .catch((e) => {
          if (!cancelled) setError(messageOf(e));
        });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, hotelId, revision]);
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = (await action()) as { message?: string } | undefined;
      setNotice(result?.message ?? '操作已完成');
      refresh();
    } catch (e) {
      setError(messageOf(e));
      if (e instanceof ApiError && e.status === 401) router.replace('/login');
    } finally {
      setBusy(false);
    }
  }
  if (!user) return <p role="status">正在加载账号…{error}</p>;
  return (
    <section className="dashboard">
      <div className="dashboard-top">
        <div>
          <p className="eyebrow">你的酒店运营空间</p>
          <h1>你好，{user.username}</h1>
        </div>
        <button
          className="outline"
          onClick={() =>
            run(async () => {
              await api('/auth/logout', 'POST');
              router.replace('/login');
            })
          }
        >
          退出登录
        </button>
      </div>
      <div className="tabs">
        <button
          className={tab === 'workspace' ? '' : 'outline'}
          onClick={() => setTab('workspace')}
        >
          工作空间与酒店
        </button>
        <button className={tab === 'security' ? '' : 'outline'} onClick={() => setTab('security')}>
          账号安全与会话
        </button>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="success">
          {notice}
        </p>
      )}
      {tab === 'security' ? (
        <AccountSecurity user={user} onRefresh={refresh} />
      ) : (
        <>
          {pending.length > 0 && (
            <div className="panel">
              <h2>待处理邀请</h2>
              {pending.map((item) => (
                <div className="row" key={item.id}>
                  <span>
                    {item.workspace?.name} {item.hotel ? ` / ${item.hotel.name}` : ''} ·{' '}
                    {labels[item.hotelRole ?? item.role]}
                  </span>
                  <button
                    disabled={busy}
                    onClick={() => run(() => api(`/invitations/${item.id}/accept`, 'POST'))}
                  >
                    接受邀请
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="panel">
            <div className="row">
              <label>
                当前工作空间
                <select
                  aria-label="当前工作空间"
                  value={workspaceId}
                  onChange={(e) => setWorkspaceId(e.target.value)}
                >
                  {workspaces.map((w) => (
                    <option value={w.id} key={w.id}>
                      {w.name} · {labels[w.role]}
                    </option>
                  ))}
                </select>
              </label>
              {current && (
                <span>
                  {labels[current.role]} · {current._count.memberships} 位成员
                </span>
              )}
            </div>
            <form
              className="inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const space = await api<{ id: string }>('/workspaces', 'POST', {
                    name: newWorkspace,
                  });
                  setWorkspaceId(space.id);
                  setNewWorkspace('');
                });
              }}
            >
              <label>
                新工作空间名称
                <input
                  required
                  maxLength={120}
                  value={newWorkspace}
                  onChange={(e) => setNewWorkspace(e.target.value)}
                />
              </label>
              <button disabled={busy}>创建工作空间</button>
            </form>
          </div>
          {current && (
            <>
              <div className="panel">
                <div className="row">
                  <h2>酒店</h2>
                  {manager && (
                    <button
                      className="outline"
                      disabled={busy}
                      onClick={() => {
                        const name = window.prompt('工作空间名称', current.name);
                        if (name)
                          void run(() => api(`/workspaces/${workspaceId}`, 'PATCH', { name }));
                      }}
                    >
                      重命名工作空间
                    </button>
                  )}
                </div>
                <p className="muted">
                  工作空间所有者和管理员管理全部酒店；其他成员仅能访问分配给自己的酒店。
                </p>
                {manager && (
                  <form
                    className="inline-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        await api(`/workspaces/${workspaceId}/hotels`, 'POST', { name: newHotel });
                        setNewHotel('');
                      });
                    }}
                  >
                    <label>
                      新酒店名称
                      <input
                        required
                        maxLength={200}
                        value={newHotel}
                        onChange={(e) => setNewHotel(e.target.value)}
                      />
                    </label>
                    <button disabled={busy}>创建酒店</button>
                  </form>
                )}
                {hotels.length ? (
                  <div className="hotel-grid">
                    {hotels.map((item) => (
                      <button
                        key={item.id}
                        className={`hotel-card ${hotelId === item.id ? 'selected' : ''}`}
                        onClick={() => setHotelId(item.id)}
                      >
                        <strong>{item.name}</strong>
                        <small>
                          {labels[item.role]} · {item.timezone}
                        </small>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p>暂无可访问的酒店。</p>
                )}
                {hotel && (
                  <>
                    <div className="row">
                      <h3>{hotel.name} · 酒店成员</h3>
                      {hotel.role === 'ADMIN' && (
                        <button
                          className="outline"
                          disabled={busy}
                          onClick={() => {
                            const name = window.prompt('酒店名称', hotel.name);
                            if (name)
                              void run(() =>
                                api(`/workspaces/${workspaceId}/hotels/${hotelId}`, 'PATCH', {
                                  name,
                                  timezone: hotel.timezone,
                                }),
                              );
                          }}
                        >
                          编辑酒店名称
                        </button>
                      )}
                    </div>
                    <p className="muted">
                      工作空间所有者、管理员自动拥有管理权限，不重复列入酒店专属成员。
                    </p>
                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>用户名</th>
                            <th>酒店权限</th>
                            <th>操作</th>
                          </tr>
                        </thead>
                        <tbody>
                          {hotelMembers.map((person) => (
                            <tr key={person.userId}>
                              <td>{person.user.username}</td>
                              <td>{labels[person.role]}</td>
                              <td>
                                {hotel.role === 'ADMIN' && (manager || person.role !== 'ADMIN') && (
                                  <>
                                    <select
                                      aria-label={`${person.user.username} 酒店角色`}
                                      value={person.role}
                                      disabled={busy}
                                      onChange={(e) =>
                                        run(() =>
                                          api(
                                            `/workspaces/${workspaceId}/hotels/${hotelId}/members/${person.userId}`,
                                            'POST',
                                            { role: e.target.value },
                                          ),
                                        )
                                      }
                                    >
                                      {manager && <option value="ADMIN">管理员</option>}
                                      <option value="MEMBER">成员</option>
                                      <option value="VIEWER">只读成员</option>
                                    </select>
                                    <button
                                      className="text-button danger"
                                      disabled={busy}
                                      onClick={() => {
                                        if (window.confirm('回收此成员的酒店权限？'))
                                          void run(() =>
                                            api(
                                              `/workspaces/${workspaceId}/hotels/${hotelId}/members/${person.userId}`,
                                              'DELETE',
                                            ),
                                          );
                                      }}
                                    >
                                      回收权限
                                    </button>
                                  </>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {manager && (
                      <form
                        className="inline-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const form = new FormData(e.currentTarget);
                          void run(() =>
                            api(
                              `/workspaces/${workspaceId}/hotels/${hotelId}/members/${form.get('userId')}`,
                              'POST',
                              { role: form.get('role') },
                            ),
                          );
                        }}
                      >
                        <label>
                          分配工作空间成员
                          <select name="userId" aria-label="分配工作空间成员" required>
                            {members
                              .filter((m) => m.role === 'MEMBER')
                              .map((m) => (
                                <option key={m.userId} value={m.userId}>
                                  {m.user.username}
                                </option>
                              ))}
                          </select>
                        </label>
                        <label>
                          酒店权限
                          <select name="role" aria-label="酒店权限">
                            <option value="MEMBER">成员</option>
                            <option value="ADMIN">管理员</option>
                            <option value="VIEWER">只读成员</option>
                          </select>
                        </label>
                        <button disabled={busy || !members.some((m) => m.role === 'MEMBER')}>
                          分配到酒店
                        </button>
                      </form>
                    )}
                  </>
                )}
              </div>
              {(manager || hotels.some((h) => h.role === 'ADMIN')) && (
                <div className="panel">
                  <h2>邀请成员</h2>
                  <p className="muted">
                    输入已注册用户名；邮件服务开启后，也可邀请邮箱。对方登录后接受邀请才会获得权限。
                  </p>
                  <form
                    className="inline-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(() =>
                        api(`/workspaces/${workspaceId}/invitations`, 'POST', {
                          identifier,
                          role: inviteScope === 'workspace' ? inviteRole : 'MEMBER',
                          ...(inviteScope !== 'workspace'
                            ? { hotelId: inviteScope, hotelRole: inviteRole }
                            : {}),
                        }),
                      );
                    }}
                  >
                    <label>
                      用户名或邮箱
                      <input
                        required
                        maxLength={254}
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                      />
                    </label>
                    <label>
                      邀请范围
                      <select
                        value={inviteScope}
                        onChange={(e) => {
                          setInviteScope(e.target.value);
                          setInviteRole('MEMBER');
                        }}
                      >
                        {manager && <option value="workspace">工作空间</option>}
                        {hotels
                          .filter((h) => h.role === 'ADMIN')
                          .map((h) => (
                            <option key={h.id} value={h.id}>
                              {h.name}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label>
                      角色
                      <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
                        <option value="MEMBER">成员</option>
                        {(inviteScope === 'workspace' ? owner : manager) && (
                          <option value="ADMIN">管理员</option>
                        )}
                        {inviteScope !== 'workspace' && <option value="VIEWER">只读成员</option>}
                      </select>
                    </label>
                    <button disabled={busy || (!manager && inviteScope === 'workspace')}>
                      发送邀请
                    </button>
                  </form>
                  {invitations.map((item) => (
                    <div className="row" key={item.id}>
                      <span>
                        {item.email ?? item.inviteeId} · {labels[item.hotelRole ?? item.role]} ·
                        待接受
                      </span>
                      <button
                        className="text-button danger"
                        disabled={busy}
                        onClick={() =>
                          run(() =>
                            api(`/workspaces/${workspaceId}/invitations/${item.id}`, 'DELETE'),
                          )
                        }
                      >
                        撤销邀请
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="panel">
                <h2>工作空间成员与权限</h2>
                <p className="muted">
                  普通成员仅查看自己的工作空间成员记录。套餐等级与成员角色独立，不会因付费获得他人酒店的权限。
                </p>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>用户名</th>
                        <th>角色</th>
                        <th>账号状态</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {members.map((person) => (
                        <tr key={person.userId}>
                          <td>{person.user.username}</td>
                          <td>{labels[person.role]}</td>
                          <td>{person.user.status === 'ACTIVE' ? '正常' : '已停用'}</td>
                          <td>
                            {owner && person.role !== 'OWNER' && (
                              <>
                                <select
                                  aria-label={`${person.user.username} 工作空间角色`}
                                  value={person.role}
                                  disabled={busy}
                                  onChange={(e) =>
                                    run(() =>
                                      api(
                                        `/workspaces/${workspaceId}/members/${person.userId}`,
                                        'PATCH',
                                        { role: e.target.value },
                                      ),
                                    )
                                  }
                                >
                                  <option value="MEMBER">成员</option>
                                  <option value="ADMIN">管理员</option>
                                </select>
                                <button
                                  className="text-button"
                                  disabled={busy}
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        `确认向 ${person.user.username} 移交所有权？你将变为管理员。`,
                                      )
                                    )
                                      void run(() =>
                                        api(`/workspaces/${workspaceId}/transfer`, 'POST', {
                                          userId: person.userId,
                                        }),
                                      );
                                  }}
                                >
                                  移交所有权
                                </button>
                              </>
                            )}
                            {person.role !== 'OWNER' &&
                              (person.userId === user.id ||
                                (manager && (owner || person.role === 'MEMBER'))) && (
                                <button
                                  className="text-button danger"
                                  disabled={busy}
                                  onClick={() => {
                                    if (window.confirm('确认退出或移除成员？酒店权限将一并回收。'))
                                      void run(() =>
                                        api(
                                          `/workspaces/${workspaceId}/members/${person.userId}`,
                                          'DELETE',
                                        ),
                                      );
                                  }}
                                >
                                  {person.userId === user.id ? '退出工作空间' : '移除成员'}
                                </button>
                              )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
