import { IsIn, IsOptional } from 'class-validator';
import { ListQueryDto } from '../../common/dto/list-query.dto.js';
import { ROLE_KEYS, type RoleKey } from '../../roles/permissions.js';
import { USER_STATUSES, type UserStatusWire } from './status.dto.js';

export class UsersQueryDto extends ListQueryDto {
  @IsOptional()
  @IsIn(ROLE_KEYS)
  role?: RoleKey;

  @IsOptional()
  @IsIn(USER_STATUSES)
  status?: UserStatusWire;
}
