import { IsIn } from 'class-validator';

export const USER_STATUSES = ['ACTIVE', 'DISABLED'] as const;
export type UserStatusWire = (typeof USER_STATUSES)[number];

export class UpdateStatusDto {
  @IsIn(USER_STATUSES, { message: 'Choose a status.' })
  status: UserStatusWire;
}
