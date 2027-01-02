"use client";

import { useState, useMemo, useCallback } from "react";
import { ArrowUpDown, ArrowUp, ArrowDown } from "lucide-react";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ListError } from "@/components/common/list-error";
import { DataTablePagination, useStepBackFromEmptyPage } from "@/components/common/data-table-pagination";

export interface DataTableColumn<T> {
  id: string;
  header: React.ReactNode;
  accessor?: (row: T) => unknown;
  cell?: (row: T) => React.ReactNode;
  sortable?: boolean;
  className?: string;
  headerClassName?: string;
}

type SortDir = "asc" | "desc";

interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  data: T[];
  /** Total items for server-side pagination */
  total?: number;
  page?: number;
  pageSize?: number;
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  loading?: boolean;
  /** Rows on screen are stale while the next page loads: dim them and mark the table busy */
  fetching?: boolean;
  emptyMessage?: string;
  /** The list request failed: shown instead of `emptyMessage`, or above the rows loaded before */
  error?: unknown;
  onRetry?: () => unknown;
  onRowClick?: (row: T) => void;
  rowKey?: (row: T) => string;
}

export function DataTable<T>({
  columns,
  data,
  total,
  page = 1,
  pageSize = 20,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50, 100],
  loading = false,
  fetching = false,
  emptyMessage = "No data found.",
  error,
  onRetry,
  onRowClick,
  rowKey,
}: DataTableProps<T>) {
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  const handleSort = useCallback(
    (colId: string) => {
      if (sortColumn === colId) {
        setSortDir((d) => (d === "asc" ? "desc" : "asc"));
      } else {
        setSortColumn(colId);
        setSortDir("asc");
      }
    },
    [sortColumn]
  );

  const sortedData = useMemo(() => {
    if (!sortColumn) return data;
    const col = columns.find((c) => c.id === sortColumn);
    if (!col || !col.accessor) return data;
    const accessor = col.accessor;
    return [...data].sort((a, b) => {
      const aVal = accessor(a);
      const bVal = accessor(b);
      if (aVal == null && bVal == null) return 0;
      if (aVal == null) return 1;
      if (bVal == null) return -1;
      if (typeof aVal === "string" && typeof bVal === "string") {
        return sortDir === "asc"
          ? aVal.localeCompare(bVal)
          : bVal.localeCompare(aVal);
      }
      if (typeof aVal === "number" && typeof bVal === "number") {
        return sortDir === "asc" ? aVal - bVal : bVal - aVal;
      }
      return 0;
    });
  }, [data, sortColumn, sortDir, columns]);

  const totalItems = total ?? data.length;
  useStepBackFromEmptyPage({
    empty: !loading && !fetching && data.length === 0,
    total,
    page,
    pageSize,
    onPageChange,
  });
  const pagination = (
    <DataTablePagination
      total={totalItems}
      page={page}
      pageSize={pageSize}
      onPageChange={onPageChange}
      onPageSizeChange={onPageSizeChange}
      pageSizeOptions={pageSizeOptions}
    />
  );

  if (loading) {
    return (
      <div className="space-y-3" role="status" aria-busy="true" aria-live="polite">
        <span className="sr-only">Loading data</span>
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                {columns.map((col) => (
                  <TableHead key={col.id} className={col.headerClassName}>
                    {col.header}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {["skel-a", "skel-b", "skel-c", "skel-d", "skel-e"].map((id) => (
                <TableRow key={id}>
                  {columns.map((col) => (
                    <TableCell key={col.id}>
                      <Skeleton className="h-4 w-full max-w-[200px]" />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    );
  }

  if (data.length === 0 && error) {
    return (
      <ListError
        className="rounded-md border"
        error={error}
        onRetry={onRetry}
        onPreviousPage={page > 1 && onPageChange ? () => onPageChange(page - 1) : undefined}
      />
    );
  }

  if (data.length === 0) {
    return (
      <div className="space-y-3">
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                {columns.map((col) => (
                  <TableHead key={col.id} className={col.headerClassName}>
                    {col.header}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
          </Table>
          <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
            {emptyMessage}
          </div>
        </div>
        {/* A way back from an empty page of a list that is not empty. */}
        {page > 1 && pagination}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {!!error && <ListError stale error={error} onRetry={onRetry} />}
      <div
        className={cn("rounded-md border transition-opacity", fetching && "opacity-50")}
        aria-busy={fetching || undefined}
      >
        {fetching && (
          <span className="sr-only" role="status">
            Loading data
          </span>
        )}
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((col) => {
                const isSorted = sortColumn === col.id;
                let ariaSortValue: "ascending" | "descending" | "none" | undefined;
                if (!col.sortable) {
                  ariaSortValue = undefined;
                } else if (isSorted) {
                  ariaSortValue = sortDir === "asc" ? "ascending" : "descending";
                } else {
                  ariaSortValue = "none";
                }
                return (
                  <TableHead
                    key={col.id}
                    className={col.headerClassName}
                    aria-sort={ariaSortValue}
                  >
                    {col.sortable ? (
                      <button
                        className="inline-flex items-center gap-1.5 hover:text-foreground transition-colors -ml-2 px-2 py-1 rounded-md hover:bg-accent"
                        onClick={() => handleSort(col.id)}
                        aria-label={`Sort by ${col.header}`}
                      >
                        {col.header}
                        {isSorted ? (
                          sortDir === "asc" ? (
                            <ArrowUp className="size-3.5" />
                          ) : (
                            <ArrowDown className="size-3.5" />
                          )
                        ) : (
                          <ArrowUpDown className="size-3.5 opacity-40" />
                        )}
                      </button>
                    ) : (
                      col.header
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedData.map((row, i) => (
              <TableRow
                key={rowKey ? rowKey(row) : i}
                className={cn(onRowClick && "cursor-pointer")}
                onClick={() => onRowClick?.(row)}
                {...(onRowClick
                  ? {
                      role: "button",
                      tabIndex: 0,
                      onKeyDown: (e: React.KeyboardEvent<HTMLTableRowElement>) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onRowClick(row);
                        }
                      },
                    }
                  : {})}
              >
                {columns.map((col) => (
                  <TableCell key={col.id} className={col.className}>
                    {col.cell
                      ? col.cell(row)
                      : col.accessor
                        ? String(col.accessor(row) ?? "")
                        : null}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {pagination}
    </div>
  );
}
