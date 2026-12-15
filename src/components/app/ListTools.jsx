import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { TextInput } from '@/components/demo/Fields';

// Shared search + pagination for back-office lists (server-side: PostgREST range + exact count).
export const PAGE_SIZE = 50;
const nf = new Intl.NumberFormat('en-GB');

function param(name) {
  return new URLSearchParams(window.location.search).get(name);
}

function writeParam(name, value) {
  const url = new URL(window.location.href);
  if (value === '' || value === null || value === undefined) url.searchParams.delete(name);
  else url.searchParams.set(name, String(value));
  window.history.replaceState(null, '', url);
}

/** Search text (debounced, kept in ?q=) and page (?page=). The page goes back to 1 when the search or resetKey changes. */
export function useListQuery(resetKey = '') {
  const [input, setInput] = useState(() => param('q') ?? '');
  const [search, setSearch] = useState(() => (param('q') ?? '').trim());
  const [page, setPage] = useState(() => Math.max(1, Number(param('page')) || 1));
  const [lastReset, setLastReset] = useState(resetKey);
  if (lastReset !== resetKey) {
    setLastReset(resetKey);
    setPage(1);
  }
  useEffect(() => {
    const t = setTimeout(() => {
      const s = input.trim();
      if (s !== search) {
        setSearch(s);
        setPage(1);
        writeParam('q', s);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [input]);
  useEffect(() => writeParam('page', page > 1 ? page : ''), [page]);
  const from = (page - 1) * PAGE_SIZE;
  return { input, setInput, search, page, setPage, from, to: from + PAGE_SIZE - 1, key: search + '|' + page + '|' + resetKey };
}

/** Text that is safe inside a PostgREST or=(...) filter value. */
export function cleanSearch(s) {
  return (s || '').replace(/[,()*%\\:"']/g, ' ').replace(/\s+/g, ' ').trim();
}

/** "col.ilike.*text*" terms joined for supabase-js .or(); extra raw terms (e.g. company_id.in.(...)) are appended. */
export function ilikeAny(columns, text, extra = []) {
  const s = cleanSearch(text);
  if (!s) return null;
  return [...columns.map((c) => c + '.ilike."*' + s + '*"'), ...extra].join(',');
}

/** Company ids whose legal name matches, to search other lists by company name. */
export async function companyIdsByName(supabase, text) {
  const s = cleanSearch(text);
  if (!s) return [];
  const { data, error } = await supabase.from('c2b_companies').select('id').ilike('legal_name', '%' + s + '%').limit(200);
  if (error) throw error;
  return (data ?? []).map((r) => r.id);
}

/** Supabase result with count → { rows, total }. */
export function pageOf({ data, error, count }) {
  if (error) throw error;
  return { rows: data ?? [], total: count ?? (data ?? []).length };
}

export function SearchBox({ q, id, placeholder }) {
  return (
    <TextInput id={id} type="search" aria-label={placeholder} placeholder={placeholder} className="w-full sm:w-64"
      value={q.input} onChange={(e) => q.setInput(e.target.value)} />
  );
}

export function Pager({ q, total, shown }) {
  if (total === null || total === undefined) return null;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const start = total ? q.from + 1 : 0;
  const end = Math.min(total, q.from + (shown ?? PAGE_SIZE));
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground" data-testid="pager">
      <span>{total ? start + '–' + end + ' of ' + nf.format(total) : 'No results'}</span>
      {pages > 1 ? (
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={q.page <= 1} onClick={() => q.setPage(q.page - 1)}>Previous</Button>
          <span>Page {q.page} of {nf.format(pages)}</span>
          <Button size="sm" variant="outline" disabled={q.page >= pages} onClick={() => q.setPage(q.page + 1)}>Next</Button>
        </div>
      ) : null}
    </div>
  );
}
