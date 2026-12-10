"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";

export interface ComboboxUniversity {
  universityId: string;
  facultyId: string;
  universityName: string;
  facultyName: string;
}

interface Props {
  id?: string;
  items: ComboboxUniversity[];
  selected: ComboboxUniversity | null;
  onSelect: (item: ComboboxUniversity) => void;
  highlighted?: boolean;
}

const MAX_RESULTS = 50;

const labelOf = (u: ComboboxUniversity) => `${u.universityName} ${u.facultyName}`;
const keyOf = (u: ComboboxUniversity) => `${u.universityId}:${u.facultyId}`;

/** 大学名・学部名を打つと候補が出る入力欄。空白区切りの語はすべて含むものに絞る。 */
export function UniversityCombobox({ id, items, selected, onSelect, highlighted }: Props) {
  const listId = useId();
  const [query, setQuery] = useState(selected ? labelOf(selected) : "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // 外から選択が変わったら（志望校カードを押した等）入力欄を合わせる
  useEffect(() => {
    setQuery(selected ? labelOf(selected) : "");
  }, [selected]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const results = useMemo(() => {
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return items.slice(0, MAX_RESULTS);
    return items
      .filter((u) => {
        const hay = `${u.universityName}${u.facultyName}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      })
      .slice(0, MAX_RESULTS);
  }, [items, query]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (u: ComboboxUniversity) => {
    onSelect(u);
    setQuery(labelOf(u));
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative">
      <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2" />
      <Input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        placeholder="大学名・学部名を入力"
        value={query}
        className={`bg-card h-11 pl-10 text-base ${highlighted ? "border-primary ring-primary ring-1" : ""}`}
        onFocus={(e) => {
          e.currentTarget.select();
          setOpen(true);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(i + 1, results.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter" && open && results[active]) {
            e.preventDefault();
            choose(results[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          className="bg-card absolute inset-x-0 top-full z-10 mt-1 max-h-72 overflow-y-auto rounded-lg border p-1 shadow-lg"
        >
          {results.length === 0 ? (
            <li className="text-muted-foreground px-3 py-3 text-sm">
              {items.length === 0 ? "読み込み中…" : "見つかりません"}
            </li>
          ) : (
            results.map((u, i) => {
              const isSelected = selected ? keyOf(selected) === keyOf(u) : false;
              return (
                <li
                  key={keyOf(u)}
                  data-index={i}
                  role="option"
                  aria-selected={isSelected}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => choose(u)}
                  onPointerEnter={() => setActive(i)}
                  className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-3 text-base ${
                    i === active ? "bg-muted" : ""
                  } ${isSelected ? "text-primary font-bold" : ""}`}
                >
                  <span>{u.universityName}</span>
                  <span className="text-muted-foreground text-sm">{u.facultyName}</span>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
