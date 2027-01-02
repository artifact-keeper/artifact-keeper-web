"use client";

import { useState } from "react";
import { Check, ChevronsUpDown, Loader2 } from "lucide-react";

import { useDebounced } from "@/hooks/use-debounced";
import { useRepositorySearch, type RepositoryScope } from "@/hooks/use-repositories";
import { cn } from "@/lib/utils";
import type { Repository } from "@/types";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ListError } from "@/components/common/list-error";

interface RepositoryPickerProps {
  /** For a `<Label htmlFor>`; without one pass `aria-label`. */
  id?: string;
  "aria-label"?: string;
  /** The chosen repository ("" for none), or a set when several can be chosen. */
  value: string | ReadonlySet<string>;
  /** Whether `value` holds ids or keys. */
  valueKind?: "id" | "key";
  /** Names `value` while this picker has not loaded that repository. */
  valueLabel?: string;
  /** Gets null for the `noneLabel` entry. With a set it is called for each toggle. */
  onSelect: (repository: Repository | null) => void;
  /** Adds an entry for no repository, such as "All repositories". */
  noneLabel?: string;
  /** What the server offers; a repository has to match one of the scopes. */
  scopes?: readonly RepositoryScope[];
  /** Hides single repositories, such as the ones already added. */
  filter?: (repository: Repository) => boolean;
  getLabel?: (repository: Repository) => string;
  placeholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  size?: "default" | "sm";
  className?: string;
}

/**
 * Picks repositories with a search on the server, so that every repository can
 * be reached however many there are (#1331). Loads nothing until it is opened.
 */
export function RepositoryPicker({
  id,
  "aria-label": ariaLabel,
  value,
  valueKind = "id",
  valueLabel,
  onSelect,
  noneLabel,
  scopes,
  filter,
  getLabel = (r) => r.key,
  placeholder = "Select a repository",
  emptyMessage = "No repositories match.",
  disabled,
  size,
  className,
}: RepositoryPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  // Kept so that the choice stays named when a later search does not find it.
  const [picked, setPicked] = useState<Repository | null>(null);
  const q = useDebounced(search.trim(), 250);
  const { repositories, isLoading, error, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useRepositorySearch(q, scopes, { enabled: open });

  const multiple = typeof value !== "string";
  const isChosen = (r: Repository) => (multiple ? value.has(r[valueKind]) : value === r[valueKind]);
  const offered = filter ? repositories.filter(filter) : repositories;

  const chosenText = () => {
    if (multiple) return value.size > 0 ? `${value.size} selected` : undefined;
    if (!value) return noneLabel;
    const known = picked && isChosen(picked) ? picked : repositories.find(isChosen);
    return known ? getLabel(known) : (valueLabel ?? value);
  };
  const text = chosenText();

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setSearch("");
  };
  const choose = (r: Repository | null) => {
    setPicked(r);
    onSelect(r);
    if (!multiple) handleOpenChange(false);
  };

  return (
    // modal: inside a dialog the list could not be scrolled with the wheel otherwise.
    <Popover modal open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          size={size}
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          disabled={disabled}
          className={cn("w-full justify-between font-normal", className)}
        >
          <span className={cn("truncate", !text && "text-muted-foreground")} title={text}>
            {text ?? placeholder}
          </span>
          <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] min-w-64 max-w-[90vw] p-0"
        align="start"
      >
        <Command label="Search repositories" shouldFilter={false}>
          <CommandInput
            placeholder="Search repositories..."
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            {!!error && (
              <ListError
                className={repositories.length > 0 ? undefined : "py-6"}
                title="Couldn't load the repositories"
                error={error}
                onRetry={refetch}
                stale={repositories.length > 0}
              />
            )}
            {isLoading && (
              <p role="status" className="py-6 text-center text-sm text-muted-foreground">
                Loading...
              </p>
            )}
            {!isLoading && !error && !hasNextPage && offered.length === 0 && (
              <p role="status" className="px-3 py-6 text-center text-sm text-muted-foreground">
                {emptyMessage}
              </p>
            )}
            <CommandGroup>
              {noneLabel && !search.trim() && (
                <CommandItem value="__none__" onSelect={() => choose(null)}>
                  <Check className={cn("size-4", value === "" ? "opacity-100" : "opacity-0")} />
                  <span className="min-w-0 flex-1 truncate">{noneLabel}</span>
                </CommandItem>
              )}
              {offered.map((r) => (
                <CommandItem key={r.id} value={r.id} title={getLabel(r)} onSelect={() => choose(r)}>
                  <Check className={cn("size-4", isChosen(r) ? "opacity-100" : "opacity-0")} />
                  <span className="min-w-0 flex-1 truncate">{getLabel(r)}</span>
                </CommandItem>
              ))}
              {hasNextPage && (
                <CommandItem
                  value="__more__"
                  disabled={isFetchingNextPage}
                  onSelect={() => fetchNextPage()}
                >
                  {isFetchingNextPage && <Loader2 className="size-4 animate-spin" />}
                  <span className="flex-1 text-center text-muted-foreground">
                    {isFetchingNextPage ? "Loading..." : "Load more"}
                  </span>
                </CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
