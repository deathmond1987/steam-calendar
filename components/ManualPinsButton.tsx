"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { proxyImageUrl } from "@/lib/image-url";
import { tFor } from "@/lib/i18n-core";
import type { ManualPinEntry } from "@/lib/manual-pins-core";
import type { Lang } from "@/lib/types";
import { ModalShell } from "./ModalShell";

type LoadState = "loading" | "ready" | "failed";

const ADD_ERRORS = [
  "invalid_input",
  "not_found",
  "no_release_date",
  "already_released",
  "failed",
] as const;
type AddError = (typeof ADD_ERRORS)[number];

function isAddError(value: unknown): value is AddError {
  return typeof value === "string" && (ADD_ERRORS as readonly string[]).includes(value);
}

const ERROR_KEY_BY_CODE: Record<AddError, string> = {
  invalid_input: "settings.manualPins.error.invalidInput",
  not_found: "settings.manualPins.error.notFound",
  no_release_date: "settings.manualPins.error.noReleaseDate",
  already_released: "settings.manualPins.error.alreadyReleased",
  failed: "settings.manualPins.error.failed",
};

function ManualPinsModal({ lang, onClose }: { lang: Lang; onClose: () => void }) {
  const t = tFor(lang);
  const [entries, setEntries] = useState<ManualPinEntry[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [input, setInput] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<AddError | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const [removeFailed, setRemoveFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/manual-pins", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as {
          ok?: boolean;
          entries?: ManualPinEntry[];
        };
        if (!response.ok || !data.ok) throw new Error("load failed");
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        setEntries(data.entries ?? []);
        setState("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setState("failed");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const add = async () => {
    const value = input.trim();
    if (!value || adding) return;
    setAdding(true);
    setAddError(null);
    try {
      const response = await fetch("/api/manual-pins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: value }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        entry?: ManualPinEntry;
        error?: unknown;
      };
      if (!response.ok || !data.ok) {
        setAddError(isAddError(data.error) ? data.error : "failed");
        return;
      }
      setInput("");
      // The API returns the created entry; append it instead of refetching.
      const entry = data.entry;
      if (entry) {
        setEntries((prev) =>
          prev.some((existing) => existing.appid === entry.appid) ? prev : [...prev, entry]
        );
        setState("ready");
      }
    } catch {
      setAddError("failed");
    } finally {
      setAdding(false);
    }
  };

  const remove = async (appid: number) => {
    if (removing !== null) return;
    setRemoving(appid);
    setRemoveFailed(false);
    try {
      const response = await fetch("/api/manual-pins", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appid }),
      });
      if (!response.ok) throw new Error("remove failed");
      setEntries((prev) => prev.filter((entry) => entry.appid !== appid));
    } catch {
      setRemoveFailed(true);
    } finally {
      setRemoving(null);
    }
  };

  return (
    <ModalShell
      title={t("settings.manualPins.title")}
      titleId="manual-pins-title"
      closeLabel={t("modal.close")}
      subtitle={t("settings.manualPins.help")}
      contentClassName="mt-3 flex flex-col gap-2"
      onClose={onClose}
    >
      <form
        className="flex gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={t("settings.manualPins.inputPlaceholder")}
          className="min-w-0 flex-1 rounded border border-zinc-300 bg-white px-2 py-1 text-sm dark:border-zinc-700 dark:bg-zinc-800"
          autoComplete="off"
        />
        <button
          type="submit"
          disabled={adding || !input.trim()}
          className="shrink-0 rounded bg-blue-600 px-3 py-1 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {adding ? t("settings.manualPins.adding") : t("settings.manualPins.add")}
        </button>
      </form>
      {addError ? (
        <p className="text-xs text-red-600 dark:text-red-400">{t(ERROR_KEY_BY_CODE[addError])}</p>
      ) : null}
      {state === "loading" ? (
        <p className="text-xs opacity-70">{t("settings.manualPins.loading")}</p>
      ) : state === "failed" ? (
        <p className="text-xs text-red-600 dark:text-red-400">{t("settings.manualPins.failed")}</p>
      ) : entries.length === 0 ? (
        <p className="text-xs opacity-70">{t("settings.manualPins.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {entries.map((entry) => (
            <li
              key={entry.appid}
              className="flex items-center gap-2 rounded border border-zinc-300 p-1 dark:border-zinc-700"
            >
              {entry.headerImage ? (
                <Image
                  src={proxyImageUrl(entry.headerImage)}
                  alt=""
                  width={92}
                  height={43}
                  unoptimized
                  className="h-[43px] w-[92px] shrink-0 rounded object-cover"
                />
              ) : (
                <span className="h-[43px] w-[92px] shrink-0 rounded bg-zinc-200 dark:bg-zinc-800" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{entry.name}</span>
                <span className="block text-xs opacity-70">
                  {entry.steamType === "dlc" ? (
                    <span className="mr-1 font-medium">{t("settings.manualPins.typeDlc")}</span>
                  ) : null}
                  {entry.releaseDate ?? ""}
                </span>
              </span>
              <button
                type="button"
                onClick={() => void remove(entry.appid)}
                disabled={removing === entry.appid}
                className="shrink-0 rounded border border-zinc-300 px-2 py-1 text-xs hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                {t("settings.manualPins.remove")}
              </button>
            </li>
          ))}
        </ul>
      )}
      {removeFailed ? (
        <p className="text-xs text-red-600 dark:text-red-400">
          {t("settings.manualPins.removeFailed")}
        </p>
      ) : null}
    </ModalShell>
  );
}

export function ManualPinsButton({ lang }: { lang: Lang }) {
  const t = tFor(lang);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  return (
    <>
      <button type="button" className="settings-blacklist-btn" onClick={() => setOpen(true)}>
        {t("settings.manualPins.open")}
      </button>
      {open ? <ManualPinsModal lang={lang} onClose={close} /> : null}
    </>
  );
}