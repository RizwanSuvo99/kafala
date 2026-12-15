import { PartialType } from '@nestjs/swagger';
import { CreateWorkerDto } from './create-worker.dto.js';

/** Every field optional; the same rules and messages as create. */
export class UpdateWorkerDto extends PartialType(CreateWorkerDto) {}
