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
import { escapeLike } from '../common/like.js';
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
    const term = q.q?.trim();
    // Matched in SQL with an explicit ESCAPE (Prisma `contains` doubles backslashes, so a literal %/_ would never match).
    const matchIds = term
      ? (
          await this.prisma.$queryRaw<{ id: string }[]>`
            SELECT id::text AS id FROM users
            WHERE email::text ILIKE ${`%${escapeLike(term)}%`} ESCAPE '\\'
               OR full_name ILIKE ${`%${escapeLike(term)}%`} ESCAPE '\\'`
        ).map((r) => r.id)
      : undefined;
    const where: Prisma.UserWhereInput = {
      ...(q.role ? { role: { key: q.role } } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(matchIds ? { id: { in: matchIds } } : {}),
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

  /**
   * When the change may take an admin away: lock the active admins, lock and re-read the target
   * (so a concurrent change is seen), then throw 409 if it removes the actor or the last active admin.
   * Returns the fresh target row.
   */
  private async lockedTarget(
    tx: Prisma.TransactionClient,
    actorId: string,
    id: string,
    leavesAdmin: (current: UserRow) => boolean,
    mayLeave: boolean,
  ): Promise<UserRow> {
    const first = await this.load(tx, id);
    if (!mayLeave) return first;
    const admins = await this.lockActiveAdmins(tx);
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${id}::uuid FOR UPDATE`;
    const target = await this.load(tx, id);
    if (target.role.key === 'admin' && leavesAdmin(target)) {
      if (target.id === actorId) throw new ConflictException(LAST_ADMIN_MESSAGE);
      if (target.status === 'ACTIVE' && !admins.some((a) => a !== target.id))
        throw new ConflictException(LAST_ADMIN_MESSAGE);
    }
    return target;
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
      const before = await this.lockedTarget(
        tx,
        actorId,
        id,
        () => dto.role !== undefined && dto.role !== 'admin',
        dto.role !== undefined && dto.role !== 'admin',
      );
      // Only touch role_id when a role was requested; never re-derive it from the (possibly stale) read.
      const roleRow = dto.role
        ? await tx.role.findUniqueOrThrow({ where: { key: dto.role } })
        : null;
      const after = await tx.user.update({
        where: { id },
        data: {
          ...(dto.fullName !== undefined ? { fullName: dto.fullName } : {}),
          ...(roleRow ? { roleId: roleRow.id } : {}),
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
      const disabling = status === 'DISABLED';
      const before = await this.lockedTarget(tx, actorId, id, () => disabling, disabling);
      if (before.status === status) return view(before);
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
    return this.prisma.tx(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id },
        select: { id: true, email: true, status: true },
      });
      if (!user) throw new NotFoundException('User not found.');
      if (user.status !== 'ACTIVE') throw new ConflictException('This account is disabled.');
      const link = await this.resets.createResetLink(id, tx);
      await this.audit.record(tx, {
        actorId,
        action: 'user.reset_link_created',
        entityType: 'user',
        entityId: id,
        summary: `Created a password reset link for ${user.email}.`,
        ip,
      });
      return link;
    });
  }
}
