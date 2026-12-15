import type { ListQueryDto } from './dto/list-query.dto.js';

export interface Envelope<T, M = Record<string, unknown>> {
  data: T;
  meta?: M;
}

export interface ListMeta {
  page: number;
  pageSize: number;
  total: number;
  sort: string | null;
}

export function ok<T, M = Record<string, unknown>>(data: T, meta?: M): Envelope<T, M> {
  return meta === undefined ? { data } : { data, meta };
}

export function paginated<T>(items: T[], total: number, q: ListQueryDto): Envelope<T[], ListMeta> {
  return {
    data: items,
    meta: { page: q.page, pageSize: q.pageSize, total, sort: q.sort ?? null },
  };
}
