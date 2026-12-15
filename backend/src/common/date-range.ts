import { BadRequestException } from '@nestjs/common';

/** Rejects `from > to` (YYYY-MM-DD strings compare correctly as text). */
export function assertDateRange(from?: string, to?: string): void {
  if (from && to && from > to) {
    throw new BadRequestException({
      message: 'Please correct the highlighted fields.',
      fields: { to: 'The end date must be on or after the start date.' },
    });
  }
}
