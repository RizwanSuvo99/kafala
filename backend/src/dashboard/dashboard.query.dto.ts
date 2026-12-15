import { IsOptional } from 'class-validator';
import { checks, Rule } from '../common/validators/worker-rules.js';

export class DashboardQueryDto {
  @IsOptional() @Rule(checks.date) from?: string;
  @IsOptional() @Rule(checks.date) to?: string;
}
