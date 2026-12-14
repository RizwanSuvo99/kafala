import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService, diff } from '../audit/audit.service.js';
import { PasswordResetService } from '../auth/password-reset.service.js';
import { PasswordService } from '../auth/password.service.js';
import { TokenService } from '../auth/token.service.js';
import { parseSort } from '../common/dto/list-query.dto.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { RoleKey } from '../roles/permissions.js';
import type { CreateUserDto } from './dto/create-user.dto.js';
import type { UserStatusWire } from './dto/status.dto.js';
import type { UpdateUserDto } from './dto/update-user.dto.js';
import type { UsersQueryDto } from './dto/users-query.dto.js';
import { generateTemporaryPassword } from './temp-password.js';

export const LAST_ADMIN_MESSAGE = 'At least one active administrator is required.';

const SORTS = {
  email: 'email',
  fullName: 'fullName',
  role: 'roleId', // replaced below by relation ordering
  status: 'status',
  lastLoginAt: 'lastLoginAt',
  createdAt: 'createdAt',
};

const userSelect = {
  id: true,
  email: true,
  fullName: true,
  status: true,
  language: true,
  mustChangePassword: true,
  lastLoginAt: true,
  createdAt: true,
  role: { select: { key: true } },
} satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

export interface UserView {
  id: string;
  email: string;
  fullName: string;
  role: RoleKey;
  status: UserStatusWire;
  language: 'en' | 'ar';
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

function view(r: UserRow): UserView {
  return {
    id: r.id,
    email: r.email,
    fullName: r.fullName,
    role: r.role.key as RoleKey,
    status: r.status,
    language: r.language,
    mustChangePassword: r.mustChangePassword,
    lastLoginAt: r.lastLoginAt ? r.lastLoginAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  };
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(PasswordResetService) private readonly resets: PasswordResetService,
  ) {}

  async list(q: UsersQueryDto) {
    const where: Prisma.UserWhereInput = {
      ...(q.role ? { role: { key: q.role } } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.q
        ? {
            OR: [
              { email: { contains: q.q, mode: 'insensitive' } },
              { fullName: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const sorted = parseSort(q.sort, SORTS, { fullName: 'asc' });
    const orderBy: Prisma.UserOrderByWithRelationInput[] = [
      'roleId' in sorted ? { role: { key: sorted.roleId } } : sorted,
      { id: 'asc' },
    ];
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: userSelect,
        orderBy,
        skip: q.skip,
        take: q.pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items: rows.map(view), total };
  }

  async create(
    actorId: string,
    dto: CreateUserDto,
    ip: string | null,
  ): Promise<UserView & { temporaryPassword?: string }> {
    const temporaryPassword = dto.password ? undefined : generateTemporaryPassword();
    const passwordHash = await this.passwords.hash(dto.password ?? temporaryPassword!);
    const created = await this.prisma.tx(async (tx) => {
      const role = await tx.role.findUniqueOrThrow({ where: { key: dto.role } });
      const row = await tx.user.create({
        data: {
          email: dto.email,
          fullName: dto.fullName,
          passwordHash,
          roleId: role.id,
          mustChangePassword: true,
        },
        select: userSelect,
      });
      await this.audit.record(tx, {
        actorId,
        action: 'user.created',
        entityType: 'user',
        entityId: row.id,
        summary: `Created user ${row.email}.`,
        changes: { email: row.email, fullName: row.fullName, role: dto.role },
        ip,
      });
      return row;
    });
    return temporaryPassword
      ? { ...view(created), temporaryPassword }
      : view(created);
  }

  /** Locks every active admin row (stable order) so concurrent demotions serialise. Returns their ids. */
  private async lockActiveAdmins(tx: Prisma.TransactionClient): Promise<string[]> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT u.id::text AS id FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.key = 'admin' AND u.status = 'ACTIVE'
      ORDER BY u.id FOR UPDATE OF u`;
    return rows.map((r) => r.id);
  }

  /** Throws 409 when the change would remove the actor themself or the last active admin. */
  private async guardAdmin(
    tx: Prisma.TransactionClient,
    actorId: string,
    target: { id: string; status: string; role: { key: string } },
    leavesAdmin: boolean,
  ): Promise<void> {
    if (!leavesAdmin || target.role.key !== 'admin') return;
    if (target.id === actorId) throw new ConflictException(LAST_ADMIN_MESSAGE);
    if (target.status !== 'ACTIVE') return;
    const admins = await this.lockActiveAdmins(tx);
    if (!admins.some((id) => id !== target.id))
      throw new ConflictException(LAST_ADMIN_MESSAGE);
  }

  private async load(tx: Prisma.TransactionClient, id: string): Promise<UserRow> {
    const row = await tx.user.findUnique({ where: { id }, select: userSelect });
    if (!row) throw new NotFoundException('User not found.');
    return row;
  }

  async update(
    actorId: string,
    id: string,
    dto: UpdateUserDto,
    ip: string | null,
  ): Promise<UserView> {
    return this.prisma.tx(async (tx) => {
      const before = await this.load(tx, id);
      const newRole = dto.role ?? before.role.key;
      await this.guardAdmin(tx, actorId, before, newRole !== 'admin');
      const roleRow = await tx.role.findUniqueOrThrow({ where: { key: newRole } });
      // Re-read after the lock: the row may have changed while waiting.
      const after = await tx.user.update({
        where: { id },
        data: {
          ...(dto.fullName !== undefined ? { fullName: dto.fullName } : {}),
          roleId: roleRow.id,
        },
        select: userSelect,
      });
      const changes = diff(
        { fullName: before.fullName, role: before.role.key },
        { fullName: after.fullName, role: after.role.key },
        ['fullName', 'role'],
      );
      if (Object.keys(changes).length > 0)
        await this.audit.record(tx, {
          actorId,
          action: 'user.updated',
          entityType: 'user',
          entityId: id,
          summary: `Updated user ${after.email}.`,
          changes,
          ip,
        });
      return view(after);
    });
  }

  async setStatus(
    actorId: string,
    id: string,
    status: UserStatusWire,
    ip: string | null,
  ): Promise<UserView> {
    return this.prisma.tx(async (tx) => {
      const before = await this.load(tx, id);
      if (before.status === status) return view(before);
      const disabling = status === 'DISABLED';
      await this.guardAdmin(tx, actorId, before, disabling);
      const after = await tx.user.update({
        where: { id },
        data: { status, ...(disabling ? { tokenVersion: { increment: 1 } } : {}) },
        select: userSelect,
      });
      if (disabling) await this.tokens.revokeAllForUser(id, tx);
      await this.audit.record(tx, {
        actorId,
        action: 'user.status_changed',
        entityType: 'user',
        entityId: id,
        summary: `${disabling ? 'Disabled' : 'Enabled'} user ${after.email}.`,
        changes: { status: { from: before.status, to: status } },
        ip,
      });
      return view(after);
    });
  }

  async createResetLink(actorId: string, id: string, ip: string | null): Promise<string> {
    const user = await this.prisma.user.findUnique({ where: { id }, select: { id: true, email: true } });
    if (!user) throw new NotFoundException('User not found.');
    const link = await this.resets.createResetLink(id);
    await this.audit.record(this.prisma, {
      actorId,
      action: 'user.reset_link_created',
      entityType: 'user',
      entityId: id,
      summary: `Created a password reset link for ${user.email}.`,
      ip,
    });
    return link;
  }
}
