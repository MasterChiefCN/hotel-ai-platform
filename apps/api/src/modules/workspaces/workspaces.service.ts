import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { HotelRole, MemberRole, Prisma } from '@prisma/client';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import { MailService } from '../mail/mail.service';
import { parse, uuid } from '../validation';

const workspaceSchema = z.object({ name: z.string().trim().min(1).max(120) }).strict();
const hotelSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    timezone: z
      .string()
      .max(64)
      .default('Asia/Shanghai')
      .refine((v) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: v });
          return true;
        } catch {
          return false;
        }
      }, '无效时区'),
  })
  .strict();
const memberSelect = { id: true, username: true, displayName: true, status: true } as const;
type Db = Prisma.TransactionClient;

@Injectable()
export class WorkspacesService {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(MailService) private readonly mail: MailService,
  ) {}
  private async membership(db: Db, workspaceId: string, userId: string) {
    const member = await db.membership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
    });
    if (!member) throw new NotFoundException('工作空间不存在或无访问权限');
    return member;
  }
  private async lock(db: Db, workspaceId: string, userId: string) {
    uuid(workspaceId);
    await db.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${workspaceId}::uuid FOR UPDATE`;
    return this.membership(db, workspaceId, userId);
  }
  private manager(role: MemberRole) {
    if (role === 'MEMBER') throw new ForbiddenException('需要工作空间管理员权限');
  }
  private async hotelAccess(
    db: Db,
    workspaceId: string,
    hotelId: string,
    userId: string,
    manage = false,
  ) {
    const member = await this.membership(db, workspaceId, userId);
    const hotel = await db.hotel.findFirst({ where: { id: uuid(hotelId), workspaceId } });
    if (!hotel) throw new NotFoundException('酒店不存在或无访问权限');
    const assignment = await db.hotelMembership.findUnique({
      where: { hotelId_userId: { hotelId, userId } },
    });
    if (member.role === 'MEMBER' && (!assignment || (manage && assignment.role !== 'ADMIN')))
      throw new ForbiddenException('没有该酒店的操作权限');
    return {
      member,
      hotel,
      effectiveRole: member.role === 'MEMBER' ? assignment!.role : ('ADMIN' as HotelRole),
    };
  }
  private async audit(
    db: Db,
    actorId: string,
    workspaceId: string,
    action: string,
    targetId: string,
    detail: Prisma.InputJsonObject = {},
  ) {
    await db.auditLog.create({
      data: { actorId, workspaceId, action, targetType: 'Workspace', targetId, detail },
    });
  }
  async list(userId: string) {
    const memberships = await this.infra.database.membership.findMany({
      where: { userId },
      include: {
        workspace: { include: { _count: { select: { memberships: true, hotels: true } } } },
      },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map(({ workspace, role }) => ({ ...workspace, role }));
  }
  async create(userId: string, input: unknown) {
    const data = parse(workspaceSchema, input);
    return this.infra.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
      if ((await tx.membership.count({ where: { userId, role: 'OWNER' } })) >= 20)
        throw new BadRequestException('最多创建 20 个工作空间');
      const workspace = await tx.workspace.create({
        data: {
          ...data,
          memberships: { create: { userId, role: 'OWNER' } },
          account: { create: {} },
        },
      });
      await this.audit(tx, userId, workspace.id, 'workspace.create', workspace.id);
      return workspace;
    });
  }
  async rename(userId: string, workspaceId: string, input: unknown) {
    const data = parse(workspaceSchema, input);
    return this.infra.database.$transaction(async (tx) => {
      const member = await this.lock(tx, workspaceId, userId);
      this.manager(member.role);
      const workspace = await tx.workspace.update({ where: { id: workspaceId }, data });
      await this.audit(tx, userId, workspaceId, 'workspace.rename', workspaceId);
      return workspace;
    });
  }
  async members(userId: string, workspaceId: string) {
    const member = await this.membership(this.infra.database, uuid(workspaceId), userId);
    return this.infra.database.membership.findMany({
      where: { workspaceId, ...(member.role === 'MEMBER' ? { userId } : {}) },
      include: { user: { select: memberSelect } },
      orderBy: { createdAt: 'asc' },
      take: 500,
    });
  }
  async changeMember(userId: string, workspaceId: string, targetId: string, input: unknown) {
    const { role } = parse(z.object({ role: z.enum(['ADMIN', 'MEMBER']) }).strict(), input);
    uuid(targetId);
    return this.infra.database.$transaction(async (tx) => {
      const actor = await this.lock(tx, workspaceId, userId);
      if (actor.role !== 'OWNER') throw new ForbiddenException('只有所有者可以调整工作空间角色');
      const target = await this.membership(tx, workspaceId, targetId);
      if (target.role === 'OWNER')
        throw new BadRequestException('所有者角色只能通过移交所有权变更');
      const result = await tx.membership.update({
        where: { workspaceId_userId: { workspaceId, userId: targetId } },
        data: { role },
      });
      await tx.workspaceInvitation.updateMany({
        where: { workspaceId, invitedBy: targetId, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit(tx, userId, workspaceId, 'workspace.member-role', targetId, { role });
      return result;
    });
  }
  async removeMember(userId: string, workspaceId: string, targetId: string) {
    uuid(targetId);
    return this.infra.database.$transaction(async (tx) => {
      const actor = await this.lock(tx, workspaceId, userId);
      const target = await this.membership(tx, workspaceId, targetId);
      if (target.role === 'OWNER') throw new BadRequestException('所有者须先移交所有权');
      if (
        userId !== targetId &&
        (actor.role === 'MEMBER' || (actor.role === 'ADMIN' && target.role !== 'MEMBER'))
      )
        throw new ForbiddenException('不能移除同级或更高权限成员');
      await tx.membership.delete({
        where: { workspaceId_userId: { workspaceId, userId: targetId } },
      });
      await tx.workspaceInvitation.updateMany({
        where: { workspaceId, invitedBy: targetId, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit(tx, userId, workspaceId, 'workspace.member-remove', targetId);
      return { message: '成员已移除，酒店权限同步回收' };
    });
  }
  async transfer(userId: string, workspaceId: string, input: unknown) {
    const { userId: targetId } = parse(z.object({ userId: z.uuid() }).strict(), input);
    return this.infra.database.$transaction(async (tx) => {
      const actor = await this.lock(tx, workspaceId, userId);
      if (actor.role !== 'OWNER') throw new ForbiddenException('只有所有者可以移交');
      if (targetId === userId) throw new BadRequestException('请选择其他成员');
      await this.membership(tx, workspaceId, targetId);
      const target = await tx.user.findUniqueOrThrow({ where: { id: targetId } });
      if (target.status !== 'ACTIVE') throw new BadRequestException('目标账号已停用');
      await tx.membership.update({
        where: { workspaceId_userId: { workspaceId, userId } },
        data: { role: 'ADMIN' },
      });
      await tx.membership.update({
        where: { workspaceId_userId: { workspaceId, userId: targetId } },
        data: { role: 'OWNER' },
      });
      await this.audit(tx, userId, workspaceId, 'workspace.transfer', targetId);
      return { message: '所有权已移交，你现在是工作空间管理员' };
    });
  }
  async hotels(userId: string, workspaceId: string) {
    const member = await this.membership(this.infra.database, uuid(workspaceId), userId);
    const hotels = await this.infra.database.hotel.findMany({
      where: {
        workspaceId,
        ...(member.role === 'MEMBER' ? { memberships: { some: { userId } } } : {}),
      },
      include: { memberships: { where: { userId }, select: { role: true } } },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    return hotels.map(({ memberships, ...hotel }) => ({
      ...hotel,
      role: member.role === 'MEMBER' ? memberships[0]!.role : 'ADMIN',
    }));
  }
  async createHotel(userId: string, workspaceId: string, input: unknown) {
    const data = parse(hotelSchema, input);
    return this.infra.database.$transaction(async (tx) => {
      const member = await this.lock(tx, workspaceId, userId);
      this.manager(member.role);
      if ((await tx.hotel.count({ where: { workspaceId } })) >= 200)
        throw new BadRequestException('每个工作空间最多 200 家酒店');
      const hotel = await tx.hotel.create({ data: { ...data, workspaceId } });
      await this.audit(tx, userId, workspaceId, 'hotel.create', hotel.id);
      return hotel;
    });
  }
  async updateHotel(userId: string, workspaceId: string, hotelId: string, input: unknown) {
    const data = parse(hotelSchema, input);
    return this.infra.database.$transaction(async (tx) => {
      await this.lock(tx, workspaceId, userId);
      await this.hotelAccess(tx, workspaceId, hotelId, userId, true);
      const hotel = await tx.hotel.update({ where: { id: hotelId }, data });
      await this.audit(tx, userId, workspaceId, 'hotel.update', hotel.id);
      return hotel;
    });
  }
  async hotelMembers(userId: string, workspaceId: string, hotelId: string) {
    const access = await this.hotelAccess(this.infra.database, uuid(workspaceId), hotelId, userId);
    const members = await this.infra.database.hotelMembership.findMany({
      where: { hotelId, workspaceId },
      include: { user: { select: memberSelect } },
      take: 500,
    });
    return { members, canManage: access.effectiveRole === 'ADMIN' };
  }
  async setHotelMember(
    userId: string,
    workspaceId: string,
    hotelId: string,
    targetId: string,
    input: unknown,
  ) {
    const { role } = parse(
      z.object({ role: z.enum(['ADMIN', 'MEMBER', 'VIEWER']) }).strict(),
      input,
    );
    uuid(targetId);
    return this.infra.database.$transaction(async (tx) => {
      await this.lock(tx, workspaceId, userId);
      const { member } = await this.hotelAccess(tx, workspaceId, hotelId, userId, true);
      await this.membership(tx, workspaceId, targetId);
      const old = await tx.hotelMembership.findUnique({
        where: { hotelId_userId: { hotelId, userId: targetId } },
      });
      if (member.role === 'MEMBER' && (role === 'ADMIN' || old?.role === 'ADMIN'))
        throw new ForbiddenException('酒店管理员不能授予或更改管理员权限');
      const result = await tx.hotelMembership.upsert({
        where: { hotelId_userId: { hotelId, userId: targetId } },
        create: { hotelId, workspaceId, userId: targetId, role },
        update: { role },
      });
      await tx.workspaceInvitation.updateMany({
        where: { workspaceId, hotelId, invitedBy: targetId, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit(tx, userId, workspaceId, 'hotel.member-role', targetId, { hotelId, role });
      return result;
    });
  }
  async removeHotelMember(userId: string, workspaceId: string, hotelId: string, targetId: string) {
    uuid(targetId);
    return this.infra.database.$transaction(async (tx) => {
      await this.lock(tx, workspaceId, userId);
      const { member } = await this.hotelAccess(tx, workspaceId, hotelId, userId, true);
      const target = await tx.hotelMembership.findUnique({
        where: { hotelId_userId: { hotelId, userId: targetId } },
      });
      if (!target) throw new NotFoundException('酒店成员不存在');
      if (member.role === 'MEMBER' && target.role === 'ADMIN')
        throw new ForbiddenException('酒店管理员不能移除管理员');
      await tx.hotelMembership.delete({ where: { hotelId_userId: { hotelId, userId: targetId } } });
      await tx.workspaceInvitation.updateMany({
        where: { workspaceId, hotelId, invitedBy: targetId, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit(tx, userId, workspaceId, 'hotel.member-remove', targetId, { hotelId });
      return { message: '酒店权限已回收' };
    });
  }
  async invite(userId: string, workspaceId: string, input: unknown) {
    const data = parse(
      z
        .object({
          identifier: z.string().trim().toLowerCase().min(1).max(254),
          role: z.enum(['ADMIN', 'MEMBER']).default('MEMBER'),
          hotelId: z.uuid().optional(),
          hotelRole: z.enum(['ADMIN', 'MEMBER', 'VIEWER']).optional(),
        })
        .strict(),
      input,
    );
    const target = await this.infra.database.user.findFirst({
      where: data.identifier.includes('@')
        ? { email: data.identifier }
        : { username: data.identifier },
    });
    const smtp = await this.infra.database.smtpSettings.findUnique({ where: { id: 'default' } });
    if (!target && (!smtp?.enabled || !z.email().safeParse(data.identifier).success))
      throw new BadRequestException('该用户需先注册，开启 SMTP 后也可邀请未注册邮箱');
    if (target?.status === 'DISABLED' || target?.id === userId)
      throw new BadRequestException('不能邀请该账号');
    const invitation = await this.infra.database.$transaction(async (tx) => {
      const actor = await this.lock(tx, workspaceId, userId);
      if (data.hotelId) {
        if (data.role !== 'MEMBER') throw new BadRequestException('酒店邀请不能授予工作空间管理员');
        const access = await this.hotelAccess(tx, workspaceId, data.hotelId, userId, true);
        if (access.member.role === 'MEMBER' && data.hotelRole === 'ADMIN')
          throw new ForbiddenException('酒店管理员不能授予管理员权限');
      } else {
        this.manager(actor.role);
        if (data.role === 'ADMIN' && actor.role !== 'OWNER')
          throw new ForbiddenException('只有所有者可以邀请工作空间管理员');
      }
      if ((await tx.membership.count({ where: { workspaceId } })) >= 500)
        throw new BadRequestException('每个工作空间最多 500 位成员');
      if (
        (await tx.workspaceInvitation.count({
          where: { workspaceId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        })) >= 500
      )
        throw new BadRequestException('待处理邀请过多');
      const result = await tx.workspaceInvitation.create({
        data: {
          workspaceId,
          invitedBy: userId,
          inviteeId: target?.id,
          email: target?.email ?? (data.identifier.includes('@') ? data.identifier : null),
          role: data.role,
          hotelId: data.hotelId,
          hotelRole: data.hotelId ? (data.hotelRole ?? 'MEMBER') : null,
          expiresAt: new Date(Date.now() + 7 * 86400000),
        },
      });
      await this.audit(tx, userId, workspaceId, 'workspace.invite', result.id, {
        role: data.role,
        hotelId: data.hotelId ?? null,
      });
      return result;
    });
    let mailSent = false;
    if (smtp?.enabled && invitation.email) {
      try {
        await this.mail.send(
          invitation.email,
          'Hotel AI 酒店工作空间邀请',
          `你收到了 Hotel AI 工作空间邀请。请登录 ${this.infra.env.WEB_ORIGIN}/dashboard，在「待处理邀请」中核对并接受。邀请 7 天内有效。`,
        );
        mailSent = true;
      } catch {
        /* 站内邀请仍有效，明确显示投递状态。 */
      }
    }
    return {
      ...invitation,
      mailSent,
      message: mailSent ? '邀请已发送' : '站内邀请已创建；邮件未投递，请通知对方登录查看',
    };
  }
  async invitations(userId: string, workspaceId: string) {
    const actor = await this.membership(this.infra.database, uuid(workspaceId), userId);
    const hotelIds =
      actor.role === 'MEMBER'
        ? (
            await this.infra.database.hotelMembership.findMany({
              where: { workspaceId, userId, role: 'ADMIN' },
              select: { hotelId: true },
            })
          ).map((m) => m.hotelId)
        : null;
    return this.infra.database.workspaceInvitation.findMany({
      where: {
        workspaceId,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        ...(hotelIds ? { hotelId: { in: hotelIds } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
  }
  async revokeInvitation(userId: string, workspaceId: string, id: string) {
    uuid(id);
    return this.infra.database.$transaction(async (tx) => {
      const actor = await this.lock(tx, workspaceId, userId);
      const invitation = await tx.workspaceInvitation.findFirst({ where: { id, workspaceId } });
      if (!invitation) throw new NotFoundException('邀请不存在');
      if (actor.role === 'MEMBER') {
        if (!invitation.hotelId) throw new ForbiddenException();
        await this.hotelAccess(tx, workspaceId, invitation.hotelId, userId, true);
      }
      await tx.workspaceInvitation.update({ where: { id }, data: { revokedAt: new Date() } });
      await this.audit(tx, userId, workspaceId, 'workspace.invite-revoke', id);
      return { message: '邀请已撤销' };
    });
  }
  async pending(userId: string) {
    const user = await this.infra.database.user.findUniqueOrThrow({ where: { id: userId } });
    return this.infra.database.workspaceInvitation.findMany({
      where: {
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        OR: [
          { inviteeId: userId },
          ...(user.email && user.emailVerifiedAt ? [{ email: user.email, inviteeId: null }] : []),
        ],
      },
      include: { workspace: { select: { name: true } }, hotel: { select: { name: true } } },
      take: 100,
    });
  }
  async accept(userId: string, invitationId: string) {
    const invitation = await this.infra.database.workspaceInvitation.findUnique({
      where: { id: uuid(invitationId) },
    });
    if (!invitation) throw new NotFoundException('邀请不存在');
    return this.infra.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${invitation.workspaceId}::uuid FOR UPDATE`;
      const item = await tx.workspaceInvitation.findUniqueOrThrow({ where: { id: invitationId } });
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (
        item.inviteeId
          ? item.inviteeId !== userId
          : !user.emailVerifiedAt || item.email !== user.email
      )
        throw new ForbiddenException('邀请不属于当前账号');
      if (item.acceptedAt || item.revokedAt || item.expiresAt <= new Date())
        throw new BadRequestException('邀请已失效');
      const inviterUser = await tx.user.findUnique({ where: { id: item.invitedBy } });
      if (inviterUser?.status !== 'ACTIVE') throw new ForbiddenException('邀请人已失去权限');
      const inviter = await this.membership(tx, item.workspaceId, item.invitedBy);
      if (item.hotelId) {
        const access = await this.hotelAccess(
          tx,
          item.workspaceId,
          item.hotelId,
          item.invitedBy,
          true,
        );
        if (access.member.role === 'MEMBER' && item.hotelRole === 'ADMIN')
          throw new ForbiddenException('邀请人已失去授权权限');
      } else {
        this.manager(inviter.role);
        if (item.role === 'ADMIN' && inviter.role !== 'OWNER')
          throw new ForbiddenException('邀请人已失去授权权限');
      }
      const existing = await tx.membership.findUnique({
        where: { workspaceId_userId: { workspaceId: item.workspaceId, userId } },
      });
      if (!existing) {
        if ((await tx.membership.count({ where: { workspaceId: item.workspaceId } })) >= 500)
          throw new BadRequestException('工作空间成员已满');
        await tx.membership.create({
          data: { workspaceId: item.workspaceId, userId, role: item.role },
        });
      } else if (existing.role === 'MEMBER' && item.role === 'ADMIN')
        await tx.membership.update({
          where: { workspaceId_userId: { workspaceId: item.workspaceId, userId } },
          data: { role: 'ADMIN' },
        });
      if (item.hotelId) {
        // 已有较高角色不因接受旧邀请被降级。
        const old = await tx.hotelMembership.findUnique({
          where: { hotelId_userId: { hotelId: item.hotelId, userId } },
        });
        const rank = { VIEWER: 0, MEMBER: 1, ADMIN: 2 };
        const role = item.hotelRole!;
        await tx.hotelMembership.upsert({
          where: { hotelId_userId: { hotelId: item.hotelId, userId } },
          create: { workspaceId: item.workspaceId, hotelId: item.hotelId, userId, role },
          update: { role: old && rank[old.role] > rank[role] ? old.role : role },
        });
      }
      await tx.workspaceInvitation.update({
        where: { id: invitationId },
        data: { acceptedAt: new Date() },
      });
      await this.audit(tx, userId, item.workspaceId, 'workspace.invite-accept', invitationId);
      return { message: '已加入工作空间', workspaceId: item.workspaceId };
    });
  }
}
