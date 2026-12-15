import { OmitType, PartialType } from '@nestjs/swagger';
import { CreatePaymentDto } from './create-payment.dto.js';

/** Every field optional except the worker, which cannot change. Same rules and messages as create. */
export class UpdatePaymentDto extends PartialType(OmitType(CreatePaymentDto, ['workerId'] as const)) {}
