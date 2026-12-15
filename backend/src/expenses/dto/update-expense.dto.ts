import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateExpenseDto } from './create-expense.dto.js';

/** Every field optional except the worker, which cannot change. Same rules and messages as create. */
export class UpdateExpenseDto extends PartialType(OmitType(CreateExpenseDto, ['workerId'] as const)) {}
