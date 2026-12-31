export interface PageMeta {
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export interface PagedResult<T> {
  rows: T[];
  meta: PageMeta;
}

export const wantsPagination = (query: any): boolean =>
  Boolean(query && (query.page !== undefined || query.limit !== undefined));

export const parsePaging = (query: any, defaultLimit = 10, maxLimit = 100) => {
  const page = Math.max(1, Math.floor(Number(query?.page) || 1));
  const rawLimit = Math.floor(Number(query?.limit) || defaultLimit);
  const limit = Math.min(maxLimit, Math.max(1, rawLimit || defaultLimit));
  return { page, limit, skip: (page - 1) * limit };
};

export const pagedMeta = (total: number, page: number, limit: number): PageMeta => ({
  total,
  page,
  limit,
  pages: Math.max(1, Math.ceil(total / limit)),
});

export const slicePaged = <T,>(rows: T[], query: any, defaultLimit = 10): PagedResult<T> => {
  const { page, limit } = parsePaging(query, defaultLimit);
  const total = rows.length;
  return {
    rows: rows.slice((page - 1) * limit, page * limit),
    meta: pagedMeta(total, page, limit),
  };
};

export const listEnvelope = (res: any, result: any[] | PagedResult<any>) => {
  if (Array.isArray(result)) {
    res.json({ success: true, data: result });
  } else {
    res.json({ success: true, data: result.rows, meta: result.meta });
  }
};
