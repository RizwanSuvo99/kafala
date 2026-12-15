import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class ListQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 20;

  /** `field` for ascending, `-field` for descending. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  sort?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  get skip(): number {
    return (this.page - 1) * this.pageSize;
  }
}

/**
 * Turns a `sort` query value into a Prisma `orderBy`.
 * @param allowed maps wire field names to Prisma column names
 * @param fallback orderBy used when `sort` is absent
 */
export function parseSort(
  sort: string | undefined,
  allowed: Record<string, string>,
  fallback: Record<string, 'asc' | 'desc'>,
): Record<string, 'asc' | 'desc'> {
  if (!sort) return fallback;
  const desc = sort.startsWith('-');
  const field = desc ? sort.slice(1) : sort;
  if (!Object.prototype.hasOwnProperty.call(allowed, field)) {
    throw new BadRequestException({
      message: 'Invalid sort field.',
      fields: { sort: `Sort by one of: ${Object.keys(allowed).join(', ')}.` },
    });
  }
  return { [allowed[field]]: desc ? 'desc' : 'asc' };
}
